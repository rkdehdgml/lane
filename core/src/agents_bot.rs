//! One answer of a bot: the agent runs without a window, answers, and is gone.
use super::{Exe, NESTED, account_dir, account_env, data, hub::toml, need, shown, written};
use crate::{Result, files, wire::{Job, NO_WINDOW}};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::HashMap, env, fs, io::{BufRead, BufReader, Read, Write}, os::windows::{io::AsRawHandle, process::CommandExt}, path::{Path, PathBuf}, process::{ChildStdin, Command, Stdio}, sync::{Arc, Mutex, MutexGuard, atomic::{AtomicU32, Ordering}}, thread, time::Duration};

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Ask { /** claude or codex */ pub agent: String, pub account: String, /** the project, or "" when the bot must not see it */ pub dir: String, /** may ask to change files and run commands; Claude only */ pub edit: bool, pub rules: String, pub prompt: String, /** the conversation to go on with, or "" */ pub resume: String }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum News {
    /** goes into `Ask::resume` next time */
    Session { id: String },
    Doing { text: String },
    Text { text: String },
    /** waits until `Bot::answer` */
    Ask { id: String, tool: String, text: String, files: Vec<String> },
    Cancel { id: String },
    /** the last news; `error` is "" when all went well */
    End { error: String },
}
type Hear = Box<dyn Fn(News) + Send>;
fn hold<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }

struct Inner { input: Mutex<Option<ChildStdin>>, asked: Mutex<HashMap<String, Value>> }
impl Inner {
    fn send(&self, v: &Value) -> Result<()> { let mut i = hold(&self.input); let gone = || "봇이 이미 끝났습니다.".to_string(); let to = i.as_mut().ok_or_else(gone)?; writeln!(to, "{v}").and_then(|()| to.flush()).map_err(|_| gone()) }
    fn reply(&self, id: &str, response: Value) -> Result<()> { self.send(&json!({"type": "control_response", "response": {"subtype": "success", "request_id": id, "response": response}})) }
}
/// Dropping it stops the bot and all it started.
pub struct Bot { inner: Arc<Inner>, _job: Job }

/// What nobody could answer, or what would go on after the answer.
const BLOCKED: &str = "AskUserQuestion,EnterPlanMode,ExitPlanMode,EnterWorktree,ExitWorktree,CronCreate,CronDelete,CronList,ScheduleWakeup,RemoteTrigger,PushNotification,Monitor";

