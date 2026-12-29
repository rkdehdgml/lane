//! Starts sessions and hears from them. Claude Code calls an address on this computer at every step, by hooks that count for that session alone.
//! Codex tells its turns and questions through the terminal, by the notifications of its own interface.
use super::{Body, Exe, NESTED, account_dir, account_env, data, distro, git_bash, need, plain_name, pwsh, shown, track::Track, written, wsl};
use crate::{Result, files, git::Sides};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, env, fs, hash::{BuildHasher, Hasher, RandomState}, io::{BufRead, BufReader, Read, Write}, net::{TcpListener, TcpStream}, path::{Path, PathBuf}, sync::{Arc, Mutex, MutexGuard, atomic::{AtomicBool, Ordering}}, thread, time::Duration};

/// How much of a limit is used, in percent, and when it starts anew (seconds since 1970).
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Window { pub used: f64, pub resets: u64 }
/// `kind`: start, prompt, tool, did, ask, stop, end or limits.
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Event { pub session: String, pub kind: String, pub tool: String, /** for `ask`: everything that would be done */ pub text: String, pub files: Vec<String>, pub five: Option<Window>, pub week: Option<Window> }

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Launch {
    pub session: String,
    /** claude, codex or shell */
    pub agent: String,
    /** powershell, bash, cmd or wsl */
    pub shell: String,
    pub dir: PathBuf,
    /** what the agent is told about the project before anything else */
    pub context: String,
    /** the first thing it is asked; "" lets it wait */
    pub prompt: String,
    /** "" or an account made by `account_add` */
    pub account: String,
    /** starts the login of the tool instead of a conversation */
    pub login: bool,
}
/// Goes to `Term::start` as it is. `end` comes through the terminal once the agent is gone and only the shell is left.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Ready { pub command: Vec<String>, pub env: HashMap<String, String>, pub end: String }

struct Shared { tokens: Mutex<HashMap<String, String>>, track: Mutex<Track>, hear: Box<dyn Fn(Event) + Send + Sync>, over: AtomicBool }
/// The listening side; dropping it ends the listening and removes its files.
pub struct Hub { port: u16, dir: PathBuf, shared: Arc<Shared> }
fn hold<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

const EVENTS: [(&str, &str); 7] = [("SessionStart", "start"), ("UserPromptSubmit", "prompt"), ("PreToolUse", "tool"), ("PostToolUse", "did"), ("PermissionRequest", "ask"), ("Stop", "stop"), ("SessionEnd", "end")];
const MAX_BODY: usize = 32 * 1024 * 1024;
const MAX_TEXT: usize = 5000;
const END: &str = "\x1b]9;lane-agent-end\x07";

fn event(session: &str, name: &str, body: &[u8]) -> Option<Event> {
    let mut e = Event { session: session.into(), ..Default::default() };
    let b: Body = serde_json::from_slice(body).unwrap_or_default();
    if name == "StatusLine" {
        let window = |n: &str| { let w = &b.rate_limits[n]; Some(Window { used: w["used_percentage"].as_f64()?.clamp(0.0, 100.0), resets: w["resets_at"].as_f64()? as u64 }) };
        (e.five, e.week) = (window("five_hour"), window("seven_day"));
        e.kind = "limits".into();
        return (e.five.is_some() || e.week.is_some()).then_some(e);
    }
    e.kind = EVENTS.iter().find(|(n, _)| *n == name)?.1.into();
    if matches!(&e.kind[..], "tool" | "did" | "ask") { e.files = written(&b.tool_name, &b.tool_input); e.text = shown(&b.tool_name, &b.tool_input); e.tool = b.tool_name }
    Some(e)
}

