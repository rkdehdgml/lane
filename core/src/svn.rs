//! Version control besides Git: Subversion through an installed svn.exe, any other tool through commands the user wrote down,
//! and, for a project with none of them, the contents its files had before each save. Nothing here runs before it is asked for.
use crate::{Result, files, git::{self, Change, Conflict, Sides, inside, side, sides}, java, wire::Job};
use serde::Serialize;
use std::{
    collections::hash_map::DefaultHasher,
    env, fs,
    hash::{Hash, Hasher},
    io::Read,
    os::windows::{io::AsRawHandle, process::CommandExt},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex, atomic::{AtomicBool, Ordering}},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

// ---- Programs ----

/// A program for version control, as it was found on this PC.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Found { pub id: String, /** "" when it is not there */ pub path: String, pub version: String, /** why it cannot be used, or "" */ pub problem: String }

const PLACES: [(&str, &[&str]); 5] = [("git", &[r"Git\cmd"]), ("svn", &[r"TortoiseSVN\bin", r"SlikSvn\bin", r"Subversion\bin", r"VisualSVN\bin"]), ("hg", &["Mercurial", "TortoiseHg"]), ("p4", &["Perforce"]), ("cvs", &["CVSNT", r"CVS Suite\CVSNT Client"])];

/// Only whole folders are looked through: a relative one would mean the project, and whatever lies there.
pub fn find_in(name: &str, dirs: impl IntoIterator<Item = PathBuf>) -> Option<PathBuf> {
    let names: Vec<String> = if Path::new(name).extension().is_some_and(|e| ["exe", "cmd", "bat"].iter().any(|x| e.eq_ignore_ascii_case(x))) { vec![name.into()] } else { ["exe", "cmd", "bat"].iter().map(|e| format!("{name}.{e}")).collect() };
    dirs.into_iter().filter(|d| d.is_absolute()).find_map(|d| names.iter().map(|n| d.join(n)).find(|p| p.is_file()))
}
/// `LANE_SVN` names another program, which the tests need.
fn find(name: &str) -> Option<PathBuf> {
    if name == "svn" && let Some(p) = env::var_os("LANE_SVN") { return Some(PathBuf::from(p)).filter(|p| p.is_file()) }
    let known = PLACES.iter().find(|(n, _)| *n == name).map_or(&[][..], |(_, d)| d);
    let roots: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)"].iter().filter_map(env::var_os).map(PathBuf::from).collect();
    find_in(name, env::split_paths(&env::var_os("PATH").unwrap_or_default()).chain(roots.iter().flat_map(|r| known.iter().map(move |k| r.join(k)))))
}
/// Looks for the five programs and asks each for its version.
pub fn tools() -> Vec<Found> {
    let all: Vec<_> = PLACES.iter().map(|(id, _)| thread::spawn(move || {
        let Some(p) = find(id) else { return Found { id: id.to_string(), path: String::new(), version: String::new(), problem: "이 PC에서 찾지 못했습니다.".into() } };
        let ask: &[&str] = match *id { "p4" => &["-V"], "git" | "cvs" => &["--version"], _ => &["--version", "--quiet"] };
        let (version, problem) = match exec(&env::temp_dir(), &p, &ask.iter().map(|s| s.to_string()).collect::<Vec<_>>(), 15) {
            Ok(o) if o.code == 0 => (decoded(&o.out).lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or_default().chars().take(80).collect(), String::new()),
            _ => (String::new(), "찾았지만 실행되지 않습니다. 다시 설치하세요.".to_string()),
        };
        Found { id: id.to_string(), path: p.to_string_lossy().into_owned(), version, problem }
    })).collect();
    all.into_iter().filter_map(|t| t.join().ok()).collect()
}

struct Out { code: i32, out: Vec<u8>, err: Vec<u8> }
fn decoded(b: &[u8]) -> String { files::decode(b).map_or_else(|| String::from_utf8_lossy(b).into_owned(), |d| d.text.into_owned()).replace("\r\n", "\n") }

/// What runs now, by its folder, each with the sign that tells it to stop.
static RUNNING: Mutex<Vec<(PathBuf, Arc<AtomicBool>)>> = Mutex::new(vec![]);
fn running() -> std::sync::MutexGuard<'static, Vec<(PathBuf, Arc<AtomicBool>)>> { RUNNING.lock().unwrap_or_else(|e| e.into_inner()) }
fn folder(dir: &Path) -> PathBuf { files::plain(dir).to_string_lossy().trim_end_matches('\\').to_lowercase().into() }
struct Listed(Arc<AtomicBool>);
impl Listed { fn new(dir: &Path) -> Self { let s = Arc::new(AtomicBool::new(false)); running().push((folder(dir), s.clone())); Self(s) } }
impl Drop for Listed { fn drop(&mut self) { running().retain(|r| !Arc::ptr_eq(&r.1, &self.0)) } }
/// Ends the svn or the command of the user that runs in this folder. False: nothing did.
pub fn stop(dir: &Path) -> bool { let at = folder(dir); let mut any = false; for (d, s) in running().iter() { if *d == at { s.store(true, Ordering::Relaxed); any = true } } any }
const STOPPED: &str = "멈췄습니다.";