/// Rules of a bot in a file of their own, gone with it.
struct Told(PathBuf);
impl Told {
    fn write(text: &str) -> std::io::Result<Self> {
        static NEXT: AtomicU32 = AtomicU32::new(0);
        loop {
            let p = env::temp_dir().join(format!("lane-bot-{}-{}.md", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            match fs::File::create_new(&p) { Ok(mut f) => { let t = Self(p); f.write_all(text.as_bytes())?; return Ok(t) } Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {} Err(e) => return Err(e) }
        }
    }
}
impl Drop for Told { fn drop(&mut self) { let _ = fs::remove_file(&self.0); } }

/// `told` holds the rules when they cannot stand in the command line.
fn claude(a: &Ask, told: Option<&Told>) -> Vec<String> {
    let asks: &[&str] = if a.edit { &["Bash", "PowerShell", "WebFetch", "WebSearch", "Edit", "Write", "NotebookEdit"] } else { &[] };
    let settings = json!({"disableAllHooks": true, "disableSkillShellExecution": true, "permissions": {"ask": asks}}).to_string();
    let mut v: Vec<String> = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--permission-prompt-tool", "stdio", "--permission-mode", "default", "--setting-sources", "user", "--strict-mcp-config", "--settings", &settings].iter().map(|s| s.to_string()).collect();
    if a.dir.is_empty() { v.extend(["--tools".into(), String::new()]) } else if a.edit { v.extend(["--disallowedTools".into(), BLOCKED.into()]) } else { v.extend(["--tools".into(), "Read,Glob,Grep".into()]) }
    if let Some(t) = told { v.extend(["--append-system-prompt-file".into(), t.0.to_string_lossy().into_owned()]) } else if !a.rules.is_empty() { v.extend(["--append-system-prompt".into(), a.rules.clone()]) }
    if !a.resume.is_empty() { v.extend(["--resume".into(), a.resume.clone()]) }
    v
}
fn codex(a: &Ask) -> Vec<String> {
    let mut v = vec!["exec".to_string()];
    if !a.resume.is_empty() { v.push("resume".into()) }
    // The user's own settings could start servers or allow more than reading.
    v.extend(["--json", "--skip-git-repo-check", "--ignore-user-config", "--ignore-rules", "-c", "approval_policy=\"never\"", "-c", "sandbox_mode=\"read-only\""].map(String::from));
    if !a.rules.is_empty() { v.extend(["-c".into(), format!("developer_instructions={}", toml(&a.rules))]) }
    if !a.resume.is_empty() { v.push(a.resume.clone()) }
    v.push("-".into());
    v
}
fn short(t: &str) -> String { let t = t.split_whitespace().collect::<Vec<_>>().join(" "); if t.chars().count() > 80 { t.chars().take(80).collect::<String>() + "…" } else { t } }
fn doing(tool: &str, input: &Value) -> String {
    let at = ["file_path", "path", "pattern", "command", "url", "query"].iter().find_map(|k| input[*k].as_str()).unwrap_or_default();
    short(&match tool { "Read" => format!("파일 읽는 중: {at}"), "Glob" | "Grep" => format!("찾는 중: {at}"), "Bash" | "PowerShell" => format!("명령 실행 중: {at}"), "Edit" | "Write" | "NotebookEdit" => format!("파일 고치는 중: {at}"), _ => format!("{tool} {at}") })
}
/// Why it failed, and what to do about it.
fn explain(name: &str, cli: &str, raw: &str) -> String {
    let low = raw.to_lowercase();
    let has = |w: &[&str]| w.iter().any(|w| low.contains(w));
    let said: String = raw.trim().chars().take(600).collect();
    if has(&["/login", "not logged in", "invalid api key", "401 unauthorized", "authentication_error", "oauth token has expired", "codex login"]) { return format!("{name} 로그인이 필요합니다. 터미널에서 {cli}를 실행해 로그인한 뒤 다시 보내세요.") }
    if has(&["usage limit", "session limit", "weekly limit", "hit your limit", "rate limit", "limit reached"]) { return format!("{name} 사용량을 다 썼습니다.\n{said}") }
    if said.is_empty() { format!("{name}가 답하지 않고 끝났습니다.") } else { said }
}

impl Bot {
    pub fn start(ask: &Ask, hear: Hear) -> Result<Self> { Self::start_with(ask, &need(&ask.agent)?, account_dir(&ask.account)?.as_deref(), hear) }
    pub fn start_with(ask: &Ask, exe: &Exe, home: Option<&Path>, hear: Hear) -> Result<Self> {
        let (is_claude, name) = match &ask.agent[..] { "claude" => (true, "Claude Code"), "codex" => (false, "Codex"), _ => return Err("알 수 없는 에이전트입니다.".into()) };
        if !is_claude && ask.edit { return Err("Codex 봇은 실행 중에 물어볼 방법이 없어 읽기만 할 수 있습니다.".into()) }
        if !is_claude && ask.dir.is_empty() { return Err("Codex가 이 PC의 파일을 읽지 못하게 막을 방법이 없어 시작하지 않았습니다.\n'함께 보는 것'에서 프로젝트 폴더를 켜거나 Claude 봇을 부르세요.".into()) }
        if ask.resume.starts_with('-') || !ask.resume.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')) { return Err("이어 갈 대화를 알 수 없습니다.".into()) }
        let dir = if ask.dir.is_empty() { let d = data()?.join("empty"); fs::create_dir_all(&d).map_err(|e| format!("봇의 폴더를 만들지 못했습니다. ({e})"))?; d } else { files::plain(Path::new(&ask.dir)) };
        if !dir.is_dir() { return Err(format!("폴더를 찾을 수 없습니다: {}", dir.display())) }
        // A batch file, as npm makes one, takes no line breaks; the rules of Codex have none, as they are TOML.
        let told = if is_claude && exe.batch() && !ask.rules.is_empty() { Some(Told::write(&ask.rules).map_err(|e| format!("봇에게 맡길 일을 넘기지 못했습니다. ({e})"))?) } else { None };
        let mut c = Command::new(&exe.program);
        c.args(&exe.first).args(if is_claude { claude(ask, told.as_ref()) } else { codex(ask) }).current_dir(&dir).env("NoDefaultCurrentDirectoryInExePath", "1");
        for k in NESTED { c.env_remove(k); }
        if let Some(h) = home { c.env(account_env(&ask.agent), h); }
        let mut p = c.creation_flags(NO_WINDOW).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("{name}를 실행하지 못했습니다. ({e})"))?;
        let job = Job::new();
        crate::wire::tie(p.as_raw_handle());
        job.add(p.as_raw_handle());
        let (to, out, err) = (p.stdin.take().unwrap(), p.stdout.take().unwrap(), p.stderr.take().unwrap());
        let inner = Arc::new(Inner { input: Mutex::new(Some(to)), asked: Mutex::default() });
        let first = inner.clone();
        let prompt = ask.prompt.clone();
        // On its own thread: a long text waits until it is read.
        thread::spawn(move || {
            if is_claude { let _ = first.send(&json!({"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": prompt}]}})); return }
            // Closed at once: Codex reads to the end before it begins.
            if let Some(mut to) = hold(&first.input).take() { let _ = to.write_all(prompt.as_bytes()); }
        });
        let last = thread::spawn(move || { let mut tail = String::new(); for l in BufReader::new(err).split(b'\n').map_while(|l| l.ok()) { tail.push_str(&String::from_utf8_lossy(&l)); tail.push('\n'); if tail.len() > 8000 { tail = tail.chars().rev().take(2000).collect::<Vec<_>>().into_iter().rev().collect() } } tail });
        let mine = inner.clone();
        let cli = ask.agent.clone();
        thread::spawn(move || {
            let mut from = BufReader::new(out);
            let (mut line, mut end, mut warning) = (vec![], None, String::new());
            while end.is_none() {
                line.clear();
                match (&mut from).take(64 << 20).read_until(b'\n', &mut line) { Ok(n) if n > 0 => {} _ => break }
                let Ok(v) = serde_json::from_slice::<Value>(&line) else { continue };
                if is_claude { end = mine.claude(&v, &hear) } else { end = heard_codex(&v, &hear, &mut warning) }
            }
            hold(&mine.input).take();
            hold(&mine.asked).clear();
            // A moment to write its own record, then nothing of it stays.
            for _ in 0..50 { if matches!(p.try_wait(), Ok(Some(_))) { break } thread::sleep(Duration::from_millis(100)) }
            let _ = p.kill();
            let _ = p.wait();
            drop(told);
            let error = match end { Some(Ok(())) => String::new(), Some(Err(why)) if !why.trim().is_empty() => explain(name, &cli, &why), _ => { let e = last.join().unwrap_or_default(); explain(name, &cli, if e.trim().is_empty() { &warning } else { &e }) } };
            hear(News::End { error });
        });
        Ok(Self { inner, _job: job })
    }
    /// Answers a question of the bot, once. What is allowed is what was shown.
    pub fn answer(&self, id: &str, allow: bool) -> Result<()> {
        let input = hold(&self.inner.asked).remove(id).ok_or("이미 답했거나 지나간 물음입니다.")?;
        self.inner.reply(id, if allow { json!({"behavior": "allow", "updatedInput": input}) } else { json!({"behavior": "deny", "message": "사용자가 거절했습니다."}) })
    }
}
impl Inner {
    fn claude(&self, v: &Value, hear: &Hear) -> Option<Result<()>> {
        let text = |v: &Value| v.as_str().unwrap_or_default().to_string();
        match v["type"].as_str().unwrap_or_default() {
            "system" if v["subtype"] == "init" => hear(News::Session { id: text(&v["session_id"]) }),
            "assistant" => for c in v["message"]["content"].as_array().into_iter().flatten() {
                match c["type"].as_str().unwrap_or_default() {
                    "text" if v["parent_tool_use_id"].is_null() && !text(&c["text"]).trim().is_empty() => hear(News::Text { text: text(&c["text"]) }),
                    "tool_use" => hear(News::Doing { text: doing(c["name"].as_str().unwrap_or_default(), &c["input"]) }),
                    _ => {}
                }
            },
            "control_request" => {
                let (id, r) = (text(&v["request_id"]), &v["request"]);
                if r["subtype"] != "can_use_tool" { let _ = self.send(&json!({"type": "control_response", "response": {"subtype": "error", "request_id": id, "error": "unsupported"}})); return None }
                let tool = text(&r["tool_name"]);
                let what = shown(&tool, &r["input"]);
                if what.chars().count() > 20_000 { let _ = self.reply(&id, json!({"behavior": "deny", "message": "내용이 너무 길어 사용자에게 다 보여 줄 수 없습니다. 나눠서 하세요."})); return None }
                hold(&self.asked).insert(id.clone(), r["input"].clone());
                hear(News::Ask { id, files: written(&tool, &r["input"]), tool, text: what });
            }
            "control_cancel_request" => { let id = text(&v["request_id"]); hold(&self.asked).remove(&id); hear(News::Cancel { id }) }
            "result" => {
                if v["subtype"] == "success" && v["is_error"] != true { return Some(Ok(())) }
                let more = v["errors"].as_array().into_iter().flatten().filter_map(|e| e.as_str()).collect::<Vec<_>>().join("\n");
                let said = text(&v["result"]);
                return Some(Err(if !said.trim().is_empty() { said } else if !more.is_empty() { more } else { text(&v["subtype"]) }));
            }
            _ => {}
        }
        None
    }
}
fn heard_codex(v: &Value, hear: &Hear, warning: &mut String) -> Option<Result<()>> {
    let (item, text) = (&v["item"], |v: &Value| v.as_str().unwrap_or_default().to_string());
    match (v["type"].as_str().unwrap_or_default(), item["type"].as_str().unwrap_or_default()) {
        ("thread.started", _) => hear(News::Session { id: text(&v["thread_id"]) }),
        ("item.completed", "agent_message") => hear(News::Text { text: text(&item["text"]) }),
        ("item.completed", "error") => *warning = text(&item["message"]),
        ("item.started", "command_execution") => hear(News::Doing { text: short(&format!("명령 실행 중: {}", text(&item["command"]))) }),
        ("item.started", "web_search") => hear(News::Doing { text: "웹에서 찾는 중".into() }),
        ("error", _) => *warning = text(&v["message"]),
        ("turn.completed", _) => return Some(Ok(())),
        ("turn.failed", _) => return Some(Err(text(&v["error"]["message"]))),
        _ => {}
    }
    None
}