/// One request: `POST /<session>/<token>/<event>`. The answer is always empty, so nothing of it can influence the session.
fn serve(s: TcpStream, shared: &Shared) -> std::io::Result<()> {
    s.set_read_timeout(Some(Duration::from_secs(5)))?;
    s.set_write_timeout(Some(Duration::from_secs(5)))?;
    let mut to = s.try_clone()?;
    let mut from = BufReader::new(s);
    let mut head = vec![];
    loop {
        let mut line = String::new();
        if (&mut from).take(8192).read_line(&mut line)? == 0 || head.len() > 100 { return Ok(()) }
        let line = line.trim_end().to_string();
        if line.is_empty() { break }
        head.push(line);
    }
    let first: Vec<&str> = head.first().map(|l| l.split(' ').collect()).unwrap_or_default();
    let of = |name: &str| head.iter().skip(1).filter_map(|l| l.split_once(':')).find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.trim());
    let size = of("content-length").and_then(|v| v.parse::<usize>().ok()).unwrap_or(0);
    let path: Vec<&str> = first.get(1).copied().unwrap_or_default().trim_start_matches('/').split('/').collect();
    let known = first.first() == Some(&"POST") && path.len() == 3 && hold(&shared.tokens).get(path[0]).is_some_and(|t| t == path[1]);
    let mut say = |status: &str| write!(to, "HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").and_then(|()| to.flush());
    if !known { return say("404 Not Found") }
    if size > MAX_BODY { return say("413 Too Large") }
    if of("expect").is_some_and(|v| v.eq_ignore_ascii_case("100-continue")) { from.get_ref().try_clone()?.write_all(b"HTTP/1.1 100 Continue\r\n\r\n")? }
    let mut body = vec![0; size];
    from.read_exact(&mut body)?;
    if let Some(e) = event(path[0], path[2], &body) {
        {
            // Claude waits for the answer, so a file is looked at before the tool can write it.
            let mut t = hold(&shared.track);
            match &e.kind[..] { "tool" => e.files.iter().for_each(|f| t.before(&e.session, f)), "did" => e.files.iter().for_each(|f| t.after(&e.session, f)), "stop" | "prompt" | "end" => t.quiet(&e.session), _ => {} }
        }
        (shared.hear)(e);
    }
    say("200 OK")
}

/// Hard to guess: the keys of `RandomState` come from the system.
fn token() -> String { (0..2).map(|i| { let mut h = RandomState::new().build_hasher(); h.write_u32(i); format!("{:016x}", h.finish()) }).collect() }

/// One argument the way Windows programs read their command line.
fn quote(a: &str) -> String {
    let (mut out, mut back) = (String::from("\""), 0);
    for c in a.chars() {
        match c { '\\' => { back += 1; continue } '"' => out.push_str(&"\\".repeat(back * 2 + 1)), _ => out.push_str(&"\\".repeat(back)) }
        back = 0;
        out.push(c);
    }
    out.push_str(&"\\".repeat(back * 2));
    out.push('"');
    out
}
/// A TOML text on one line.
pub(super) fn toml(text: &str) -> String {
    let mut out = String::from("\"");
    for c in text.chars() { match c { '\\' => out.push_str("\\\\"), '"' => out.push_str("\\\""), '\n' => out.push_str("\\n"), c if c.is_control() => out.push_str(&format!("\\u{:04X}", c as u32)), c => out.push(c) } }
    out.push('"');
    out
}
fn in_wsl(p: &Path) -> Result<String> {
    let s = files::plain(p).to_string_lossy().into_owned();
    let b = s.as_bytes();
    if b.len() < 3 || b[1] != b':' { return Err(format!("WSL에서 볼 수 없는 폴더입니다: {s}")) }
    Ok(format!("/mnt/{}{}", s[..1].to_lowercase(), s[2..].replace('\\', "/")))
}