/// Runs to the end or for so many seconds. What it started ends with it.
fn exec(dir: &Path, program: &Path, args: &[String], seconds: u64) -> Result<Out> {
    const MOST: u64 = 64 << 20;
    let name = program.file_stem().unwrap_or_default().to_string_lossy().into_owned();
    if !dir.is_dir() { return Err(format!("폴더를 찾을 수 없습니다: {}", dir.display())) }
    let mut p = Command::new(program).args(args).current_dir(files::plain(dir)).env("LC_MESSAGES", "C").env("LANGUAGE", "C").creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("{name} 명령을 실행하지 못했습니다.\n{e}"))?;
    let job = Job::new();
    job.add(p.as_raw_handle());
    fn all(from: impl Read + Send + 'static) -> thread::JoinHandle<Vec<u8>> { thread::spawn(move || { let mut from = from; let mut b = vec![]; let _ = (&mut from).take(MOST).read_to_end(&mut b); let _ = std::io::copy(&mut from, &mut std::io::sink()); b }) }
    let (out, err) = (all(p.stdout.take().ok_or("출력을 읽지 못했습니다.")?), all(p.stderr.take().ok_or("출력을 읽지 못했습니다.")?));
    let (from, mut rest, listed) = (Instant::now(), 5, Listed::new(dir));
    let code = loop {
        match p.try_wait() {
            Ok(Some(s)) => break s.code().unwrap_or(-1),
            Ok(None) if listed.0.load(Ordering::Relaxed) => { let _ = p.kill(); drop(job); let _ = p.wait(); return Err(STOPPED.into()) }
            Ok(None) if from.elapsed() < Duration::from_secs(seconds) => { thread::sleep(Duration::from_millis(rest)); rest = (rest * 2).min(80) }
            Ok(None) => { let _ = p.kill(); drop(job); let _ = p.wait(); return Err(format!("{name} 명령이 {seconds}초 안에 끝나지 않아 멈췄습니다.\n네트워크와 로그인 상태를 확인한 뒤 다시 시도하세요.")) }
            Err(e) => return Err(format!("{name}의 끝을 기다리지 못했습니다. ({e})")),
        }
    };
    drop(job); // Whatever still holds the pipes would keep the readers waiting.
    Ok(Out { code, out: out.join().unwrap_or_default(), err: err.join().unwrap_or_default() })
}

// ---- Subversion ----

#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status { /** "" when the folder is no working copy */ pub url: String, /** below the top of the repository, "trunk" */ pub path: String, pub revision: u64, /** paths from the folder asked about */ pub changes: Vec<Change> }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Revision { pub revision: u64, pub author: String, /** ISO 8601 */ pub date: String, pub title: String, /** all of what was written */ pub message: String, /** the folder all its files lie in */ pub path: String, /** paths from the top of the repository, with `/` in front */ pub files: Vec<Change> }

const LONG: u64 = 600;
fn svn(dir: &Path, args: &[&str]) -> Result<Out> {
    let exe = find("svn").ok_or("이 PC에서 svn 명령줄 도구를 찾지 못했습니다.\nTortoiseSVN이라면 설치 프로그램에서 'command line client tools'를 함께 설치한 뒤 다시 시도하세요.")?;
    let all: Vec<String> = args.iter().map(|a| a.to_string()).chain(["--non-interactive".into()]).collect();
    // After `--` nothing is taken for an option, so it has to stand before the names.
    let all = match all.iter().position(|a| a == "--") { Some(i) => { let mut v = all; let last = v.pop().unwrap_or_default(); v.insert(i, last); v } None => all };
    if all.iter().map(|a| a.len() + 3).sum::<usize>() > 30_000 { return Err("한 번에 넘길 수 있는 것보다 고른 파일이 많습니다. 나누어서 하세요.".into()) }
    let done = exec(dir, &exe, &all, LONG);
    // An svn that was ended leaves its own lock on the working copy.
    if let Err(e) = &done && e == STOPPED && let Some(first) = args.first().filter(|a| ["update", "switch", "checkout", "commit", "add", "delete", "revert", "resolve"].contains(a)) {
        let clean = exec(dir, &exe, &["cleanup".into(), "--non-interactive".into(), ".".into()], 60).is_ok_and(|o| o.code == 0);
        return Err(format!("{STOPPED}{}{}", match *first { "commit" => " 서버에는 이미 들어갔을 수 있습니다. 다시 커밋하기 전에 History에서 확인하세요.", "update" | "switch" | "checkout" => " 일부 파일은 이미 바뀌었을 수 있습니다. 다시 하면 이어서 받습니다.", _ => "" }, if clean { "" } else { "\n작업 폴더가 잠겨 있다고 나오면 명령줄에서 svn cleanup을 실행하세요." }))
    }
    done
}
fn must(dir: &Path, what: &str, args: &[&str]) -> Result<Vec<u8>> { let o = svn(dir, args)?; if o.code == 0 { Ok(o.out) } else { Err(explain(what, &o)) } }
fn explain(what: &str, o: &Out) -> String {
    let said = decoded(if o.err.is_empty() { &o.out } else { &o.err }).trim().to_string();
    let has = |c: &[&str]| c.iter().any(|c| said.contains(c));
    let hint = if has(&["E170001", "E215004"]) { "서버가 로그인을 요구합니다. Lane은 비밀번호를 묻거나 저장하지 않습니다. 명령줄이나 TortoiseSVN에서 한 번 로그인해 저장한 뒤 다시 시도하세요." }
        else if has(&["E155004"]) { "작업 폴더가 잠겨 있습니다. 다른 SVN 작업이 끝났는지 확인하고, 아니면 명령줄에서 svn cleanup을 실행하세요." }
        else if has(&["E160024", "E155011", "E170004", "E160028"]) { "저장소에 더 새로운 내용이 있습니다. Update로 받은 뒤 다시 시도하세요." }
        else if has(&["E230001"]) { "서버 인증서를 믿을 수 없습니다. 명령줄에서 주소와 인증서를 확인한 뒤 다시 시도하세요." }
        else if has(&["E170013", "E731001", "E730061", "E730060"]) { "서버에 닿지 못했습니다. 네트워크와 주소를 확인하세요." }
        else { "" };
    format!("{what}지 못했습니다.\n{}{said}", if hint.is_empty() { String::new() } else { format!("{hint}\n") })
}

