//! With made-up agents only: small Node scripts in a temporary folder. The real ones are asked for their version and nothing else.
use lane_core::agents::{self, Ask, Bot, Event, Exe, Hub, Launch, News, Ready, Shelf};
use lane_core::term::{self, Term};
use std::{fs, path::{Path, PathBuf}, process::{Command, Stdio}, sync::mpsc::{self, Receiver}, time::{Duration, Instant}};
use tempfile::{TempDir, tempdir};

fn node() -> PathBuf { let p = PathBuf::from(std::env::var_os("ProgramFiles").unwrap()).join(r"nodejs\node.exe"); assert!(p.is_file(), "Node.js is needed for the made-up agents"); p }
fn fake(d: &Path, code: &str) -> Exe { let f = d.join("fake agent.js"); fs::write(&f, code).unwrap(); Exe { program: node(), first: vec![f.to_string_lossy().into_owned()] } }
fn hub(d: &Path) -> (Hub, Receiver<Event>) { let (a, b) = mpsc::channel(); let a = std::sync::Mutex::new(a); (Hub::start_in(&d.join("run dir"), Box::new(move |e| { let _ = a.lock().unwrap().send(e); })).unwrap(), b) }
fn launch(d: &Path, agent: &str, shell: &str) -> Launch { Launch { session: "s1".into(), agent: agent.into(), shell: shell.into(), dir: d.into(), ..Default::default() } }
fn shows(r: &Ready, dir: &Path, want: &str, typed: Option<(&str, &str)>) -> String {
    let (a, b) = mpsc::channel();
    let t = Term::start(&r.command, dir, &r.env, 400, 50, Box::new(move |n| { let _ = a.send(n); })).unwrap();
    let (mut all, end, mut typed) = (vec![], Instant::now() + Duration::from_secs(60), typed);
    loop {
        match b.recv_timeout(end.saturating_duration_since(Instant::now())) {
            Ok(term::News::Bytes(x)) => { t.drawn(x.len()); if x.windows(4).any(|w| w == b"\x1b[6n") { t.write(b"\x1b[1;1R".to_vec()).unwrap() } all.extend(x) }
            _ => panic!("no {want:?} in {:?}", String::from_utf8_lossy(&all)),
        }
        let s = String::from_utf8_lossy(&all).into_owned();
        match typed { Some((when, x)) => if s.contains(when) { typed = None; t.write(x.as_bytes().to_vec()).unwrap() }, None => if s.contains(want) { return s } }
    }
}
/// Writes down what it was given, where nothing on the way can break lines.
const ARGS: &str = "require('fs').writeFileSync('got.json', JSON.stringify({ a: process.argv.slice(2), home: process.env.CLAUDE_CONFIG_DIR ?? '', in: process.cwd() })); console.log('HERE')";
fn got(d: &Path) -> serde_json::Value { serde_json::from_str(&fs::read_to_string(d.join("got.json")).unwrap()).unwrap() }