impl Hub {
    pub fn start(hear: Box<dyn Fn(Event) + Send + Sync>) -> Result<Self> { Self::start_in(&data()?.join("run"), hear) }
    pub fn start_in(all: &Path, hear: Box<dyn Fn(Event) + Send + Sync>) -> Result<Self> {
        let failed = |e: std::io::Error| format!("세션을 시작할 준비를 하지 못했습니다. ({e})");
        // Left over from a Lane that was killed.
        for e in fs::read_dir(all).into_iter().flatten().flatten() { if e.metadata().and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|d| d.as_secs() > 3 * 86400)) { let _ = fs::remove_dir_all(e.path()); } }
        let dir = all.join(format!("{}-{}", std::process::id(), &token()[..8]));
        fs::create_dir_all(&dir).map_err(failed)?;
        let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(failed)?;
        let port = listener.local_addr().map_err(failed)?.port();
        let shared = Arc::new(Shared { tokens: Mutex::default(), track: Mutex::default(), hear, over: AtomicBool::new(false) });
        let mine = shared.clone();
        thread::spawn(move || for s in listener.incoming() {
            if mine.over.load(Ordering::Relaxed) { return }
            let (Ok(s), mine) = (s, mine.clone()) else { continue };
            thread::spawn(move || { let _ = serve(s, &mine); });
        });
        Ok(Self { port, dir, shared })
    }

    /// Settings for one session of Claude Code. `curl.exe` is a part of Windows, and the line means the same to every shell.
    fn settings(&self, session: &str, token: &str, wsl: bool) -> String {
        let line = |event: &str| {
            let url = format!("http://127.0.0.1:{}/{session}/{token}/{event}", self.port);
            if wsl { format!("curl.exe -s -m 5 -o NUL --data-binary \"@-\" '{url}' 2>/dev/null || true") } else { format!("curl.exe -s -m 5 -o NUL --data-binary \"@-\" \"{url}\"") }
        };
        let hooks: serde_json::Map<_, _> = EVENTS.iter().map(|(n, _)| (n.to_string(), serde_json::json!([{"hooks": [{"type": "command", "command": line(n), "timeout": 8}]}]))).collect();
        serde_json::json!({"hooks": hooks, "statusLine": {"type": "command", "command": line("StatusLine")}}).to_string()
    }

    pub fn prepare(&self, ask: &Launch) -> Result<Ready> {
        let exe = match (&ask.agent[..], &ask.shell[..]) {
            ("shell", _) => Exe::from(PathBuf::new()),
            // Inside WSL the tool of that system counts.
            ("claude" | "codex", "wsl") => Exe::from(PathBuf::from(&ask.agent)),
            ("claude" | "codex", _) => need(&ask.agent)?,
            _ => return Err("알 수 없는 에이전트입니다.".into()),
        };
        self.prepare_with(ask, &exe, account_dir(&ask.account)?.as_deref())
    }
    pub fn prepare_with(&self, ask: &Launch, exe: &Exe, home: Option<&Path>) -> Result<Ready> {
        if !plain_name(&ask.session) { return Err("올바른 세션이 아닙니다.".into()) }
        let dir = files::plain(&ask.dir);
        if !dir.is_dir() { return Err(format!("폴더를 찾을 수 없습니다: {}", dir.display())) }
        let wsl_shell = ask.shell == "wsl";
        if wsl_shell && home.is_some() { return Err("따로 추가한 계정은 WSL 셸에서 쓸 수 없습니다. 다른 셸을 고르거나 기본 계정으로 바꾸세요.".into()) }
        let mut vars: HashMap<String, String> = NESTED.iter().filter(|k| env::var_os(k).is_some()).map(|k| (k.to_string(), String::new())).collect();
        if let Some(h) = home { vars.insert(account_env(&ask.agent).into(), h.to_string_lossy().into_owned()); }
        let args = if ask.agent == "shell" { None } else { Some(self.arguments(ask, wsl_shell)?) };
        let shell = |command: Vec<String>, vars| Ok(Ready { command, env: vars, end: END.into() });
        let path = |p: PathBuf| p.to_string_lossy().into_owned();
        let texts = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();

        if matches!(&ask.shell[..], "bash" | "wsl") {
            let mut names = vec!["LANE_RUN".to_string(), "LANE_END".into(), "LANE_EXE".into()];
            let mut run = String::from("\"$LANE_EXE\"");
            if let Some(args) = &args {
                for (i, a) in exe.first.iter().chain(args).enumerate() {
                    run += &format!(" \"$LANE_ARG_{i}\"");
                    names.push(format!("LANE_ARG_{i}"));
                    vars.insert(format!("LANE_ARG_{i}"), a.clone());
                }
                vars.insert("LANE_EXE".into(), path(exe.program.clone()));
                vars.insert("LANE_END".into(), END.into());
                vars.insert("LANE_RUN".into(), format!("{run}; printf %s \"$LANE_END\"; exec bash -li"));
            }
            // The line itself comes in a variable: no quoting on the way can change it.
            let mut command = if wsl_shell {
                if args.is_some() { let old = env::var("WSLENV").unwrap_or_default(); vars.insert("WSLENV".into(), names.iter().map(|n| format!("{n}/u")).chain((!old.is_empty()).then_some(old)).collect::<Vec<_>>().join(":")); }
                vec![path(wsl().ok_or("이 PC에 WSL이 없습니다.")?), "-d".into(), distro().ok_or("쓸 수 있는 WSL 배포판이 없습니다.")?, "--cd".into(), path(dir)]
            } else {
                vars.insert("CHERE_INVOKING".into(), "1".into());
                vec![path(git_bash().ok_or("Git Bash를 찾지 못했습니다.\nGit for Windows를 설치하거나 다른 셸을 고르세요.")?)]
            };
            if args.is_some() { if wsl_shell { command.extend(texts(&["-e", "bash"])) } command.extend(texts(&["-lic", "eval $LANE_RUN"])) } else if !wsl_shell { command.extend(texts(&["-li"])) }
            return shell(command, vars);
        }
        if let Some(args) = &args {
            let clean = |a: &String| if exe.batch() { a.replace('"', "'").replace('%', "％").replace(['\r', '\n'], " ") } else { a.clone() };
            let line = exe.first.iter().chain(args).map(|a| quote(&clean(a))).collect::<Vec<_>>().join(" ");
            if ask.shell == "cmd" && line.encode_utf16().count() > 7500 { return Err("cmd에는 이만큼 긴 지시를 넘길 수 없습니다. PowerShell이나 Git Bash를 고르세요.".into()) }
            vars.insert("LANE_EXE".into(), path(exe.program.clone()));
            vars.insert("LANE_LINE".into(), line);
            vars.insert("LANE_END".into(), END.into());
        }
        match &ask.shell[..] {
            "powershell" => {
                let mut c = vec![pwsh().map(path).unwrap_or_else(|| "powershell.exe".into()), "-NoLogo".into()];
                // After --% PowerShell only puts variables in and hands the rest on as it is; the newer one does so in its old way only.
                if args.is_some() { c.extend(texts(&["-NoExit", "-Command", "& { $PSNativeCommandArgumentPassing = 'Legacy'; & $env:LANE_EXE --% %LANE_LINE%\n}\n[Console]::Write($env:LANE_END)"])) }
                shell(c, vars)
            }
            "cmd" => {
                let mut c = vec!["cmd.exe".to_string()];
                if args.is_some() {
                    // Delayed variables are put in last, so nothing in them is read as a command. `call` would read them again; only a batch file needs it.
                    let file = self.dir.join(format!("{}.cmd", ask.session));
                    fs::write(&file, format!("@{}\"!LANE_EXE!\" !LANE_LINE!\r\n@<nul set /p \"=!LANE_END!\"\r\n", if exe.batch() { "call " } else { "" })).map_err(|e| format!("세션을 준비하지 못했습니다. ({e})"))?;
                    c.extend(["/v:on".into(), "/k".into(), path(file)]);
                }
                shell(c, vars)
            }
            _ => Err("알 수 없는 셸입니다.".into()),
        }
    }
    fn arguments(&self, ask: &Launch, wsl: bool) -> Result<Vec<String>> {
        let claude = ask.agent == "claude";
        if ask.login { return Ok(if claude { vec!["auth".into(), "login".into()] } else { vec!["login".into()] }) }
        let clean = |t: &str| t.replace("\r\n", "\n").chars().filter(|c| !c.is_control() || matches!(c, '\n' | '\t')).collect::<String>().trim().to_string();
        let (context, mut prompt) = (clean(&ask.context), clean(&ask.prompt));
        if prompt.chars().count() > MAX_TEXT { return Err(format!("지시문은 {MAX_TEXT}자까지 넘길 수 있습니다. 긴 내용은 파일이나 노트에 적고 그 이름을 알려 주세요.")) }
        // Never an option, and never a path that Git Bash would rewrite.
        if prompt.starts_with(['-', '/']) { prompt.insert(0, ' ') }
        let write = |name: String, text: &str| { let p = self.dir.join(name); fs::write(&p, text).map_err(|e| format!("세션을 준비하지 못했습니다. ({e})"))?; if wsl { in_wsl(&p) } else { Ok(p.to_string_lossy().into_owned()) } };
        let mut args = vec![];
        if claude {
            let token = token();
            args.extend(["--settings".into(), write(format!("{}.json", ask.session), &self.settings(&ask.session, &token, wsl))?]);
            hold(&self.shared.tokens).insert(ask.session.clone(), token);
            if !context.is_empty() { args.extend(["--append-system-prompt-file".into(), write(format!("{}.md", ask.session), &context)?]) }
        } else {
            for o in ["tui.notifications=true", "tui.notification_method=\"osc9\"", "tui.notification_condition=\"always\""] { args.extend(["-c".into(), o.to_string()]) }
            if !context.is_empty() {
                let told = if context.chars().count() > MAX_TEXT { format!("일을 시작하기 전에 이 파일을 읽으세요. 사용자의 IDE가 넘긴 프로젝트 정보입니다: {}", write(format!("{}.md", ask.session), &context)?) } else { context };
                args.extend(["-c".into(), format!("developer_instructions={}", toml(&told))]);
            }
        }
        if !prompt.is_empty() { args.push(prompt) }
        Ok(args)
    }
    /// The session is over: its address, its files and what it changed are no longer known.
    pub fn forget(&self, session: &str) {
        hold(&self.shared.tokens).remove(session);
        hold(&self.shared.track).forget(session);
        if plain_name(session) { for e in ["json", "md", "cmd"] { let _ = fs::remove_file(self.dir.join(format!("{session}.{e}"))); } }
    }
    /// The file without and with what the session did to it; None when nothing of it is left.
    pub fn changes(&self, session: &str, path: &str) -> Option<Sides> { hold(&self.shared.track).sides(session, path) }
    pub fn settle(&self, session: &str, path: &str, base: &str) { hold(&self.shared.track).settle(session, path, base) }
    pub fn files(&self, session: &str) -> Vec<String> { hold(&self.shared.track).files(session) }
}
impl Drop for Hub {
    fn drop(&mut self) {
        self.shared.over.store(true, Ordering::Relaxed);
        let _ = TcpStream::connect_timeout(&([127, 0, 0, 1], self.port).into(), Duration::from_millis(300));
        let _ = fs::remove_dir_all(&self.dir);
    }
}