/// A name from the page as svn takes it: inside the folder, never an option, and no `@` read as a revision.
fn arg(dir: &Path, path: &str) -> Result<String> {
    if path != "." { inside(dir, path)?; }
    Ok(format!("{}{}", if path == "." { ".".into() } else { format!("./{path}") }, if path.contains('@') { "@" } else { "" }))
}
fn args_of(dir: &Path, paths: &[String]) -> Result<Vec<String>> { if paths.is_empty() { return Err("파일을 고르세요.".into()) } paths.iter().map(|p| arg(dir, p)).collect() }
fn with<'a>(first: &[&'a str], names: &'a [String]) -> Vec<&'a str> { first.iter().copied().chain(["--"]).chain(names.iter().map(String::as_str)).collect() }

/// Whether the folder belongs to a working copy. Needs no program.
pub fn working(dir: &Path) -> bool { files::plain(dir).ancestors().any(|d| d.join(".svn").is_dir()) }

/// Own changes, those of the server, and which of the own are files that vanished without svn knowing.
struct Seen { mine: Vec<Change>, theirs: Vec<Change>, missing: Vec<String> }
fn read_status(dir: &Path, server: bool) -> Result<Seen> {
    let out = must(dir, "변경 내용을 읽", if server { &["status", "--xml", "--show-updates", "."] } else { &["status", "--xml", "."] })?;
    let doc = Node::read(&String::from_utf8_lossy(&out));
    let (mut mine, mut theirs, mut missing) = (vec![], vec![], vec![]);
    for e in doc.all("entry") {
        let path = e.at("path").replace('\\', "/");
        let change = |kind: &str| Change { path: path.clone(), old: String::new(), kind: kind.into() };
        if let Some(w) = e.child("wc-status") {
            let kind = if w.at("item") == "conflicted" || w.at("props") == "conflicted" || w.at("tree-conflicted") == "true" { "conflict" } else {
                match w.at("item") { "added" => "added", "deleted" | "missing" => "deleted", "unversioned" => "untracked", "modified" | "replaced" | "obstructed" | "incomplete" => "modified", _ if w.at("props") == "modified" => "modified", _ => "" }
            };
            if w.at("item") == "missing" { missing.push(path.clone()) }
            if !kind.is_empty() { mine.push(change(kind)) }
        }
        if let Some(r) = e.child("repos-status") {
            // A folder counts as modified when something in it does; that is told of the file itself.
            let kind = match r.at("item") { "modified" if r.at("props") != "modified" && dir.join(&path).is_dir() => "", "added" => "added", "deleted" => "deleted", "none" if r.at("props") == "none" => "", _ => "modified" };
            if !kind.is_empty() { theirs.push(change(kind)) }
        }
    }
    // The copies svn lays beside a file in conflict are its own business.
    let stuck: Vec<String> = mine.iter().filter(|c| c.kind == "conflict").map(|c| format!("{}.", c.path)).collect();
    mine.retain(|c| c.kind != "untracked" || !stuck.iter().any(|s| c.path.strip_prefix(s.as_str()).is_some_and(|r| r == "mine" || r.strip_prefix('r').is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())))));
    for l in [&mut mine, &mut theirs] { l.sort_by_cached_key(|c| (c.kind != "conflict", c.path.to_lowercase())) }
    Ok(Seen { mine, theirs, missing })
}
pub fn status(dir: &Path) -> Result<Status> {
    if !working(dir) { return Ok(Status::default()) }
    let info = Node::read(&String::from_utf8_lossy(&must(dir, "작업 폴더를 읽", &["info", "--xml", "."])?));
    let e = info.all("entry").into_iter().next().ok_or("svn의 답을 읽지 못했습니다.")?;
    let below = e.text("relative-url");
    Ok(Status { url: e.text("url"), path: below.trim_start_matches("^/").into(), revision: e.at("revision").parse().unwrap_or(0), changes: read_status(dir, false)?.mine })
}
/// What Update would bring. Asks the server.
pub fn incoming(dir: &Path) -> Result<Vec<Change>> { Ok(read_status(dir, true)?.theirs) }

