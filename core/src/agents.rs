//! Sessions of Claude Code and Codex: how they start, what they report, what they change.
//! The settings and logins of the user are never opened or changed; a session is told everything by options that count for it alone.
#[path = "agents_bot.rs"]
mod bot;
#[path = "agents_hub.rs"]
mod hub;
#[path = "agents_track.rs"]
mod track;
pub use bot::{Ask, Bot, News};
pub use hub::{Event, Hub, Launch, Ready, Window};

use crate::{Result, files, java, wire::{Job, NO_WINDOW}};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, env, fs, hash::{DefaultHasher, Hasher}, io::{BufRead, BufReader, ErrorKind, Read, Write}, os::windows::{io::AsRawHandle, process::CommandExt}, path::{Path, PathBuf}, process::{Command, Stdio}, sync::{Mutex, OnceLock, mpsc}, thread, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};

/// A program and what always comes before its arguments.
#[derive(Clone, Debug)]
pub struct Exe { pub program: PathBuf, pub first: Vec<String> }
impl From<PathBuf> for Exe { fn from(program: PathBuf) -> Self { Self { program, first: vec![] } } }
impl Exe {
    /// A batch file reads its arguments once more, so nothing in them may mean something to cmd.
    pub(crate) fn batch(&self) -> bool { self.program.extension().is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat")) }
}

/// Variables that make Claude Code believe it runs inside another one.
pub(crate) const NESTED: [&str; 3] = ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT"];

pub(crate) fn data() -> Result<PathBuf> { Ok(java::data()?.join("agents")) }
fn dir(name: &str) -> Option<PathBuf> { env::var_os(name).map(PathBuf::from).filter(|p| p.is_absolute()) }
fn places() -> Vec<PathBuf> {
    let own = [dir("USERPROFILE").map(|d| d.join(r".local\bin")), dir("LOCALAPPDATA").map(|d| d.join(r"Programs\OpenAI\Codex\bin")), dir("APPDATA").map(|d| d.join("npm"))];
    own.into_iter().flatten().chain(env::split_paths(&env::var_os("PATH").unwrap_or_default())).collect()
}
/// Looks in whole paths only: a relative one would mean the project, and whatever lies there.
pub fn find_in(name: &str, dirs: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    dirs.into_iter().filter(|d| d.is_absolute()).find_map(|d| ["exe", "cmd"].iter().map(|e| d.join(format!("{name}.{e}"))).find(|p| p.is_file()))
}
/// `LANE_CLAUDE` and `LANE_CODEX` name another program, which the tests need.
pub fn find(name: &str) -> Option<PathBuf> { dir(&format!("LANE_{}", name.to_uppercase())).filter(|p| p.is_file()).or_else(|| find_in(name, places())) }
pub(crate) fn need(name: &str) -> Result<Exe> {
    find(name).map(Exe::from).ok_or_else(|| match name {
        "claude" => "이 PC에서 Claude Code를 찾지 못했습니다.\n설치한 뒤 Lane을 다시 시작하세요.".into(),
        _ => "이 PC에서 Codex CLI를 찾지 못했습니다.\n설치한 뒤 Lane을 다시 시작하세요.".into(),
    })
}
pub(crate) fn git_bash() -> Option<PathBuf> {
    [("ProgramFiles", r"Git\bin\bash.exe"), ("ProgramFiles(x86)", r"Git\bin\bash.exe"), ("LOCALAPPDATA", r"Programs\Git\bin\bash.exe")].iter().filter_map(|(v, p)| Some(dir(v)?.join(p))).find(|p| p.is_file())
}
pub(crate) fn pwsh() -> Option<PathBuf> { dir("ProgramFiles").map(|d| d.join(r"PowerShell\7\pwsh.exe")).filter(|p| p.is_file()) }
pub(crate) fn wsl() -> Option<PathBuf> { dir("SystemRoot").map(|d| d.join(r"System32\wsl.exe")).filter(|p| p.is_file()) }

/// The usual system inside WSL. Listing them starts none; those of Docker hold no shell.
pub(crate) fn distro() -> Option<String> {
    let (_, out) = run(Command::new(wsl()?).args(["-l", "-q"]).env("WSL_UTF8", "1"), 8).filter(|r| r.0)?;
    String::from_utf8_lossy(&out).replace('\0', "").lines().map(str::trim).find(|l| !l.is_empty() && !l.starts_with("docker-desktop")).map(String::from)
}

/// Runs a short program to its end and gives its output, or None after `seconds`.
fn run(c: &mut Command, seconds: u64) -> Option<(bool, Vec<u8>)> {
    for k in NESTED { c.env_remove(k); }
    let mut p = c.creation_flags(NO_WINDOW).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let job = Job::new();
    job.add(p.as_raw_handle());
    let mut out = p.stdout.take()?;
    let (done, read) = mpsc::channel();
    thread::spawn(move || { let mut b = vec![]; let _ = (&mut out).take(1 << 20).read_to_end(&mut b); let _ = done.send(b); });
    let got = read.recv_timeout(Duration::from_secs(seconds)).ok();
    if got.is_none() { let _ = p.kill(); }
    let end = p.wait().ok()?;
    Some((end.success(), got?))
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tool { pub id: String, pub name: String, pub path: String, pub version: String, /** why it cannot be used, or "" */ pub problem: String }

/// What sessions need on this computer, looked up and tried out just now.
pub fn tools() -> Vec<Tool> {
    let one = |id: &str, name: &str, path: Option<PathBuf>, ask: bool, lack: &str| {
        let (id, name, lack) = (id.to_string(), name.to_string(), lack.to_string());
        thread::spawn(move || {
            let mut t = Tool { id, name, path: path.as_ref().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(), version: String::new(), problem: String::new() };
            match path {
                None => t.problem = lack,
                Some(p) if ask => match run(Command::new(p).arg("--version"), 15) {
                    Some((true, out)) => t.version = String::from_utf8_lossy(&out).lines().next().unwrap_or_default().trim().chars().take(60).collect(),
                    _ => t.problem = "실행되지 않습니다. 다시 설치하세요.".into(),
                },
                _ => {}
            }
            t
        })
    };
    let new = pwsh();
    let system = |p: &str| dir("SystemRoot").map(|d| d.join(p)).filter(|p| p.is_file());
    let mut all: Vec<Tool> = [
        one("claude", "Claude Code", find("claude"), true, "설치 필요"),
        one("codex", "Codex CLI", find("codex"), true, "설치 필요"),
        one("git", "Git", find_in("git", places()), true, "설치 필요"),
        one("svn", "SVN 명령줄 도구", find_in("svn", places()), true, "설치 필요"),
        one("powershell", if new.is_some() { "PowerShell 7" } else { "Windows PowerShell" }, new.or_else(|| system(r"System32\WindowsPowerShell\v1.0\powershell.exe")), false, "이 PC에 없습니다."),
        one("bash", "Git Bash", git_bash(), false, "Git for Windows가 없습니다."),
        one("cmd", "cmd", system(r"System32\cmd.exe"), false, "이 PC에 없습니다."),
    ].into_iter().filter_map(|t| t.join().ok()).collect();
    let mut w = Tool { id: "wsl".into(), name: "WSL".into(), path: wsl().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(), version: String::new(), problem: "WSL 배포판이 없습니다.".into() };
    if let Some(n) = distro() { w.version = n; w.problem.clear() }
    all.push(w);
    all
}

fn plain_name(s: &str) -> bool { !s.is_empty() && s.len() <= 60 && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') }
/// The folder of an account made here. "" is the account the tool itself uses.
pub(crate) fn account_dir(id: &str) -> Result<Option<PathBuf>> {
    if id.is_empty() { return Ok(None) }
    if !plain_name(id) { return Err("올바른 계정이 아닙니다.".into()) }
    let d = data()?.join("accounts").join(id);
    if d.is_dir() { Ok(Some(d)) } else { Err("이 계정의 폴더가 없습니다. 계정을 다시 추가하세요.".into()) }
}
pub(crate) fn account_env(tool: &str) -> &'static str { if tool == "claude" { "CLAUDE_CONFIG_DIR" } else { "CODEX_HOME" } }
/// Makes an empty folder in which one of the tools keeps a login of its own.
pub fn account_add() -> Result<String> {
    let all = data()?.join("accounts");
    for n in 1..1000 {
        let id = format!("a{n}");
        fs::create_dir_all(&all).map_err(|e| format!("계정 폴더를 만들지 못했습니다. ({e})"))?;
        match fs::create_dir(all.join(&id)) { Ok(()) => return Ok(id), Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {} Err(e) => return Err(format!("계정 폴더를 만들지 못했습니다. ({e})")) }
    }
    Err("계정이 너무 많습니다.".into())
}

#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account { /** None: the tool did not say */ pub logged_in: Option<bool>, pub plan: String, pub five: Option<Window>, pub week: Option<Window>, /** why something is missing, or "" */ pub note: String }

/// What a tool itself says about its login. Names and addresses it tells are left out.
pub fn account(tool: &str, id: &str) -> Result<Account> { account_with(&need(tool)?, tool, account_dir(id)?.as_deref()) }
pub fn account_with(exe: &Exe, tool: &str, home: Option<&Path>) -> Result<Account> {
    let command = |args: &[&str]| { let mut c = Command::new(&exe.program); c.args(&exe.first).args(args); if let Some(h) = home { c.env(account_env(tool), h); } c };
    let mut a = Account::default();
    if tool == "claude" {
        let Some((_, out)) = run(&mut command(&["auth", "status"]), 15) else { a.note = "Claude Code가 로그인 상태를 답하지 않았습니다.".into(); return Ok(a) };
        let v: serde_json::Value = serde_json::from_slice(&out).unwrap_or_default();
        a.logged_in = v["loggedIn"].as_bool();
        a.plan = v["subscriptionType"].as_str().unwrap_or_default().chars().take(30).collect();
        a.note = "사용량은 이 계정의 Claude 세션이 첫 답을 한 뒤에 나옵니다.".into();
        return Ok(a);
    }
    let Some((ok, _)) = run(&mut command(&["login", "status"]), 15) else { a.note = "Codex가 로그인 상태를 답하지 않았습니다.".into(); return Ok(a) };
    a.logged_in = Some(ok);
    if ok { match limits(command(&["app-server"])) { Ok((five, week)) => { a.five = five; a.week = week; if a.five.is_none() && a.week.is_none() { a.note = "Codex가 이 계정의 사용량을 알려 주지 않습니다.".into() } } Err(e) => a.note = e } }
    Ok(a)
}
/// Asks the server mode of Codex for the limits. No prompt is sent, so nothing is used up.
fn limits(mut c: Command) -> Result<(Option<Window>, Option<Window>)> {
    let none = |why: &str| format!("Codex에서 사용량을 읽지 못했습니다. ({why})");
    for k in NESTED { c.env_remove(k); }
    let mut p = c.creation_flags(NO_WINDOW).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| none(&e.to_string()))?;
    let job = Job::new();
    job.add(p.as_raw_handle());
    let (mut to, from) = (p.stdin.take().unwrap(), p.stdout.take().unwrap());
    let (tx, lines) = mpsc::channel::<serde_json::Value>();
    thread::spawn(move || for l in BufReader::new(from.take(16 << 20)).lines().map_while(|l| l.ok()) { if let Ok(v) = serde_json::from_str(&l) && tx.send(v).is_err() { return } });
    let end = Instant::now() + Duration::from_secs(20);
    let mut ask = |m: serde_json::Value, id: Option<i64>| -> Result<serde_json::Value> {
        writeln!(to, "{m}").and_then(|()| to.flush()).map_err(|e| none(&e.to_string()))?;
        let Some(id) = id else { return Ok(serde_json::Value::Null) };
        loop {
            let mut v = lines.recv_timeout(end.saturating_duration_since(Instant::now())).map_err(|_| none("답이 없습니다"))?;
            if v["id"].as_i64() != Some(id) || v.get("method").is_some() { continue }
            if let Some(e) = v.get("error") { return Err(none(&e["message"].as_str().unwrap_or("거절됨").chars().take(200).collect::<String>())) }
            return Ok(v["result"].take());
        }
    };
    let got = (|| {
        ask(serde_json::json!({"id": 1, "method": "initialize", "params": {"clientInfo": {"name": "lane", "title": "Lane", "version": env!("CARGO_PKG_VERSION")}}}), Some(1))?;
        ask(serde_json::json!({"method": "initialized"}), None)?;
        ask(serde_json::json!({"id": 2, "method": "account/rateLimits/read"}), Some(2))
    })();
    let _ = p.kill();
    let _ = p.wait();
    drop(job);
    let v = got?;
    let (mut five, mut week) = (None, None);
    for w in [&v["rateLimits"]["primary"], &v["rateLimits"]["secondary"]] {
        let Some(used) = w["usedPercent"].as_f64() else { continue };
        let one = Window { used: used.clamp(0.0, 100.0), resets: w["resetsAt"].as_u64().unwrap_or(0) };
        // The plans differ in which windows they have; only its length says what a window is.
        match w["windowDurationMins"].as_u64() { Some(m) if m <= 1440 => five = Some(one), Some(m) if m >= 6 * 1440 => week = Some(one), _ => {} }
    }
    Ok((five, week))
}

/// What the page keeps by name. Every open window of Lane has one on the same folder; none writes over a text it has not seen.
pub struct Shelf { dir: PathBuf, seen: Mutex<HashMap<String, Option<u64>>> }
fn mark(text: &[u8]) -> u64 { let mut h = DefaultHasher::new(); h.write(text); h.finish() }
impl Shelf {
    pub fn new(dir: PathBuf) -> Self { Self { dir, seen: Mutex::default() } }
    fn at(&self, name: &str) -> Result<PathBuf> { if plain_name(name) { Ok(self.dir.join(format!("{name}.json"))) } else { Err("올바른 이름이 아닙니다.".into()) } }
    /// Held while a file is compared and swapped, also against the other windows. The system lets go of it when a window dies.
    fn lock(&self) -> Result<fs::File> {
        let failed = |e: &dyn std::fmt::Display| format!("저장하지 못했습니다: {}\n{e}", self.dir.display());
        fs::create_dir_all(&self.dir).map_err(|e| failed(&e))?;
        let f = fs::File::options().create(true).truncate(false).write(true).open(self.dir.join("lock")).map_err(|e| failed(&e))?;
        for _ in 0..100 { match f.try_lock() { Ok(()) => return Ok(f), Err(fs::TryLockError::WouldBlock) => thread::sleep(Duration::from_millis(50)), Err(fs::TryLockError::Error(e)) => return Err(failed(&e)) } }
        Err(failed(&"다른 Lane 창이 저장을 끝내지 않습니다."))
    }
    /// What was kept under a name, or "".
    pub fn load(&self, name: &str) -> Result<String> {
        let at = self.at(name)?;
        let bytes = match fs::read(&at) { Ok(b) => Some(b), Err(e) if e.kind() == ErrorKind::NotFound => None, Err(e) => return Err(format!("저장한 내용을 읽지 못했습니다: {}\n{e}", at.display())) };
        let seen = bytes.as_deref().map(mark);
        let text = match String::from_utf8(bytes.unwrap_or_default()) {
            Ok(t) => t,
            Err(_) => {
                // No text at all: put beside, so that it is neither lost nor in the way.
                let _lock = self.lock()?;
                let to = self.dir.join(format!("{name}-broken-{}.json", SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis()));
                if fs::read(&at).ok().as_deref().map(mark) == seen { swap(&at, &to).map_err(|e| format!("저장한 내용이 깨져 읽지 못했습니다: {}\n{e}", at.display()))? }
                return Err(format!("저장한 내용이 깨져 읽지 못했습니다. 지우지 않고 다음 파일로 남겼습니다.\n{}", to.display()));
            }
        };
        self.seen.lock().unwrap_or_else(|e| e.into_inner()).insert(name.into(), seen);
        Ok(text.strip_prefix('\u{feff}').map(String::from).unwrap_or(text))
    }
    /// Refuses when the file is not what this window read or wrote last. Written beside the old file and swapped, so that a power cut leaves one of both.
    pub fn keep(&self, name: &str, text: &str) -> Result<()> {
        let to = self.at(name)?;
        let failed = |e: std::io::Error| format!("저장하지 못했습니다: {}\n{e}", to.display());
        let mut seen = self.seen.lock().unwrap_or_else(|e| e.into_inner());
        let _lock = self.lock()?;
        let now = match fs::read(&to) { Ok(b) => Some(mark(&b)), Err(e) if e.kind() == ErrorKind::NotFound => None, Err(e) => return Err(failed(e)) };
        if now.is_some() && seen.get(name).copied().flatten() != now { return Err(format!("다른 Lane 창이 먼저 바꾸어 저장하지 않았습니다: {}", to.display())) }
        let tmp = to.with_extension(format!("{}.tmp", std::process::id()));
        fs::File::create(&tmp).and_then(|mut f| { f.write_all(text.as_bytes())?; f.sync_all() }).and_then(|()| swap(&tmp, &to)).map_err(|e| { let _ = fs::remove_file(&tmp); failed(e) })?;
        seen.insert(name.into(), Some(mark(text.as_bytes())));
        Ok(())
    }
}
/// A program that only looks at a file, like a virus scanner, lets go of it soon.
fn swap(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut tries = 0;
    loop { match fs::rename(from, to) { Err(e) if tries < 20 && matches!(e.raw_os_error(), Some(5 | 32)) => { tries += 1; thread::sleep(Duration::from_millis(50)) } r => return r } }
}
fn shelf() -> Result<&'static Shelf> {
    static ONE: OnceLock<Shelf> = OnceLock::new();
    if let Some(s) = ONE.get() { return Ok(s) }
    let dir = data()?;
    Ok(ONE.get_or_init(|| Shelf::new(dir)))
}
pub fn load(name: &str) -> Result<String> { shelf()?.load(name) }
pub fn keep(name: &str, text: &str) -> Result<()> { shelf()?.keep(name, text) }

/// Reads a file as the editor shows it; None when it is not there or not text.
pub(crate) fn text_of(path: &Path) -> Option<String> {
    if fs::metadata(path).ok()?.len() > 2 * 1024 * 1024 { return None }
    files::read(path).ok().map(|t| t.text)
}
#[derive(Deserialize, Default)]
#[serde(default)]
pub(crate) struct Body { tool_name: String, tool_input: serde_json::Value, rate_limits: serde_json::Value }

/// What a person has to see before allowing something. Nothing is left out of it.
pub(crate) fn shown(tool: &str, input: &serde_json::Value) -> String {
    let s = |k: &str| input[k].as_str().unwrap_or_default();
    let path = if s("file_path").is_empty() { s("notebook_path") } else { s("file_path") };
    let (main, seen): (String, &[&str]) = match tool {
        "Bash" | "PowerShell" if input["command"].is_string() => (s("command").into(), &["command", "description", "timeout"]),
        "Write" => (format!("{path}\n\n{}", s("content")), &["file_path", "content"]),
        "Edit" => (format!("{path}\n\n- {}\n+ {}", s("old_string").replace('\n', "\n- "), s("new_string").replace('\n', "\n+ ")), &["file_path", "old_string", "new_string"]),
        _ => return format!("{tool}\n{}", serde_json::to_string_pretty(input).unwrap_or_default()),
    };
    let rest: Vec<String> = input.as_object().into_iter().flatten().filter(|(k, v)| !seen.contains(&k.as_str()) && !v.is_null() && **v != false).map(|(k, v)| format!("{k}: {v}")).collect();
    // Signs that cannot be seen could make a command look like another one.
    let clear = |t: String| t.chars().map(|c| if matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}') || (c.is_control() && c != '\n' && c != '\t') { format!("⟦U+{:04X}⟧", c as u32) } else { c.to_string() }).collect::<String>();
    clear(if rest.is_empty() { main } else { format!("{main}\n\n[함께 쓰는 값]\n{}", rest.join("\n")) })
}
/// The files a tool is about to write, as Windows names them.
pub(crate) fn written(tool: &str, input: &serde_json::Value) -> Vec<String> {
    if !matches!(tool, "Edit" | "Write" | "MultiEdit" | "NotebookEdit") { return vec![] }
    ["file_path", "notebook_path"].iter().filter_map(|k| input[*k].as_str()).map(|p| {
        let b = p.as_bytes();
        let p = if p.starts_with("/mnt/") && b.len() > 6 && b[5].is_ascii_alphabetic() && b[6] == b'/' { format!("{}:{}", p[5..6].to_uppercase(), &p[6..]) } else { p.into() };
        files::plain(Path::new(&p)).to_string_lossy().into_owned()
    }).collect()
}