const NASTY: &str = "글 목록을 \"고쳐\" 줘 & echo 나쁨 | %PATH% $HOME `x` $(y) 'z' !A! ^ <b> C:\\끝\\\n둘째 줄 /boards.do a=/b";
#[test]
fn every_shell_hands_the_text_on_unchanged_and_stays_open() {
    for shell in ["powershell", "cmd", "bash"] {
        let d = tempdir().unwrap();
        let (h, _) = hub(d.path());
        let r = h.prepare_with(&Launch { prompt: NASTY.into(), context: "문제: \"둘\"\n경로 C:\\a".into(), ..launch(d.path(), "codex", shell) }, &fake(d.path(), ARGS), None).unwrap();
        // The mark of the end comes through the console, and the shell is still there for the person.
        shows(&r, d.path(), "lane-agent-end", None);
        let a = got(d.path())["a"].clone();
        let a: Vec<&str> = a.as_array().unwrap().iter().map(|x| x.as_str().unwrap()).collect();
        assert_eq!(*a.last().unwrap(), NASTY, "{shell}");
        assert!(a.contains(&"tui.notification_method=\"osc9\"") && a.contains(&"developer_instructions=\"문제: \\\"둘\\\"\\n경로 C:\\\\a\""), "{shell}: {a:?}");
    }
}
#[test]
fn the_shell_lives_on_after_the_agent() {
    let d = tempdir().unwrap();
    let (h, _) = hub(d.path());
    let r = h.prepare_with(&launch(d.path(), "codex", "powershell"), &fake(d.path(), ARGS), None).unwrap();
    shows(&r, d.path(), "still 42", Some(("lane-agent-end", "echo \"still $(6*7)\"\r")));
}
#[test]
fn a_batch_file_gets_no_signs_that_cmd_would_obey() {
    for shell in ["powershell", "cmd"] {
        let d = tempdir().unwrap();
        let (h, _) = hub(d.path());
        let js = fake(d.path(), ARGS);
        let cmd = d.path().join("claude.cmd");
        fs::write(&cmd, format!("@\"{}\" \"{}\" %*\r\n", js.program.display(), js.first[0])).unwrap();
        let r = h.prepare_with(&Launch { prompt: "a \" & echo x> planted.txt & \" %OS% 끝".into(), ..launch(d.path(), "claude", shell) }, &Exe::from(cmd), None).unwrap();
        shows(&r, d.path(), "lane-agent-end", None);
        assert_eq!(got(d.path())["a"].as_array().unwrap().last().unwrap(), "a ' & echo x> planted.txt & ' ％OS％ 끝", "{shell}");
        assert!(!d.path().join("planted.txt").exists());
    }
}
#[test]
fn wsl_gets_the_same_text() {
    if agents::tools().iter().any(|t| t.id == "wsl" && !t.problem.is_empty()) { eprintln!("no WSL here: not tested"); return }
    let d = tempdir().unwrap();
    let (h, _) = hub(d.path());
    let exe = Exe { program: "printf".into(), first: vec!["<%s>\\n".into()] };
    let r = h.prepare_with(&Launch { prompt: "\"둘\" $HOME 'z' 끝".into(), ..launch(d.path(), "claude", "wsl") }, &exe, None).unwrap();
    // The console paints its text a moment after it has passed the mark on.
    let s = shows(&r, d.path(), "<\"둘\" $HOME 'z' 끝>", None);
    assert!(s.contains("</mnt/c/"), "{s}");
    assert!(h.prepare_with(&launch(d.path(), "claude", "wsl"), &exe, Some(d.path())).unwrap_err().contains("WSL"));
}
#[test]
fn an_account_and_a_login() {
    let d = tempdir().unwrap();
    let (h, _) = hub(d.path());
    let home = d.path().join("own home"); fs::create_dir(&home).unwrap();
    let r = h.prepare_with(&Launch { login: true, prompt: "x".into(), ..launch(d.path(), "claude", "cmd") }, &fake(d.path(), ARGS), Some(&home)).unwrap();
    shows(&r, d.path(), "lane-agent-end", None);
    let g = got(d.path());
    assert_eq!(g["a"], serde_json::json!(["auth", "login"]));
    assert_eq!(g["home"], home.to_string_lossy().as_ref());
}
#[test]
fn a_plain_shell_and_what_cannot_start() {
    let d = tempdir().unwrap();
    let (h, _) = hub(d.path());
    let r = h.prepare(&launch(d.path(), "shell", "cmd")).unwrap();
    assert_eq!(r.command, ["cmd.exe"]);
    shows(&r, d.path(), "sum 7", Some((">", "set /a x=3+4 >nul & cmd /v:on /c echo sum !x!\r")));
    assert!(h.prepare(&Launch { dir: d.path().join("none"), ..launch(d.path(), "shell", "cmd") }).unwrap_err().contains("폴더를 찾을 수 없습니다"));
    assert!(h.prepare(&launch(d.path(), "shell", "fish")).unwrap_err().contains("알 수 없는 셸"));
    assert!(h.prepare(&Launch { session: "../x".into(), ..launch(d.path(), "shell", "cmd") }).is_err());
    let e = fake(d.path(), "");
    assert!(h.prepare_with(&Launch { prompt: "가".repeat(5001), ..launch(d.path(), "claude", "powershell") }, &e, None).unwrap_err().contains("5000자"));
}