fn cat(dir: &Path, what: &str) -> Result<Option<Vec<u8>>> { must(dir, "파일 내용을 읽", &["cat", "--", what]).map(Some) }
fn disk(dir: &Path, path: &str) -> Result<Option<Vec<u8>>> {
    let p = inside(dir, path)?;
    if !p.exists() { return Ok(None) }
    fs::read(&p).map(Some).map_err(|e| format!("파일을 읽지 못했습니다: {path}\n{e}"))
}
fn folder_note(dir: &Path, path: &str) -> Option<Sides> { (path == "." || inside(dir, path).is_ok_and(|p| p.is_dir())).then(|| Sides { note: "폴더입니다. 안의 파일을 고르세요.".into(), ..Default::default() }) }
/// BASE against the file on disk.
pub fn diff(dir: &Path, path: &str, kind: &str) -> Result<Sides> {
    if let Some(n) = folder_note(dir, path) { return Ok(n) }
    let name = arg(dir, path)?;
    let old = if ["added", "untracked"].contains(&kind) { None } else {
        let o = svn(dir, &["cat", "-r", "BASE", "--", &name])?;
        if o.code == 0 { Some(o.out) } else if kind == "conflict" { None } else { return Err(explain("파일 내용을 읽", &o)) }
    };
    Ok(sides(side(old), side(disk(dir, path)?)))
}

/// The file on disk against the newest one of the server. Asks the server.
pub fn incoming_diff(dir: &Path, path: &str, kind: &str) -> Result<Sides> {
    if let Some(n) = folder_note(dir, path) { return Ok(n) }
    let mine = disk(dir, path)?;
    if kind == "deleted" { return Ok(sides(side(mine), side(None))) }
    Ok(sides(side(mine), side(cat(dir, &format!("{}@HEAD", place(dir, path)?))?)))
}
/// Where a file lies in the repository. One that is new there has no name in the working copy yet, so the nearest folder that has one is asked; that may be switched to another branch.
fn place(dir: &Path, path: &str) -> Result<String> {
    let mut at = path;
    loop {
        let o = svn(dir, &["info", "--xml", "--", &arg(dir, at)?])?;
        let url = if o.code == 0 { Node::read(&String::from_utf8_lossy(&o.out)).all("entry").first().map(|e| e.text("url")).unwrap_or_default() } else { String::new() };
        if !url.is_empty() { return Ok(if at == path { url } else { format!("{}/{}", url.trim_end_matches('/'), escaped(if at == "." { path } else { path[at.len()..].trim_start_matches('/') })) }) }
        if at == "." { return Err(explain("작업 폴더를 읽", &o)) }
        at = at.rsplit_once('/').map_or(".", |x| x.0);
    }
}
/// A name as a part of an address; svn would take the `%20` of a name for a space.
fn escaped(path: &str) -> String { path.bytes().map(|b| if b.is_ascii_alphanumeric() || b"/-_.~".contains(&b) { char::from(b).to_string() } else { format!("%{b:02X}") }).collect() }

/// Brings the newest contents. True: conflicts are waiting to be solved.
pub fn update(dir: &Path) -> Result<bool> { must(dir, "받", &["update", "--accept", "postpone", "."])?; conflicts(dir) }
/// Makes the folder a copy of another branch or tag.
pub fn switch(dir: &Path, url: &str) -> Result<bool> { let url = address(url)?; must(dir, "위치를 바꾸", &["switch", "--accept", "postpone", "--", &url, "."])?; conflicts(dir) }
fn conflicts(dir: &Path) -> Result<bool> { Ok(read_status(dir, false)?.mine.iter().any(|c| c.kind == "conflict")) }
fn address(url: &str) -> Result<String> {
    let url = url.trim().trim_end_matches('/');
    let ok = ["svn://", "svn+ssh://", "http://", "https://", "file:///", "^/"].iter().any(|p| url.len() > p.len() && url.starts_with(p));
    if !ok || url.contains(char::is_control) { return Err("저장소 URL은 svn://, svn+ssh://, http://, https://, file:///로 시작해야 합니다.".into()) }
    Ok(if url.contains('@') { format!("{url}@") } else { url.into() })
}
/// Ties a folder to a place in a repository. Its files stay as they are; what differs shows as changed.
pub fn connect(dir: &Path, url: &str) -> Result<()> {
    if working(dir) { return Err("이미 SVN 작업 폴더입니다.".into()) }
    let url = address(url)?;
    if url.starts_with('^') { return Err("저장소 URL을 모두 적으세요.".into()) }
    must(dir, "SVN에 연결하", &["checkout", "--force", "--", &url, "."]).map(|_| ())
}

/// Commits exactly the given files; new ones are added, missing ones deleted first. Gives the new revision.
pub fn commit(dir: &Path, paths: &[String], message: &str) -> Result<String> {
    if message.trim().is_empty() { return Err("커밋 메시지를 입력하세요.".into()) }
    let names = args_of(dir, paths)?;
    let Seen { mine: now, missing, .. } = read_status(dir, false)?;
    let mine: Vec<&Change> = now.iter().filter(|c| paths.contains(&c.path)).collect();
    if mine.iter().any(|c| c.kind == "conflict") { return Err("충돌한 파일이 있습니다. 충돌을 먼저 해결하세요.".into()) }
    if mine.is_empty() { return Err("고른 파일에 바뀐 내용이 없습니다. 목록을 새로 고치세요.".into()) }
    // svn commits a folder with all that is in it. When something in there was left out, only the folder itself may go.
    let under = |d: &str, p: &str| p != d && (d == "." || p.strip_prefix(d).is_some_and(|r| r.starts_with('/')));
    let left_out = mine.iter().any(|c| now.iter().any(|o| under(&c.path, &o.path) && !paths.contains(&o.path)));
    if left_out && let Some(c) = mine.iter().find(|c| c.kind == "deleted" && now.iter().any(|o| under(&c.path, &o.path)) || c.kind == "untracked" && inside(dir, &c.path).is_ok_and(|p| p.is_dir())) {
        return Err(format!("{} 폴더는 안의 파일과 함께 커밋해야 합니다. 안의 파일도 모두 고르거나 이 폴더만 따로 커밋하세요.", c.path))
    }
    let pick = |test: &dyn Fn(&Change) -> bool| -> Result<Vec<String>> { mine.iter().filter(|c| test(c)).map(|c| arg(dir, &c.path)).collect() };
    let fresh = pick(&|c| c.kind == "untracked")?;
    let gone = pick(&|c| missing.contains(&c.path))?;
    if !fresh.is_empty() { must(dir, "새 파일을 추가하", &with(&["add", "--parents"], &fresh))?; }
    let done = (|| {
        if !gone.is_empty() { must(dir, "지운 파일을 표시하", &with(&["delete", "--force"], &gone))?; }
        let (at, mut file) = git::tempfile()?;
        let wrote = std::io::Write::write_all(&mut file, message.trim().as_bytes());
        drop(file);
        let name = at.to_string_lossy().into_owned();
        let mut first = vec!["commit", "-F", &name, "--encoding", "UTF-8"];
        if left_out { first.extend(["--depth", "empty"]) }
        let o = wrote.map_err(|e| format!("커밋 메시지를 쓰지 못했습니다. ({e})")).and_then(|()| must(dir, "커밋하", &with(&first, &names)));
        let _ = fs::remove_file(&at);
        o
    })();
    // New files go back to being unknown; revert leaves them on disk.
    if done.is_err() && !fresh.is_empty() { let _ = svn(dir, &with(&["revert", "--depth", "infinity"], &fresh)); }
    let said = decoded(&done?);
    Ok(said.lines().rev().find(|l| !l.trim().is_empty()).map(|l| l.chars().filter(char::is_ascii_digit).collect()).unwrap_or_default())
}
/// Throws away the changes of these files. New files stay on disk.
pub fn revert(dir: &Path, paths: &[String]) -> Result<()> { must(dir, "되돌리", &with(&["revert"], &args_of(dir, paths)?)).map(|_| ()) }
/// Takes or gives back the locks of files on the server.
pub fn lock(dir: &Path, paths: &[String], on: bool) -> Result<()> {
    let o = svn(dir, &with(&[if on { "lock" } else { "unlock" }], &args_of(dir, paths)?))?;
    // svn only warns about a file somebody else has locked.
    if o.code == 0 && !decoded(&o.err).contains("warning") { Ok(()) } else { Err(explain(if on { "잠그" } else { "잠금을 풀" }, &o)) }
}