/// Runs the line of one hook the way Claude Code does, through a shell.
fn hook(settings: &serde_json::Value, event: &str, body: &str, bash: bool) {
    let line = if event == "StatusLine" { &settings["statusLine"]["command"] } else { &settings["hooks"][event][0]["hooks"][0]["command"] }.as_str().unwrap().to_string();
    let mut c = if bash { let mut c = Command::new(r"C:\Program Files\Git\bin\bash.exe"); c.args(["-c", &line]); c } else { let mut c = Command::new("powershell.exe"); c.args(["-NoProfile", "-Command", &line]); c };
    let mut p = c.stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
    std::io::Write::write_all(p.stdin.as_mut().unwrap(), body.as_bytes()).unwrap();
    let o = p.wait_with_output().unwrap();
    assert!(o.status.success() && o.stdout.is_empty(), "{event}: {:?} {:?}", o.status, String::from_utf8_lossy(&o.stdout));
}
fn settings(r: &Ready) -> serde_json::Value { let l = &r.env["LANE_LINE"]; let f = l.split('"').find(|p| p.ends_with("s1.json")).unwrap().replace("\\\\", "\\"); serde_json::from_str(&fs::read_to_string(f).unwrap()).unwrap() }
#[test]
fn hooks_tell_what_happens_and_nothing_else_gets_in() {
    let d = tempdir().unwrap();
    let (h, heard) = hub(d.path());
    let r = h.prepare_with(&launch(d.path(), "claude", "powershell"), &fake(d.path(), ""), None).unwrap();
    let s = settings(&r);
    let next = || heard.recv_timeout(Duration::from_secs(10)).unwrap();
    for bash in [true, false] {
        hook(&s, "UserPromptSubmit", r#"{"prompt":"secret"}"#, bash);
        let e = next(); assert_eq!((&e.session[..], &e.kind[..], &e.text[..]), ("s1", "prompt", ""));
        hook(&s, "PermissionRequest", r#"{"tool_name":"Bash","tool_input":{"command":"mvn -q test\nrm x","run_in_background":true}}"#, bash);
        let e = next(); assert_eq!((&e.kind[..], &e.tool[..]), ("ask", "Bash")); assert!(e.text.starts_with("mvn -q test\nrm x") && e.text.contains("run_in_background: true"), "{}", e.text);
        hook(&s, "Stop", "{}", bash);
        assert_eq!(next().kind, "stop");
        hook(&s, "StatusLine", r#"{"rate_limits":{"five_hour":{"used_percentage":41.5,"resets_at":1790000000}}}"#, bash);
        let e = next(); assert_eq!(e.kind, "limits"); assert_eq!(e.five.unwrap().used, 41.5); assert!(e.week.is_none());
    }
    hook(&s, "StatusLine", "{}", true); // before the first answer there is nothing to tell
    // A large body: curl asks first whether it may send it.
    hook(&s, "PostToolUse", &format!(r#"{{"tool_name":"Read","tool_input":{{}},"tool_response":"{}"}}"#, "x".repeat(3_000_000)), true);
    assert_eq!(next().kind, "did");
    let url = s["hooks"]["Stop"][0]["hooks"][0]["command"].as_str().unwrap().split('"').find(|p| p.starts_with("http")).unwrap().to_string();
    let code = |url: &str, more: &[&str]| { let o = Command::new("curl.exe").args(["-s", "-o", "NUL", "-w", "%{http_code}"]).args(more).arg(url).output().unwrap(); String::from_utf8_lossy(&o.stdout).into_owned() };
    assert_eq!(code(&url, &["-d", "{}"]), "200"); assert_eq!(next().kind, "stop");
    assert_eq!(code(&url, &[]), "404", "reading is not telling");
    assert_eq!(code(&url.replace("/s1/", "/s2/"), &["-d", "{}"]), "404");
    assert_eq!(code(&url.replace("/s1/", "/s1/0"), &["-d", "{}"]), "404");
    h.forget("s1");
    assert_eq!(code(&url, &["-d", "{}"]), "404");
    assert!(heard.try_recv().is_err());
    drop(h);
    assert_eq!(fs::read_dir(d.path().join("run dir")).unwrap().count(), 0, "nothing stays behind");
}
#[test]
fn what_the_session_changed_and_what_the_person_changed() {
    let d = tempdir().unwrap();
    let (h, _) = hub(d.path());
    let r = h.prepare_with(&launch(d.path(), "claude", "powershell"), &fake(d.path(), ""), None).unwrap();
    let s = settings(&r);
    let f = d.path().join("한글 A.java");
    let p = f.to_string_lossy().into_owned();
    let body = serde_json::json!({"tool_name": "Edit", "tool_input": {"file_path": p, "old_string": "a", "new_string": "b"}}).to_string();
    let edit = |text: &str| { hook(&s, "PreToolUse", &body, true); fs::write(&f, text).unwrap(); hook(&s, "PostToolUse", &body, true); };
    fs::write(&f, "1\r\n2\r\n3\r\n4\r\n5\r\n6\r\n").unwrap();
    assert!(h.changes("s1", &p).is_none());
    edit("1\r\nzwei\r\n3\r\n4\r\n5\r\n6\r\n");
    let c = h.changes("s1", &p.to_uppercase()).unwrap();
    assert_eq!((&c.old[..], &c.new[..]), ("1\n2\n3\n4\n5\n6\n", "1\nzwei\n3\n4\n5\n6\n"));
    assert_eq!(h.files("s1"), [p.clone()]);
    // The person changes line 5: that is no work of the session.
    fs::write(&f, "1\nzwei\n3\n4\nmine\n6\n").unwrap();
    assert_eq!(h.changes("s1", &p).unwrap().old, "1\n2\n3\n4\nmine\n6\n");
    edit("1\nzwei\n3\n4\nmine\n6\n7\n");
    assert_eq!(h.changes("s1", &p).unwrap().old, "1\n2\n3\n4\nmine\n6\n");
    // Kept: from now on it counts as the file itself. Then the last change is taken back by hand.
    h.settle("s1", &p, "1\nzwei\n3\n4\nmine\n6\n");
    assert_eq!(h.changes("s1", &p).unwrap().old, "1\nzwei\n3\n4\nmine\n6\n");
    fs::write(&f, "1\nzwei\n3\n4\nmine\n6\n").unwrap();
    assert!(h.changes("s1", &p).is_none());
    assert!(h.changes("s2", &p).is_none());
}

const CLAUDE: &str = r#"
const say = v => console.log(JSON.stringify(v)); let n = 0
require('fs').writeFileSync('args.json', JSON.stringify(process.argv.slice(2)))
require('readline').createInterface({ input: process.stdin }).on('line', l => { const v = JSON.parse(l)
  if (v.type === 'user') { say({ type: 'system', subtype: 'init', session_id: 'c-1' }); say({ type: 'assistant', message: { content: [{ type: 'text', text: '들음: ' + v.message.content[0].text }, { type: 'tool_use', name: 'Read', input: { file_path: 'a.ts' } }] } })
    say({ type: 'control_request', request_id: 'q1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'npm test' } } }) }
  else { say({ type: 'assistant', message: { content: [{ type: 'text', text: v.response.response.behavior + ' ' + (v.response.response.updatedInput?.command ?? '') }] } }); say({ type: 'result', subtype: 'success', result: 'x' }) } })"#;
fn bot(ask: &Ask, exe: &Exe) -> (lane_core::Result<Bot>, Receiver<News>) { let (a, b) = mpsc::channel(); (Bot::start_with(ask, exe, None, Box::new(move |n| { let _ = a.send(n); })), b) }
fn here(d: &TempDir, agent: &str) -> Ask { Ask { agent: agent.into(), dir: d.path().to_string_lossy().into_owned(), prompt: "안녕\n\"둘\"".into(), ..Default::default() } }
#[test]
fn a_bot_answers_and_waits_for_a_yes() {
    for allow in [true, false] {
        let d = tempdir().unwrap();
        let (b, news) = bot(&Ask { edit: true, ..here(&d, "claude") }, &fake(d.path(), CLAUDE));
        let b = b.unwrap();
        let next = || news.recv_timeout(Duration::from_secs(20)).unwrap();
        assert_eq!(next(), News::Session { id: "c-1".into() });
        assert_eq!(next(), News::Text { text: "들음: 안녕\n\"둘\"".into() });
        assert_eq!(next(), News::Doing { text: "파일 읽는 중: a.ts".into() });
        assert_eq!(next(), News::Ask { id: "q1".into(), tool: "Bash".into(), text: "npm test".into(), files: vec![] });
        assert!(news.recv_timeout(Duration::from_millis(400)).is_err(), "nothing goes on without an answer");
        b.answer("q1", allow).unwrap();
        assert!(b.answer("q1", allow).is_err(), "once");
        assert_eq!(next(), News::Text { text: if allow { "allow npm test" } else { "deny " }.into() });
        assert_eq!(next(), News::End { error: String::new() });
        let a = fs::read_to_string(d.path().join("args.json")).unwrap();
        assert!(a.contains("disableAllHooks") && !a.contains("bypass"), "{a}");
    }
}
#[test]
fn a_codex_bot_reads_and_failures_say_why() {
    let d = tempdir().unwrap();
    let code = "let t='';process.stdin.on('data',x=>t+=x).on('end',()=>{const s=v=>console.log(JSON.stringify(v));s({type:'thread.started',thread_id:'t-1'});s({type:'item.completed',item:{type:'agent_message',text:t+' '+process.argv.includes('sandbox_mode=\"read-only\"')}});s({type:'turn.completed'})})";
    let (b, news) = bot(&here(&d, "codex"), &fake(d.path(), code));
    let _b = b.unwrap();
    let all: Vec<News> = (0..3).map(|_| news.recv_timeout(Duration::from_secs(20)).unwrap()).collect();
    assert_eq!(all, [News::Session { id: "t-1".into() }, News::Text { text: "안녕\n\"둘\" true".into() }, News::End { error: String::new() }]);
    let (b, news) = bot(&here(&d, "claude"), &fake(d.path(), "console.error('Not logged in. Run /login'); process.exit(1)"));
    let _b = b.unwrap();
    assert!(matches!(news.recv_timeout(Duration::from_secs(20)).unwrap(), News::End { error } if error.contains("로그인이 필요합니다")));
    let e = fake(d.path(), "");
    assert!(bot(&Ask { edit: true, ..here(&d, "codex") }, &e).0.err().unwrap().contains("읽기만"));
    assert!(bot(&Ask { dir: String::new(), ..here(&d, "codex") }, &e).0.err().unwrap().contains("막을 방법이 없어"));
    assert!(bot(&Ask { resume: "--x".into(), ..here(&d, "codex") }, &e).0.is_err());
}
#[test]
fn stopping_a_bot_ends_it() {
    let d = tempdir().unwrap();
    let (b, news) = bot(&here(&d, "claude"), &fake(d.path(), "setInterval(()=>{},1000)"));
    std::thread::sleep(Duration::from_millis(500));
    drop(b);
    assert!(matches!(news.recv_timeout(Duration::from_secs(10)).unwrap(), News::End { .. }));
}
#[test]
fn accounts_tell_the_plan_but_no_name() {
    let d = tempdir().unwrap();
    let a = agents::account_with(&fake(d.path(), "console.log(JSON.stringify({loggedIn:true,email:'me@example.com',subscriptionType:'max'}))"), "claude", None).unwrap();
    assert_eq!((a.logged_in, &a.plan[..]), (Some(true), "max"));
    assert!(!serde_json::to_string(&a).unwrap().contains("example.com"));
    let code = "if(process.argv[2]==='login')process.exit(0);require('readline').createInterface({input:process.stdin}).on('line',l=>{const m=JSON.parse(l),s=v=>console.log(JSON.stringify(v));if(m.method==='initialize')s({id:m.id,result:{}});if(m.method==='account/rateLimits/read'){s({method:'other',params:{}});s({id:m.id,result:{rateLimits:{primary:{usedPercent:65,windowDurationMins:10080,resetsAt:1790000000},secondary:null}}})}})";
    let a = agents::account_with(&fake(d.path(), code), "codex", None).unwrap();
    assert_eq!((a.logged_in, a.five, a.week.map(|w| w.used)), (Some(true), None, Some(65.0)));
    let a = agents::account_with(&fake(d.path(), "process.exit(1)"), "codex", None).unwrap();
    assert_eq!((a.logged_in, a.week), (Some(false), None));
}
#[test]
fn tools_are_looked_up_for_real() {
    let all = agents::tools();
    assert_eq!(all.iter().map(|t| &t.id[..]).collect::<Vec<_>>(), ["claude", "codex", "git", "svn", "powershell", "bash", "cmd", "wsl"]);
    let git = all.iter().find(|t| t.id == "git").unwrap();
    assert!(git.version.contains("git version") && git.problem.is_empty(), "{git:?}");
    for t in &all { assert!(t.problem.is_empty() != t.path.is_empty() || t.id == "wsl" || !t.path.is_empty(), "{t:?}"); println!("{t:?}") }
    let d = tempdir().unwrap();
    fs::write(d.path().join("codex.cmd"), "").unwrap();
    assert_eq!(agents::find_in("codex", [PathBuf::from("."), d.path().into()]), Some(d.path().join("codex.cmd")));
}
/// The way npm starts a tool that is a script.
fn shim(d: &Path, js: &Exe) -> Exe { let cmd = d.join("agent.cmd"); fs::write(&cmd, format!("@ECHO off\r\nSETLOCAL\r\nSET \"_prog={}\"\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%~dp0\\{}\" %*\r\n", js.program.display(), Path::new(&js.first[0]).file_name().unwrap().to_string_lossy()).replace("%_prog%", &js.program.to_string_lossy())).unwrap(); Exe::from(cmd) }
const RULES: &str = "첫 줄 \"따옴표\" & echo x> planted.txt\n둘째 줄 %OS% ^ | <b> !A! C:\\끝\\\n\" & echo y> planted.txt & \"";
#[test]
fn a_bot_behind_a_batch_file_gets_rules_of_many_lines_and_nothing_else_runs() {
    let d = tempdir().unwrap();
    let js = fake(d.path(), &CLAUDE.replace("const say", "{ const a = process.argv, i = a.indexOf('--append-system-prompt-file'); require('fs').writeFileSync('told.json', JSON.stringify({ file: a[i + 1], text: require('fs').readFileSync(a[i + 1], 'utf8') })) }\nconst say"));
    let (b, news) = bot(&Ask { edit: true, rules: RULES.into(), ..here(&d, "claude") }, &shim(d.path(), &js));
    let b = b.unwrap();
    let next = || news.recv_timeout(Duration::from_secs(20)).unwrap();
    assert_eq!(next(), News::Session { id: "c-1".into() });
    assert_eq!(next(), News::Text { text: "들음: 안녕\n\"둘\"".into() });
    next(); next();
    b.answer("q1", true).unwrap();
    next();
    assert_eq!(next(), News::End { error: String::new() });
    let told: serde_json::Value = serde_json::from_str(&fs::read_to_string(d.path().join("told.json")).unwrap()).unwrap();
    assert_eq!(told["text"], RULES);
    assert!(!Path::new(told["file"].as_str().unwrap()).exists(), "the file is gone with the bot");
    let args: Vec<String> = serde_json::from_str(&fs::read_to_string(d.path().join("args.json")).unwrap()).unwrap();
    let set = &args[args.iter().position(|a| a == "--settings").unwrap() + 1];
    assert!(serde_json::from_str::<serde_json::Value>(set).unwrap()["disableAllHooks"] == true, "{set}");
    assert!(!d.path().join("planted.txt").exists());
}
#[test]
fn codex_behind_a_batch_file_too() {
    let d = tempdir().unwrap();
    let js = fake(d.path(), "let t='';process.stdin.on('data',x=>t+=x).on('end',()=>{const s=v=>console.log(JSON.stringify(v));s({type:'item.completed',item:{type:'agent_message',text:JSON.stringify([t,process.argv.find(a=>a.startsWith('developer_instructions='))])}});s({type:'turn.completed'})})");
    let (b, news) = bot(&Ask { rules: RULES.into(), ..here(&d, "codex") }, &shim(d.path(), &js));
    let _b = b.unwrap();
    let News::Text { text } = news.recv_timeout(Duration::from_secs(20)).unwrap() else { panic!() };
    let got: Vec<String> = serde_json::from_str(&text).unwrap();
    assert_eq!(got[0], "안녕\n\"둘\"");
    // TOML and JSON write such a text alike.
    assert_eq!(serde_json::from_str::<String>(got[1].strip_prefix("developer_instructions=").unwrap()).unwrap(), RULES);
    assert!(!d.path().join("planted.txt").exists());
}
#[test]
fn a_shelf_never_loses_what_another_window_wrote() {
    let d = tempdir().unwrap();
    let (one, two) = (Shelf::new(d.path().join("agents")), Shelf::new(d.path().join("agents")));
    assert_eq!(one.load("rooms").unwrap(), "");
    assert_eq!(two.load("rooms").unwrap(), "");
    one.keep("rooms", "[1]").unwrap();
    one.keep("rooms", "[1,2]").unwrap();
    assert!(two.keep("rooms", "[3]").unwrap_err().contains("다른 Lane 창"));
    assert_eq!(two.load("rooms").unwrap(), "[1,2]");
    two.keep("rooms", "[1,2,3]").unwrap();
    assert!(one.keep("rooms", "[1,2,4]").is_err());
    // A window that has read nothing yet writes nothing.
    assert!(Shelf::new(d.path().join("agents")).keep("rooms", "[]").is_err());
    assert_eq!(fs::read_to_string(d.path().join("agents/rooms.json")).unwrap(), "[1,2,3]");
    assert!(one.keep("../x", "").is_err() && one.load("a.b").is_err());
}
#[test]
fn many_windows_at_once_lose_nothing() {
    let d = tempdir().unwrap();
    let all: Vec<_> = (0..4).map(|w| { let at = d.path().to_path_buf(); std::thread::spawn(move || { let s = Shelf::new(at); for n in 0..15 { loop { let mut v: Vec<u32> = serde_json::from_str(&s.load("runs").unwrap()).unwrap_or_default(); v.push(w * 100 + n); if s.keep("runs", &serde_json::to_string(&v).unwrap()).is_ok() { break } } } }) }).collect();
    for t in all { t.join().unwrap() }
    assert_eq!(serde_json::from_str::<Vec<u32>>(&fs::read_to_string(d.path().join("runs.json")).unwrap()).unwrap().len(), 60);
}
#[test]
fn what_is_no_text_is_put_beside() {
    let d = tempdir().unwrap();
    let s = Shelf::new(d.path().into());
    fs::write(d.path().join("flows.json"), b"[\xff\xfe").unwrap();
    assert!(s.load("flows").unwrap_err().contains("flows-broken-"));
    let copy = fs::read_dir(d.path()).unwrap().flatten().find(|e| e.file_name().to_string_lossy().starts_with("flows-broken-")).unwrap();
    assert_eq!(fs::read(copy.path()).unwrap(), b"[\xff\xfe");
    assert_eq!(s.load("flows").unwrap(), "");
    s.keep("flows", "[]").unwrap();
}