/// Revisions that touch a file or folder below `dir` ("" is `dir` itself), newest first, from `from` on down (0: the newest). Asks the server.
pub fn log(dir: &Path, path: &str, from: u64, max: usize) -> Result<Vec<Revision>> {
    let range = if from == 0 { "HEAD:1".to_string() } else { format!("{from}:1") };
    let out = must(dir, "이력을 읽", &["log", "--xml", "--verbose", "--limit", &max.to_string(), "-r", &range, "--", &arg(dir, if path.is_empty() { "." } else { path })?])?;
    Ok(Node::read(&String::from_utf8_lossy(&out)).all("logentry").into_iter().map(|e| {
        let files: Vec<Change> = e.all("path").into_iter().map(|p| Change { path: p.text.clone(), old: p.at("copyfrom-path").into(), kind: match p.at("action") { "A" => "added", "D" => "deleted", _ => "modified" }.into() }).collect();
        let message = e.text("msg").trim().to_string();
        let title = message.lines().next().unwrap_or_default().to_string();
        Revision { revision: e.at("revision").parse().unwrap_or(0), author: e.text("author"), date: e.text("date"), title, message, path: common(&files), files }
    }).collect())
}
fn common(files: &[Change]) -> String {
    let mut it = files.iter().map(|f| f.path.rsplit_once('/').map_or("", |x| x.0));
    let first = it.next().unwrap_or_default().to_string();
    let same = it.fold(first, |a, b| a.split('/').zip(b.split('/')).take_while(|(x, y)| x == y).map(|(x, _)| x).collect::<Vec<_>>().join("/"));
    if same.is_empty() { "/".into() } else { same }
}
/// What a revision did to a file; `path` as `log` gives it.
pub fn revision_diff(dir: &Path, revision: u64, path: &str, old: &str, kind: &str) -> Result<Sides> {
    let at = |p: &str, r: u64| -> Result<String> { if !p.starts_with('/') || p.contains(char::is_control) || p.split('/').any(|x| x == "..") { return Err(format!("올바른 경로가 아닙니다: {p}")) } Ok(format!("^{}@{r}", escaped(p))) };
    let before = revision.checked_sub(1).ok_or("올바른 리비전이 아닙니다.")?;
    // A copy was made of one revision of its source, which may have changed or gone since.
    let made_of = if old.is_empty() { before } else {
        let out = must(dir, "이력을 읽", &["log", "--xml", "--verbose", "-r", &revision.to_string(), "--", &at(path, revision)?])?;
        Node::read(&String::from_utf8_lossy(&out)).all("path").into_iter().find(|p| p.text == path).and_then(|p| p.at("copyfrom-rev").parse().ok()).unwrap_or(before)
    };
    let was = if kind == "added" && old.is_empty() { None } else { cat(dir, &at(if old.is_empty() { path } else { old }, made_of)?)? };
    let now = if kind == "deleted" { None } else { cat(dir, &at(path, revision)?)? };
    Ok(sides(side(was), side(now)))
}

/// The copies svn laid beside a file in conflict.
fn beside(dir: &Path, path: &str, full: &Path) -> Result<git::Three> {
    let info = Node::read(&String::from_utf8_lossy(&must(dir, "충돌을 읽", &["info", "--xml", "--", &arg(dir, path)?])?));
    Ok(["prev-base-file", "prev-wc-file", "cur-base-file"].map(|tag| { let n = info.all(tag).into_iter().next()?.text.clone(); let p = Path::new(&n); fs::read(if p.is_absolute() { p.into() } else { full.parent()?.join(p.file_name()?) }).ok() }))
}
/// A file in conflict after Update, in the same shape as Git's.
pub fn conflict(dir: &Path, path: &str) -> Result<Conflict> {
    let full = inside(dir, path)?;
    let three = beside(dir, path, &full)?;
    let mut c = Conflict { our_name: "내 작업본".into(), their_name: "저장소".into(), ..Default::default() };
    git::weigh(dir, &full, &three, &mut c).or_else(|e| if e.starts_with("Git을 찾지") { Ok(()) } else { Err(e) })?;
    if three[1].is_none() && three[2].is_none() { c.note = "파일 내용이 아니라 이동이나 삭제가 부딪혔습니다. 지금 폴더에 있는 상태대로 해결할 수 있습니다.".into() }
    Ok(c)
}
/// Writes the solved text and marks the file resolved. None keeps what lies in the folder now.
pub fn resolve(dir: &Path, path: &str, solved: Option<&str>) -> Result<()> {
    let name = stuck(dir, path)?;
    if let Some(t) = solved { let full = inside(dir, path)?; let three = beside(dir, path, &full)?; git::write_solved(&full, t, &three, || three[1].clone())?; }
    must(dir, "해결한 것으로 표시하", &["resolve", "--accept", "working", "--", &name]).map(|_| ())
}
/// Solves a file by taking one side whole, also when it is no text.
pub fn take(dir: &Path, path: &str, theirs: bool) -> Result<()> { must(dir, "해결한 것으로 표시하", &["resolve", "--accept", if theirs { "theirs-full" } else { "mine-full" }, "--", &stuck(dir, path)?]).map(|_| ()) }
fn stuck(dir: &Path, path: &str) -> Result<String> {
    let name = arg(dir, path)?;
    if read_status(dir, false)?.mine.iter().any(|c| c.kind == "conflict" && c.path == path) { Ok(name) } else { Err(format!("충돌한 파일이 아닙니다: {path}")) }
}

/// Just enough XML for what svn writes: elements, attributes, text.
#[derive(Default)]
struct Node { name: String, attrs: Vec<(String, String)>, text: String, kids: Vec<Node> }
impl Node {
    fn read(s: &str) -> Node {
        let mut open = vec![Node::default()];
        let mut rest = s;
        while let Some(i) = rest.find('<') {
            if let Some(n) = open.last_mut() { n.text += &plain(&rest[..i]) }
            rest = &rest[i + 1..];
            if rest.starts_with("!--") { rest = rest.split_once("-->").map_or("", |x| x.1); continue }
            // A `>` may stand inside a quoted value.
            let mut quote = None;
            let Some(end) = rest.char_indices().find(|(_, c)| match quote { Some(q) => { if *c == q { quote = None } false } None => { if ['"', '\''].contains(c) { quote = Some(*c) } *c == '>' } }).map(|x| x.0) else { break };
            let tag = &rest[..end];
            rest = &rest[end + 1..];
            if tag.starts_with(['?', '!']) { continue }
            if tag.starts_with('/') { if open.len() > 1 && let Some(n) = open.pop() && let Some(up) = open.last_mut() { up.kids.push(n) } continue }
            let (body, empty) = match tag.strip_suffix('/') { Some(b) => (b, true), None => (tag, false) };
            let mut n = Node { name: body.split_whitespace().next().unwrap_or_default().into(), ..Default::default() };
            let mut more = &body[n.name.len()..];
            while let Some((k, v)) = more.split_once('=') {
                let v = v.trim_start();
                let Some(q) = v.chars().next().filter(|c| ['"', '\''].contains(c)) else { break };
                let Some((value, after)) = v[1..].split_once(q) else { break };
                n.attrs.push((k.trim().into(), plain(value)));
                more = after;
            }
            if empty { if let Some(up) = open.last_mut() { up.kids.push(n) } } else { open.push(n) }
        }
        while open.len() > 1 { if let Some(n) = open.pop() && let Some(up) = open.last_mut() { up.kids.push(n) } }
        open.pop().unwrap_or_default()
    }
    fn at(&self, k: &str) -> &str { self.attrs.iter().find(|a| a.0 == k).map_or("", |a| &a.1) }
    fn child(&self, name: &str) -> Option<&Node> { self.kids.iter().find(|k| k.name == name) }
    fn text(&self, name: &str) -> String { self.child(name).map_or(String::new(), |k| k.text.clone()) }
    fn all(&self, name: &str) -> Vec<&Node> { self.kids.iter().flat_map(|k| if k.name == name { vec![k] } else { k.all(name) }).collect() }
}
fn plain(s: &str) -> String {
    let mut parts = s.split('&');
    let mut out = parts.next().unwrap_or_default().to_string();
    for p in parts {
        let Some((e, rest)) = p.split_once(';') else { out.push('&'); out += p; continue };
        match e {
            "lt" => out.push('<'), "gt" => out.push('>'), "amp" => out.push('&'), "quot" => out.push('"'), "apos" => out.push('\''),
            _ => match e.strip_prefix('#').and_then(|n| n.strip_prefix('x').map_or_else(|| n.parse().ok(), |h| u32::from_str_radix(h, 16).ok())).and_then(char::from_u32) { Some(c) => out.push(c), None => { out.push('&'); out += e; out.push(';') } },
        }
        out += rest;
    }
    out
}

// ---- Commands of the user ----

/// How a command went. A code other than 0 is no error here: many tools say "there are differences" that way.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Ran { /** what was run, with everything filled in */ pub shown: String, pub code: i32, pub out: String }

fn words(line: &str) -> Result<Vec<String>> {
    let (mut all, mut now, mut any, mut quoted) = (vec![], String::new(), false, false);
    for c in line.chars() {
        match c {
            '"' => { quoted = !quoted; any = true }
            c if c.is_whitespace() && !quoted => { if any { all.push(std::mem::take(&mut now)); any = false } }
            c => { now.push(c); any = true }
        }
    }
    if quoted { return Err("명령의 큰따옴표가 닫히지 않았습니다.".into()) }
    if any { all.push(now) }
    if all.is_empty() { Err("명령이 비어 있습니다. 연결 설정에서 적으세요.".into()) } else { Ok(all) }
}
/// Runs a command as the user wrote it. No shell takes part, so a file name or a message can never become a command.
/// `{file}` is one file, `{files}` alone all chosen ones, `{message}` the text of the commit.
pub fn run(dir: &Path, line: &str, file: &str, chosen: &[String], message: &str) -> Result<Ran> {
    let words = words(line)?;
    let name = |p: &str| -> Result<String> { inside(dir, p)?; Ok(if p.starts_with('-') { format!("./{p}") } else { p.into() }) };
    let given = Path::new(&words[0]);
    let exe = if given.is_absolute() { Some(given.to_path_buf()).filter(|p| p.is_file()) }
        else if words[0].contains(['/', '\\', ':']) { return Err("프로그램은 이름만 적거나 전체 경로로 적으세요.".into()) }
        else { find(&words[0]) }.ok_or_else(|| format!("이 PC에서 프로그램을 찾지 못했습니다: {}\n설치했는지, 이름이 맞는지 확인하세요.", words[0]))?;
    let mut args: Vec<String> = vec![];
    for w in &words[1..] {
        if w == "{files}" { for f in chosen { args.push(name(f)?) } continue }
        // Filled in one pass: a message that says "{file}" stays as it is.
        let (mut out, mut rest) = (String::new(), w.as_str());
        while let Some(i) = rest.find('{') {
            out += &rest[..i];
            rest = &rest[i..];
            if let Some(r) = rest.strip_prefix("{file}") { out += &if file.is_empty() { String::new() } else { name(file)? }; rest = r }
            else if let Some(r) = rest.strip_prefix("{message}") { out += message; rest = r }
            else { out.push('{'); rest = &rest[1..] }
        }
        args.push(out + rest);
    }
    let shown = std::iter::once(&words[0]).chain(&args).map(|a| if a.is_empty() || a.contains(char::is_whitespace) { format!("\"{a}\"") } else { a.clone() }).collect::<Vec<_>>().join(" ");
    let o = exec(dir, &exe, &args, LONG)?;
    let (out, err) = (decoded(&o.out), decoded(&o.err));
    let mut all = if err.trim().is_empty() { out } else if out.trim().is_empty() { err } else { format!("{}\n{err}", out.trim_end()) };
    if all.len() > 2 << 20 { let mut n = 2 << 20; while !all.is_char_boundary(n) { n -= 1 } all.truncate(n); all += "\n(뒤가 길어 잘랐습니다)" }
    Ok(Ran { shown, code: o.code, out: all })
}

// ---- Contents before each save ----

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Past { pub path: String, /** milliseconds since 1970, also its name */ pub at: u64, pub size: u64 }
const KEEP: usize = 50;
const DAYS: u64 = 30;

fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }
fn nest(path: &Path) -> Result<PathBuf> { let mut h = DefaultHasher::new(); files::plain(path).to_string_lossy().to_lowercase().hash(&mut h); Ok(java::data()?.join("past").join(format!("{:016x}", h.finish()))) }
fn kept(nest: &Path) -> Vec<(u64, u64)> {
    let mut all: Vec<_> = fs::read_dir(nest).into_iter().flatten().flatten().filter_map(|e| Some((e.file_name().to_str()?.strip_suffix(".old")?.parse().ok()?, e.metadata().ok()?.len()))).collect();
    all.sort_unstable_by(|a, b| b.cmp(a));
    all
}
/// Files that hold keys or passwords by their name; no copies are kept of those.
fn secret(path: &Path) -> bool {
    let n = path.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    n.starts_with(".env") || n.starts_with("id_rsa") || n.starts_with("id_ed25519") || [".pem", ".key", ".pfx", ".p12", ".jks", ".keystore", ".kdbx"].iter().any(|e| n.ends_with(e)) || ["credential", "secret", "password", ".netrc", ".pgpass"].iter().any(|w| n.contains(w))
}
/// Keeps a file as it is on disk now; to be called right before it is written. The newest 50 of the last 30 days stay.
pub fn remember(path: &Path) -> Result<()> {
    let path = files::plain(path);
    if secret(&path) { return Ok(()) }
    let Ok(m) = fs::metadata(&path) else { return Ok(()) };
    if !m.is_file() || m.len() > 2 << 20 { return Ok(()) }
    let (bytes, nest) = (fs::read(&path).map_err(|e| format!("이전 내용을 남기지 못했습니다: {}\n{e}", path.display()))?, nest(&path)?);
    let before = kept(&nest);
    if let Some((at, _)) = before.first() && fs::read(nest.join(format!("{at}.old"))).is_ok_and(|b| b == bytes) { return Ok(()) }
    let fail = |e| format!("이전 내용을 남기지 못했습니다: {}\n{e}", nest.display());
    fs::create_dir_all(&nest).map_err(fail)?;
    fs::write(nest.join("path.txt"), path.to_string_lossy().as_bytes()).map_err(fail)?;
    let at = now().max(before.first().map_or(0, |b| b.0 + 1));
    fs::write(nest.join(format!("{at}.old")), bytes).map_err(fail)?;
    for (i, (old, _)) in before.iter().enumerate() { if i + 1 >= KEEP || at.saturating_sub(*old) > DAYS * 86_400_000 { let _ = fs::remove_file(nest.join(format!("{old}.old"))); } }
    Ok(())
}
/// Everything kept of the files below a folder, newest first.
pub fn past(root: &Path) -> Result<Vec<Past>> {
    let root = PathBuf::from(files::plain(root).to_string_lossy().to_lowercase());
    let mut all: Vec<Past> = fs::read_dir(java::data()?.join("past")).into_iter().flatten().flatten().filter_map(|d| {
        let path = fs::read_to_string(d.path().join("path.txt")).ok()?;
        Path::new(&path.to_lowercase()).starts_with(&root).then(|| kept(&d.path()).into_iter().map(|(at, size)| Past { path: path.clone(), at, size }).collect::<Vec<_>>())
    }).flatten().collect();
    all.sort_by(|a, b| b.at.cmp(&a.at));
    Ok(all)
}
fn old(path: &Path, at: u64) -> Result<Vec<u8>> { fs::read(nest(path)?.join(format!("{at}.old"))).map_err(|_| "남겨 둔 이전 내용을 찾지 못했습니다. 목록을 새로 고치세요.".into()) }
/// What was kept against the file now.
pub fn past_diff(path: &Path, at: u64) -> Result<Sides> { Ok(sides(side(Some(old(path, at)?)), side(fs::read(files::plain(path)).ok()))) }
/// Writes a kept content back. What the file holds now is kept first.
pub fn past_restore(path: &Path, at: u64) -> Result<()> {
    let bytes = old(path, at)?;
    remember(path)?;
    let path = files::plain(path);
    if let Some(d) = path.parent() { let _ = fs::create_dir_all(d); }
    fs::write(&path, bytes).map_err(|e| format!("파일을 쓰지 못했습니다: {}\n{e}", path.display()))
}
