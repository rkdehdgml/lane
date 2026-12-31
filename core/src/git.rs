//! Changes, history and commits of a Git repository, through the installed git.exe. Never talks to a server.
use crate::{Result, files, svn};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::{ErrorKind, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicU32, Ordering},
    thread,
    time::Duration,
};

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// From the top of the repository, with `/`.
    pub path: String,
    /// The name before, for a renamed file; else "".
    pub old: String,
    /// added | modified | deleted | renamed | conflict | untracked | dropped (tracked no longer, but still on disk).
    /// An untracked path that ends with `/` is another repository inside of this one.
    pub kind: String,
}
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Top folder; "" when the folder is in no repository.
    pub top: String,
    /// "" while no branch is checked out.
    pub branch: String,
    /// A merge, rebase or the like that has to be finished first; else "".
    pub busy: String,
    pub changes: Vec<Change>,
}
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Commit { pub id: String, pub short: String, pub author: String, /** ISO 8601 */ pub date: String, pub title: String, /** the local branch it lies nearest to, or "" */ pub branch: String, /** in the history of one file: its name then */ pub path: String }
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sides { pub old: String, pub new: String, /** why there is no text to compare, or "" */ pub note: String }

pub(crate) struct Out { pub ok: bool, pub code: i32, pub out: Vec<u8>, pub err: String }

pub(crate) fn git(dir: &Path, args: &[&str], input: Option<&[u8]>) -> Result<Out> { git_on(dir, None, args, input) }
/// `index`: works on this file in place of the repository's own index.
fn git_on(dir: &Path, index: Option<&Path>, args: &[&str], input: Option<&[u8]>) -> Result<Out> {
    let mut c = Command::new("git");
    if let Some(i) = index { c.env("GIT_INDEX_FILE", i); }
    // What a repository's own settings could start (hooks aside, which belong to a commit) stays off for looking.
    c.args(["--no-optional-locks", "--literal-pathspecs", "-c", "core.quotepath=false", "-c", "core.fsmonitor=false", "-c", "color.ui=false"])
        .args(args).current_dir(files::plain(dir)).env("GIT_TERMINAL_PROMPT", "0").env("GIT_EDITOR", "true").env("LC_ALL", "C")
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    #[cfg(windows)]
    { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); } // CREATE_NO_WINDOW
    let mut p = c.spawn().map_err(|e| match e.kind() {
        ErrorKind::NotFound if dir.is_dir() => "Git을 찾지 못했습니다.\nGit for Windows를 설치한 뒤 Lane을 다시 시작하세요.".to_string(),
        ErrorKind::NotFound | ErrorKind::NotADirectory => format!("폴더를 찾을 수 없습니다: {}", dir.display()),
        _ => format!("Git을 실행하지 못했습니다. ({e})"),
    })?;
    // Written from a thread of its own: git may already answer while it still reads.
    let feed = p.stdin.take().zip(input.map(<[u8]>::to_vec)).map(|(mut to, bytes)| std::thread::spawn(move || { let _ = to.write_all(&bytes); }));
    let o = p.wait_with_output().map_err(|e| format!("Git을 실행하지 못했습니다. ({e})"))?;
    if let Some(f) = feed { let _ = f.join(); }
    Ok(Out { ok: o.status.success(), code: o.status.code().unwrap_or(-1), out: o.stdout, err: String::from_utf8_lossy(&o.stderr).trim().to_string() })
}
fn must(dir: &Path, what: &str, args: &[&str], input: Option<&[u8]>) -> Result<Vec<u8>> { must_on(dir, None, what, args, input) }
fn must_on(dir: &Path, index: Option<&Path>, what: &str, args: &[&str], input: Option<&[u8]>) -> Result<Vec<u8>> {
    let o = git_on(dir, index, args, input)?;
    if o.ok { Ok(o.out) } else { Err(explain(what, &o)) }
}
fn explain(what: &str, o: &Out) -> String {
    let said = if o.err.is_empty() { String::from_utf8_lossy(&o.out).trim().to_string() } else { o.err.clone() };
    let hint = if said.contains("Please tell me who you are") || said.contains("empty ident") || said.contains("auto-detect email") { "커밋에 남길 이름과 이메일이 Git에 없습니다. 명령줄에서 다음 두 줄을 실행하세요.\ngit config --global user.name \"이름\"\ngit config --global user.email \"메일\"" }
        else if said.contains("dubious ownership") { "폴더의 소유자가 지금 사용자와 달라 Git이 막았습니다. 믿는 폴더라면 Git의 safe.directory에 등록하세요." }
        else if said.contains("index.lock") { "다른 Git 작업이 진행 중입니다. 끝난 뒤 다시 시도하세요." }
        else if said.contains("does not have a commit checked out") { "커밋이 하나도 없는 다른 Git 저장소가 들어 있어 넣을 수 없습니다. 그 저장소에서 먼저 커밋하거나 .gitignore에 적으세요." }
        else { "" };
    if hint.is_empty() { format!("{what}지 못했습니다.\n{said}") } else { format!("{what}지 못했습니다.\n{hint}") }
}
fn text(b: &[u8]) -> String { String::from_utf8_lossy(b).trim_end_matches(['\r', '\n']).to_string() }

/// Where a repository lies. `part`: the folder asked about, below the top; "" for the top itself.
struct Place { top: PathBuf, part: String, own: PathBuf }
fn place(dir: &Path) -> Result<Option<Place>> {
    let o = git(dir, &["rev-parse", "--show-toplevel", "--show-prefix", "--absolute-git-dir"], None)?;
    if o.ok {
        let said = text(&o.out);
        let mut l = said.lines().map(|l| l.trim_end_matches('\r'));
        let (top, part, own) = (l.next().unwrap_or_default(), l.next().unwrap_or_default(), l.next().unwrap_or_default());
        return Ok(Some(Place { top: files::plain(Path::new(top)), part: part.into(), own: files::plain(Path::new(own)) }))
    }
    if o.err.contains("not a git repository") || o.err.contains("must be run in a work tree") { Ok(None) } else { Err(explain("저장소를 확인하", &o)) }
}
/// Top of the repository that holds `dir`.
pub(crate) fn top(dir: &Path) -> Result<Option<PathBuf>> { Ok(place(dir)?.map(|p| p.top)) }
fn need_place(dir: &Path) -> Result<Place> { place(dir)?.ok_or_else(|| "Git 저장소가 아닌 폴더입니다.".into()) }
fn need_top(dir: &Path) -> Result<PathBuf> { need_place(dir).map(|p| p.top) }

/// Changes below `dir`, which may be a part of a larger repository. Conflicts are given wherever they are: one outside of `dir` holds up the merge just the same.
pub fn status(dir: &Path) -> Result<Status> {
    let Some(at) = place(dir)? else { return Ok(Status::default()) };
    let out = must(dir, "변경 내용을 읽", &["status", "--porcelain=v2", "-z", "--branch", "--untracked-files=all", "--find-renames", "--", "."], None)?;
    let mut s = Status { top: at.top.to_string_lossy().into_owned(), busy: busy_in(&at.own), ..Default::default() };
    let all = String::from_utf8_lossy(&out);
    let mut parts = all.split('\0');
    // Names the index holds no longer. Such a file may lie on disk still, and then Git tells it a second time as a new one.
    let mut left: HashSet<String> = HashSet::new();
    while let Some(line) = parts.next() {
        let mut add = |kind: &str, path: &str, old: &str| s.changes.push(Change { path: path.into(), old: old.into(), kind: kind.into() });
        if let Some(b) = line.strip_prefix("# branch.head ") { if b != "(detached)" { s.branch = b.into() } }
        else if let Some(p) = line.strip_prefix("? ") { add("untracked", p, "") }
        else if line.starts_with("u ") { if let Some(p) = line.splitn(11, ' ').nth(10) { add("conflict", p, "") } }
        else if line.starts_with("1 ") {
            let xy = line.as_bytes().get(2..4).unwrap_or(b"..");
            let kind = if xy.contains(&b'D') { "deleted" } else if xy[0] == b'A' || xy[1] == b'A' { "added" } else { "modified" };
            if let Some(p) = line.splitn(9, ' ').nth(8) { if xy[0] == b'D' { left.insert(p.into()); } add(kind, p, "") }
        } else if line.starts_with("2 ") {
            let old = parts.next().unwrap_or_default();
            if line.as_bytes().get(2) == Some(&b'R') { left.insert(old.into()); }
            if let Some(p) = line.splitn(10, ' ').nth(9) { add("renamed", p, old) }
        }
    }
    s.changes.retain(|c| c.kind != "untracked" || !left.contains(&c.path));
    let others: HashSet<String> = s.changes.iter().filter(|c| c.kind != "deleted").map(|c| c.path.to_lowercase()).collect();
    for c in &mut s.changes { if c.kind == "deleted" && left.contains(&c.path) && !others.contains(&c.path.to_lowercase()) && fs::symlink_metadata(at.top.join(&c.path)).is_ok_and(|m| !m.is_dir()) { c.kind = "dropped".into() } }
    if !at.part.is_empty() {
        let out = must(&at.top, "충돌한 파일을 읽", &["ls-files", "--unmerged", "-z"], None)?;
        for l in String::from_utf8_lossy(&out).split('\0') {
            if let Some((_, p)) = l.split_once('\t') && !s.changes.iter().any(|c| c.path == p) { s.changes.push(Change { path: p.into(), old: String::new(), kind: "conflict".into() }) }
        }
    }
    s.changes.sort_by_cached_key(|c| (c.kind != "conflict", c.path.to_lowercase()));
    Ok(s)
}
fn busy(dir: &Path) -> Result<String> { Ok(busy_in(&need_place(dir)?.own)) }
fn busy_in(own: &Path) -> String {
    [("MERGE_HEAD", "병합"), ("rebase-merge", "리베이스"), ("rebase-apply", "리베이스"), ("CHERRY_PICK_HEAD", "체리픽"), ("REVERT_HEAD", "커밋 되돌리기")]
        .iter().find(|(f, _)| own.join(f).exists()).map_or(String::new(), |(_, n)| n.to_string())
}

/// One side of a comparison: None when the file is not there.
pub(crate) enum Side { Gone, Text(String), Other(&'static str) }
pub(crate) fn side(bytes: Option<Vec<u8>>) -> Side {
    let Some(b) = bytes else { return Side::Gone };
    if b.len() > 5 * 1024 * 1024 { return Side::Other("5MB가 넘는 파일은 비교하지 않습니다.") }
    match files::decode(&b) { Some(d) => Side::Text(d.text.replace("\r\n", "\n").replace('\r', "\n")), None => Side::Other("텍스트가 아닌 파일이라 비교할 수 없습니다.") }
}
pub(crate) fn sides(old: Side, new: Side) -> Sides {
    match (old, new) {
        (Side::Other(n), _) | (_, Side::Other(n)) => Sides { note: n.into(), ..Default::default() },
        (Side::Gone, Side::Gone) => Sides { note: "파일을 찾지 못했습니다. 목록을 새로 고치세요.".into(), ..Default::default() },
        (o, n) => {
            let t = |s| if let Side::Text(t) = s { t } else { String::new() };
            let (old, new) = (t(o), t(n));
            let note = if old == new { "글자는 같습니다. 줄바꿈이나 인코딩, 파일 권한만 바뀌었습니다." } else { "" };
            Sides { old, new, note: note.into() }
        }
    }
}
/// A file as it is in a commit.
fn blob(top: &Path, rev: &str, path: &str) -> Result<Option<Vec<u8>>> {
    let o = git(top, &["cat-file", "blob", &format!("{rev}:{path}")], None)?;
    Ok(o.ok.then_some(o.out))
}
/// A path given by the page must stay inside the repository.
pub(crate) fn inside(top: &Path, path: &str) -> Result<PathBuf> {
    let p = Path::new(path);
    if path.is_empty() || !p.components().all(|c| matches!(c, std::path::Component::Normal(_))) { return Err(format!("저장소 밖의 경로입니다: {path}")) }
    Ok(files::plain(&top.join(p)))
}

/// The last commit against the file on disk.
pub fn diff(dir: &Path, path: &str, old: &str) -> Result<Sides> {
    let top = need_top(dir)?;
    let full = inside(&top, path)?;
    if full.is_dir() { return Ok(Sides { note: if full.join(".git").exists() { "안에 있는 다른 Git 저장소입니다. 커밋에 넣어도 안의 파일은 들어가지 않고, 그 저장소의 커밋 번호만 남습니다." } else { "폴더입니다. 안의 파일을 고르세요." }.into(), ..Default::default() }) }
    let disk = match fs::read(full) {
        Ok(b) => Some(b),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(e) => return Err(format!("파일을 읽지 못했습니다: {path}\n{e}")),
    };
    Ok(sides(side(blob(&top, "HEAD", if old.is_empty() { path } else { old })?), side(disk)))
}

/// Commits that touch `dir`, or one file or folder by its path from the top of the repository, newest first.
pub fn log(dir: &Path, path: &str, skip: usize, max: usize) -> Result<Vec<Commit>> {
    let top = need_top(dir)?;
    if !git(dir, &["rev-parse", "--verify", "--quiet", "HEAD"], None)?.ok { return Ok(vec![]) }
    let skip_n = skip;
    let (skip, max) = (format!("--skip={skip}"), format!("--max-count={max}"));
    let mut args = vec!["--literal-pathspecs", "log", "-z", &skip, &max, "--no-show-signature", "--format=%x1e%H%x1f%h%x1f%an%x1f%aI%x1f%s%x1f"];
    // Naming a folder leaves out every branch and merge that changed nothing in the end; the whole repository shows them all.
    // `--follow` takes names from the top only.
    let at = if path.is_empty() { dir } else { &*top };
    if !path.is_empty() { if !inside(&top, path)?.is_dir() { args.extend(["--follow", "--name-only"]) } args.extend(["--", path]) }
    else if !must(dir, "저장소를 확인하", &["rev-parse", "--show-prefix"], None)?.trim_ascii().is_empty() { args.extend(["--", "."]) }
    let out = must(at, "이력을 읽", &args, None)?;
    let mut all: Vec<Commit> = String::from_utf8_lossy(&out).split('\x1e').filter_map(|l| {
        let mut p = l.splitn(6, '\x1f').map(String::from);
        Some(Commit { id: p.next().filter(|s| !s.is_empty())?, short: p.next()?, author: p.next()?, date: p.next()?, title: p.next()?, branch: String::new(), path: p.next()?.trim_matches(['\0', '\n']).split('\0').next().unwrap_or_default().into() })
    }).collect();
    // Git keeps no branch with a commit. The nearest one is a help only, so its absence is no error.
    let near: Vec<&str> = ["name-rev", "--name-only", "--refs=refs/heads/*"].into_iter().chain(all.iter().map(|c| c.id.as_str())).collect();
    if !all.is_empty() && let Ok(o) = git(dir, &near, None) && o.ok {
        let names: Vec<String> = String::from_utf8_lossy(&o.out).lines().map(|l| l.split(['~', '^']).next().unwrap_or_default().trim_start_matches("heads/").to_string()).collect();
        // What the branch itself went through is its own, also where another one was made later.
        let main = git(dir, &["branch", "--show-current"], None).map(|o| text(&o.out)).unwrap_or_default();
        let own: std::collections::HashSet<String> = if main.is_empty() { Default::default() } else { git(dir, &["rev-list", "--first-parent", &format!("--max-count={}", all.len() + skip_n), "HEAD"], None).map(|o| String::from_utf8_lossy(&o.out).lines().map(String::from).collect()).unwrap_or_default() };
        if names.len() == all.len() { for (c, n) in all.iter_mut().zip(names) { if own.contains(&c.id) { c.branch = main.clone() } else if n != "undefined" { c.branch = n } } }
    }
    Ok(all)
}
fn commit_id(id: &str) -> Result<()> { if id.len() >= 7 && id.bytes().all(|b| b.is_ascii_hexdigit()) { Ok(()) } else { Err("올바른 커밋 번호가 아닙니다.".into()) } }

/// What a commit changed, against its first parent.
pub fn commit_files(dir: &Path, id: &str) -> Result<Vec<Change>> {
    commit_id(id)?;
    let out = must(&need_top(dir)?, "커밋을 읽", &["diff-tree", "-r", "-z", "--root", "--no-commit-id", "--name-status", "--find-renames", "-m", "--first-parent", id], None)?;
    let all = String::from_utf8_lossy(&out);
    let (mut parts, mut found) = (all.split('\0'), vec![]);
    while let Some(k) = parts.next().filter(|k| !k.is_empty()) {
        let first = parts.next().unwrap_or_default().to_string();
        let (kind, path, old) = match k.as_bytes()[0] {
            b'R' => ("renamed", parts.next().unwrap_or_default().to_string(), first),
            b'C' => ("added", parts.next().unwrap_or_default().to_string(), String::new()),
            b'A' => ("added", first, String::new()), b'D' => ("deleted", first, String::new()), _ => ("modified", first, String::new()),
        };
        found.push(Change { path, old, kind: kind.into() });
    }
    Ok(found)
}
pub fn commit_diff(dir: &Path, id: &str, path: &str, old: &str) -> Result<Sides> {
    commit_id(id)?;
    let top = need_top(dir)?;
    Ok(sides(side(blob(&top, &format!("{id}^"), if old.is_empty() { path } else { old })?), side(blob(&top, id, path)?)))
}

/// A branch that can be switched to; `remote` ones get a local branch of their own then.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Branch { pub name: String, pub remote: bool, pub current: bool }
pub fn branches(dir: &Path) -> Result<Vec<Branch>> {
    let out = must(&need_top(dir)?, "브랜치를 읽", &["for-each-ref", "--format=%(refname)%1f%(HEAD)%1f%(symref)", "refs/heads", "refs/remotes"], None)?;
    let all: Vec<Branch> = String::from_utf8_lossy(&out).lines().filter_map(|l| {
        let mut p = l.split('\x1f');
        let (name, head, link) = (p.next()?, p.next()?, p.next()?);
        if !link.is_empty() { return None } // origin/HEAD
        match name.strip_prefix("refs/heads/") { Some(n) => Some(Branch { name: n.into(), remote: false, current: head == "*" }), None => Some(Branch { name: name.strip_prefix("refs/remotes/")?.into(), remote: true, current: false }) }
    }).collect();
    // A remote branch that already has its local one says nothing new.
    Ok(all.iter().filter(|b| !b.remote || !all.iter().any(|l| !l.remote && b.name.split_once('/').is_some_and(|(_, n)| n == l.name))).cloned().collect())
}
fn known(top: &Path, name: &str) -> Result<Branch> { branches(top)?.into_iter().find(|b| b.name == name).ok_or_else(|| format!("없는 브랜치입니다: {name}")) }
fn idle(top: &Path) -> Result<()> { let b = busy(top)?; if b.is_empty() { Ok(()) } else { Err(format!("{b} 작업이 진행 중입니다. 먼저 마치거나 취소하세요.")) } }

/// Git itself refuses when files with changes would be overwritten.
pub fn switch(dir: &Path, name: &str) -> Result<()> {
    let top = need_top(dir)?;
    idle(&top)?;
    let b = known(&top, name)?;
    let full = format!("refs/remotes/{name}");
    if b.remote { let own = name.split_once('/').map_or(name, |x| x.1); must(&top, "브랜치를 바꾸", &["switch", "--quiet", "--track", "-c", own, &full], None)?; }
    else { must(&top, "브랜치를 바꾸", &["switch", "--quiet", "--no-guess", name], None)?; }
    Ok(())
}
/// The name of the new branch must be one Git takes.
pub fn create_branch(dir: &Path, name: &str) -> Result<()> {
    let top = need_top(dir)?;
    idle(&top)?;
    // `--branch` also turns signs like @{-1} into the branch they mean.
    let o = git(&top, &["check-ref-format", "--branch", name], None)?;
    if name.starts_with('-') || name == "@" || name.eq_ignore_ascii_case("HEAD") || !o.ok || text(&o.out) != name { return Err(format!("브랜치 이름으로 쓸 수 없습니다: {name}")) }
    must(&top, "브랜치를 만들", &["switch", "--quiet", "-c", name], None).map(|_| ())
}
/// Merges a branch into the present one. True: conflicts are waiting to be solved.
pub fn merge(dir: &Path, name: &str) -> Result<bool> {
    let top = need_top(dir)?;
    idle(&top)?;
    let b = known(&top, name)?;
    let full = format!("refs/{}/{name}", if b.remote { "remotes" } else { "heads" });
    let o = git(&top, &["merge", "--no-edit", "-m", &format!("Merge branch '{name}'"), &full], None)?;
    stopped(&top, "병합하", &o)
}
/// Fetches and merges what the branch follows. Talks to the server the repository names, with the login Git already has.
pub fn pull(dir: &Path) -> Result<bool> {
    let top = need_top(dir)?;
    idle(&top)?;
    if !git(&top, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], None)?.ok { return Err("이 브랜치가 따라가는 원격 브랜치가 없어 받을 수 없습니다.\n먼저 Commit and Push로 올리세요.".into()) }
    let o = git(&top, &["pull", "--no-rebase", "--no-edit", "--quiet"], None)?;
    stopped(&top, "받", &o)
}
fn stopped(top: &Path, what: &str, o: &Out) -> Result<bool> {
    if o.ok { return Ok(false) }
    if !busy(top)?.is_empty() && status(top)?.changes.iter().any(|c| c.kind == "conflict") { return Ok(true) }
    Err(explain(what, o))
}
/// Sends the present branch to its remote; a new one is made there under the same name.
pub fn push(dir: &Path) -> Result<()> {
    let top = need_top(dir)?;
    let branch = text(&must(&top, "브랜치를 읽", &["branch", "--show-current"], None)?);
    if branch.is_empty() { return Err("브랜치가 없는 상태에서는 올릴 수 없습니다.".into()) }
    if git(&top, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], None)?.ok { return must(&top, "올리", &["push", "--quiet"], None).map(|_| ()) }
    let remotes = text(&must(&top, "원격 저장소를 읽", &["remote"], None)?);
    let to = remotes.lines().find(|r| *r == "origin").or(remotes.lines().next()).ok_or("원격 저장소가 없어 올릴 수 없습니다. 커밋은 이 PC에 저장돼 있습니다.")?;
    must(&top, "올리", &["push", "--quiet", "--set-upstream", to, &branch], None).map(|_| ())
}
/// Makes a repository of a folder.
pub fn init(dir: &Path) -> Result<()> { if top(dir)?.is_some() { return Err("이미 Git 저장소 안에 있는 폴더입니다.".into()) } must(dir, "저장소를 만들", &["init", "--quiet"], None).map(|_| ()) }

/// A piece of a file that is put together: lines both sides agree on, or what each of them has there (`clash`).
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Part { pub clash: bool, pub same: String, pub ours: String, pub theirs: String }
/// A file in conflict: how it was before, on this side, on the other, and as it lies on disk with Git's marks.
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub base: String, pub ours: String, pub theirs: String, pub disk: String, pub our_name: String, pub their_name: String, /** why the texts cannot be shown, or "" */ pub note: String,
    /// Put together anew from the texts of both sides, never from the marks on disk. Empty when that cannot be done.
    pub parts: Vec<Part>,
    /// The file on disk: "" as the merge left it | "typed" changed since then | "gone" | "broken" cannot be read
    pub state: String,
}

/// Lines end with \n alone, as Git's own marks may or may not follow the file.
fn lf(b: &[u8]) -> Vec<u8> { let mut o = Vec::with_capacity(b.len()); for (i, c) in b.iter().enumerate() { if *c != b'\r' || b.get(i + 1) != Some(&b'\n') { o.push(*c) } } o }
type Raw = (bool, Vec<u8>, Vec<u8>, Vec<u8>);
/// Lets Git put three texts (before, ours, theirs) together, with marks longer than anything alike in the texts, so that they cannot be mistaken.
fn put_together(dir: &Path, three: &[Vec<u8>; 3], alike: bool) -> Result<Option<Vec<Raw>>> {
    let run = |l: &[u8]| l.first().filter(|c| b"<=>|".contains(c)).map_or(0, |c| l.iter().take_while(|x| x == &c).count());
    let size = three.iter().flat_map(|t| t.split(|c| *c == b'\n')).map(run).max().unwrap_or(0).max(6) + 1;
    let mut at = Scratch(vec![]);
    for t in three { let (p, mut f) = tempfile()?; at.0.push(p); f.write_all(t).map_err(|e| format!("임시 파일을 쓰지 못했습니다. ({e})"))?; }
    let (name, size_arg) = (|i: usize| at.0[i].to_string_lossy().into_owned(), format!("--marker-size={size}"));
    let (base, ours, theirs) = (name(0), name(1), name(2));
    let mut args = vec!["merge-file", "-p", &size_arg, "-L", "o", "-L", "b", "-L", "t"];
    // How `git merge` compares by itself; an older Git does not know the word here.
    if alike { args.push("--diff-algorithm=histogram") }
    args.extend([ours.as_str(), &base, &theirs]);
    let o = git(dir, &args, None)?;
    if !(0..=127).contains(&o.code) { return Ok(None) }
    let mark = |l: &[u8], c: u8| l.len() > size && l[..size].iter().all(|x| *x == c) && [b' ', b'\n'].contains(&l[size]);
    let (mut all, mut now, mut at): (Vec<Raw>, Raw, u8) = (vec![], Raw::default(), 0);
    let out = lf(&o.out);
    for l in out.split_inclusive(|c| *c == b'\n') {
        match at {
            0 if mark(l, b'<') => { all.push(std::mem::take(&mut now)); now.0 = true; at = b'<' }
            0 => now.1.extend(l),
            b'<' if mark(l, b'|') => at = b'|',
            b'<' | b'|' if mark(l, b'=') => at = b'=',
            b'=' if mark(l, b'>') => { all.push(std::mem::take(&mut now)); at = 0 }
            b'<' => now.2.extend(l), b'=' => now.3.extend(l), _ => {}
        }
    }
    if at != 0 { return Ok(None) }
    // Git ends the last line of a conflict even where the file does not.
    if now.1.is_empty() && let Some(p) = all.last_mut().filter(|p| p.0) { for (t, full) in [(&mut p.2, &three[1]), (&mut p.3, &three[2])] { if !full.ends_with(b"\n") && t.ends_with(b"\n") { t.pop(); } } }
    all.push(now);
    all.retain(|p| p.0 || !p.1.is_empty());
    Ok(Some(all))
}
/// Whether the file still is what the merge wrote, marks and all.
fn untouched(disk: &[u8], parts: &[Raw]) -> bool {
    let lines = |b: &[u8]| -> Vec<Vec<u8>> { b.split_inclusive(|c| *c == b'\n').map(|l| l.strip_suffix(b"\n").unwrap_or(l).to_vec()).collect() };
    let disk = lines(disk);
    let mark = |l: Option<&Vec<u8>>, c: u8| l.is_some_and(|l| { let n = l.iter().take_while(|x| **x == c).count(); n > 0 && l.get(n).is_none_or(|x| *x == b' ') });
    let mut i = 0;
    for p in parts {
        let mut eat = |t: &[u8]| { let t = lines(t); let ok = disk[i.min(disk.len())..].starts_with(&t); i += t.len(); ok };
        if !p.0 { if !eat(&p.1) { return false } continue }
        let theirs = lines(&p.3);
        if !mark(disk.get(i), b'<') { return false }
        i += 1;
        let ours = lines(&p.2);
        if !disk[i..].starts_with(&ours) { return false }
        i += ours.len();
        let ends = |j: usize| mark(disk.get(j), b'=') && disk[j + 1..].starts_with(&theirs) && mark(disk.get(j + 1 + theirs.len()), b'>');
        // What was there before stands in between when Git is set to show it.
        let Some(j) = (if mark(disk.get(i), b'|') { (i + 1..disk.len()).find(|j| ends(*j)) } else { Some(i).filter(|j| ends(*j)) }) else { return false };
        i = j + 2 + theirs.len();
    }
    i == disk.len()
}
/// A text with the encoding it is in; None when some of it cannot be read, or not be written back the same.
fn readable(b: &[u8]) -> Option<(String, &'static str, bool)> {
    let d = files::decode(b).filter(|d| !d.lossy)?;
    (d.encoding == "UTF-8" || encoded(&d.text, d.encoding, d.bom).is_some_and(|x| x == b)).then(|| (d.text.replace("\r\n", "\n").replace('\r', "\n"), d.encoding, d.bom))
}
/// None when a letter does not exist in the encoding.
fn encoded(t: &str, encoding: &str, bom: bool) -> Option<Vec<u8>> {
    match encoding {
        "UTF-8" => Some([if bom { &b"\xEF\xBB\xBF"[..] } else { b"" }, t.as_bytes()].concat()),
        "EUC-KR" => { let (b, _, bad) = encoding_rs::EUC_KR.encode(t); (!bad).then(|| b.into_owned()) }
        "UTF-16LE" => Some(std::iter::once(0xFEFF).chain(t.encode_utf16()).flat_map(u16::to_le_bytes).collect()),
        "UTF-16BE" => Some(std::iter::once(0xFEFF).chain(t.encode_utf16()).flat_map(u16::to_be_bytes).collect()),
        _ => None,
    }
}
/// The three contents a conflict is about: before, ours, theirs.
pub(crate) type Three = [Option<Vec<u8>>; 3];
/// Fills in the texts of the sides, each read in its own encoding, what comes out of putting them together, and how the file on disk stands to that.
pub(crate) fn weigh(dir: &Path, full: &Path, three: &Three, c: &mut Conflict) -> Result<()> {
    let disk = match fs::read(full) {
        Ok(b) => Some(b),
        Err(e) if e.kind() == ErrorKind::NotFound => None,
        Err(_) if full.is_dir() => Some(b"\0".to_vec()),
        Err(e) => return Err(format!("파일을 읽지 못했습니다: {}\n{e}", full.display())),
    };
    let read = disk.as_deref().map(|b| (readable(b), side(Some(b.to_vec()))));
    if let Some((_, Side::Text(t))) = &read { c.disk = t.clone() }
    c.state = match &read { None => "gone", Some((None, _)) => "broken", _ => "typed" }.into();
    let mut texts = [const { String::new() }; 3];
    for (i, b) in three.iter().enumerate() {
        let Some(b) = b else { continue };
        match side(Some(b.clone())) {
            Side::Other(w) => c.note = w.into(),
            Side::Text(t) => { if readable(b).is_none() { c.note = "읽을 수 없는 글자가 있어 줄 단위로 합칠 수 없습니다. 어느 한쪽을 그대로 고르거나, 인코딩을 고친 뒤 다시 합치세요.".into() } texts[i] = t }
            Side::Gone => {}
        }
    }
    [c.base, c.ours, c.theirs] = texts.clone();
    if !c.note.is_empty() || three[1].is_none() || three[2].is_none() { return Ok(()) }
    let (raw, texts) = (three.each_ref().map(|b| lf(b.as_deref().unwrap_or_default())), texts.map(String::into_bytes));
    for alike in [true, false] {
        let was = put_together(dir, &raw, alike)?;
        let now = if raw == texts { was.clone() } else { put_together(dir, &texts, alike)? };
        let Some(now) = now else { continue };
        let same = disk.as_deref().is_some_and(|d| was.is_some_and(|w| untouched(&lf(d), &w)));
        if same || c.parts.is_empty() {
            let t = |b: Vec<u8>| String::from_utf8_lossy(&b).into_owned();
            c.parts = now.into_iter().map(|(clash, same, ours, theirs)| Part { clash, same: t(same), ours: t(ours), theirs: t(theirs) }).collect();
        }
        if same { c.state = String::new() }
        if same || disk.is_none() { break }
    }
    Ok(())
}
/// All three at once from the index: a merge that ends meanwhile must not look like a side that removed the file.
fn stages(top: &Path, path: &str) -> Result<Three> {
    let list = must(top, "충돌한 파일을 읽", &["ls-files", "--unmerged", "-z", "--", path], None)?;
    let mut ids: Vec<(usize, String)> = vec![];
    for l in String::from_utf8_lossy(&list).split('\0') {
        let Some((a, p)) = l.split_once('\t') else { continue };
        let a: Vec<&str> = a.split(' ').collect();
        if p == path && a.len() == 3 && let Ok(n @ 1..=3) = a[2].parse::<usize>() { ids.push((n - 1, a[1].into())) }
    }
    let mut three: Three = [None, None, None];
    if ids.is_empty() { return Ok(three) }
    let ask: String = ids.iter().map(|(_, id)| format!("{id}\n")).collect();
    let out = must(top, "충돌한 내용을 읽", &["cat-file", "--batch"], Some(ask.as_bytes()))?;
    let mut rest = &out[..];
    for (n, id) in ids {
        let bad = || format!("충돌한 내용을 읽지 못했습니다: {path}");
        let end = rest.iter().position(|c| *c == b'\n').ok_or_else(bad)?;
        let head = String::from_utf8_lossy(&rest[..end]).into_owned();
        let size: usize = head.strip_prefix(&id).and_then(|h| h.rsplit(' ').next()?.parse().ok()).filter(|n| rest.len() > end + n).ok_or_else(bad)?;
        three[n] = Some(rest[end + 1..end + 1 + size].to_vec());
        rest = rest.get(end + size + 2..).unwrap_or_default();
    }
    Ok(three)
}
/// The name of what is merged into the present branch, as a person knows it.
fn other_side(at: &Place) -> Result<String> {
    if !at.own.join("MERGE_HEAD").exists() { return Ok("상대 브랜치".into()) }
    let o = git(&at.top, &["for-each-ref", "--points-at=MERGE_HEAD", "--format=%(refname:short)%1f%(symref)", "refs/heads", "refs/remotes"], None)?;
    // origin/HEAD only points at another one.
    let names: Vec<String> = String::from_utf8_lossy(&o.out).lines().filter_map(|l| { let (n, link) = l.split_once('\x1f')?; link.is_empty().then(|| n.to_string()) }).collect();
    let said = fs::read_to_string(at.own.join("MERGE_MSG")).unwrap_or_default();
    let first = said.lines().next().unwrap_or_default();
    if !first.contains("' of ") && let Some(n) = first.split('\'').nth(1) && names.iter().any(|x| x == n) { return Ok(n.into()) }
    let up = git(&at.top, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], None)?;
    if up.ok && names.contains(&text(&up.out)) { return Ok(text(&up.out)) }
    if let Some(n) = names.into_iter().next() { return Ok(n) }
    let o = git(&at.top, &["name-rev", "--name-only", "--exclude=refs/tags/*", "--exclude=refs/remotes/*/HEAD", "MERGE_HEAD"], None)?;
    Ok(if o.ok && text(&o.out) != "undefined" { text(&o.out).trim_start_matches("remotes/").into() } else { "상대 브랜치".into() })
}
pub fn conflict(dir: &Path, path: &str) -> Result<Conflict> {
    let at = need_place(dir)?;
    let full = inside(&at.top, path)?;
    let three = stages(&at.top, path)?;
    if three.iter().all(Option::is_none) { return Err(format!("충돌한 파일이 아닙니다: {path}")) }
    let mut c = Conflict { our_name: text(&must(&at.top, "브랜치를 읽", &["branch", "--show-current"], None)?), their_name: other_side(&at)?, ..Default::default() };
    if c.our_name.is_empty() { c.our_name = "지금 커밋".into() }
    let gone: Vec<&str> = [(1, "내 브랜치"), (2, "상대 브랜치")].iter().filter(|(i, _)| three[*i].is_none()).map(|x| x.1).collect();
    weigh(&at.top, &full, &three, &mut c)?;
    if !gone.is_empty() { c.note = format!("{}에서 지운 파일입니다.", gone.join(", ")) }
    Ok(c)
}

const MARKS: [&str; 2] = ["<<<<<<< ", ">>>>>>> "];
/// Writes a solved text. The encoding is that of the file, or, where the sides differ, of the one the text comes from or that changed it. `as_disk`: how the file would lie on disk, asked for when it does not.
pub(crate) fn write_solved(full: &Path, t: &str, three: &Three, as_disk: impl FnOnce() -> Option<Vec<u8>>) -> Result<()> {
    let sides = three.each_ref().map(|b| b.as_deref().and_then(readable));
    // A line that is part of the text of one side is no mark that was left.
    let known: HashSet<&str> = sides.iter().skip(1).flatten().flat_map(|s| s.0.lines()).collect();
    if t.lines().any(|l| MARKS.iter().any(|m| l.starts_with(m)) && !known.contains(l)) { return Err("충돌 표시가 남아 있습니다. 모두 정리한 뒤 마치세요.".into()) }
    // English letters only say nothing about the encoding.
    let kind = |i: usize| sides[i].as_ref().filter(|s| !s.0.is_ascii() || s.2 || s.1.starts_with("UTF-16")).map(|s| (s.1, s.2));
    let (base, ours, theirs) = (kind(0), kind(1), kind(2));
    let mut all = [ours, theirs, base].into_iter().flatten();
    let first = all.next();
    let differ = all.any(|k| Some(k) != first);
    let old = match fs::read(full) { Ok(b) => Some(b), Err(e) if e.kind() == ErrorKind::NotFound => None, Err(e) => return Err(format!("파일을 읽지 못했습니다: {}\n{e}", full.display())) };
    if let Some(b) = &old {
        let ro = fs::metadata(full).is_ok_and(|m| m.permissions().readonly());
        if ro || !differ && (readable(b).is_some() || first.is_none()) { let now = files::read(full)?; return files::save(&files::Text { text: t.into(), ..now }).map(|_| ()) }
        // Marks in two encodings, and maybe something written by hand: what lay there stays in the Local History.
        svn::remember(full)?;
    }
    let is = |i: usize| sides[i].as_ref().is_some_and(|s| s.0 == t);
    let own = |k: Option<(&'static str, bool)>| k.or(first);
    let shape = old.or_else(as_disk);
    let seen = shape.as_deref().and_then(readable);
    let pick = if !differ { seen.as_ref().map(|s| (s.1, s.2)).filter(|_| kind(1).is_none() && kind(2).is_none()).or(first) }
        else if is(1) { own(ours) } else if is(2) { own(theirs) }
        else if theirs.is_none() || base == theirs { ours.or(base) } else if ours.is_none() || base == ours { theirs } else { ours };
    let crlf = shape.as_deref().is_some_and(|b| files::decode(b).is_some_and(|d| { let n = d.text.matches("\r\n").count(); n > 0 && n * 2 >= d.text.matches('\n').count() }));
    let lines = if crlf { t.replace('\n', "\r\n") } else { t.into() };
    let bytes = pick.into_iter().chain([ours, theirs].into_iter().flatten()).chain([("UTF-8", false)]).find_map(|(e, bom)| encoded(&lines, e, bom)).ok_or("결과의 글자를 파일의 인코딩으로 쓸 수 없습니다.")?;
    if let Some(d) = full.parent() { let _ = fs::create_dir_all(d); }
    fs::write(full, bytes).map_err(|e| format!("파일을 쓰지 못했습니다: {}\n{e}", full.display()))
}
/// Writes the solved text in the encoding and line ends the file has, and tells Git. None takes the file away.
pub fn resolve(dir: &Path, path: &str, solved: Option<&str>) -> Result<()> {
    let top = need_top(dir)?;
    let full = inside(&top, path)?;
    let three = stages(&top, path)?;
    if three.iter().all(Option::is_none) { return Err(format!("충돌한 파일이 아닙니다: {path}")) }
    match solved {
        Some(t) => {
            write_solved(&full, t, &three, || [2, 3].iter().find_map(|n| git(&top, &["cat-file", "--filters", &format!(":{n}:{path}")], None).ok().filter(|o| o.ok).map(|o| o.out)))?;
            must(&top, "해결한 것으로 표시하", &["add", "--", path], None)?;
        }
        None => { must(&top, "해결한 것으로 표시하", &["rm", "--quiet", "--force", "--", path], None)?; }
    }
    Ok(())
}
pub fn merge_finish(dir: &Path) -> Result<()> {
    let top = need_top(dir)?;
    if status(&top)?.changes.iter().any(|c| c.kind == "conflict") { return Err("아직 해결하지 않은 충돌이 있습니다.".into()) }
    if busy(&top)? != "병합" { return Err("진행 중인 병합이 없습니다.".into()) }
    must(&top, "병합을 마치", &["commit", "--quiet", "--no-edit"], None).map(|_| ())
}
/// Back to the state before the merge.
pub fn merge_abort(dir: &Path) -> Result<()> {
    let top = need_top(dir)?;
    if busy(&top)? != "병합" { return Err("진행 중인 병합이 없습니다.".into()) }
    must(&top, "병합을 취소하", &["merge", "--abort"], None).map(|_| ())
}

/// Files a merge has put together by itself or that are solved already: what its commit will hold.
pub fn merged(dir: &Path) -> Result<Vec<String>> {
    let out = must(&need_top(dir)?, "병합한 파일을 읽", &["diff", "--cached", "--name-only", "--diff-filter=u", "-z", "HEAD"], None)?;
    Ok(String::from_utf8_lossy(&out).split('\0').filter(|p| !p.is_empty()).map(String::from).collect())
}
/// Solves a file by taking one side whole, also when it is no text or that side took it away.
pub fn take(dir: &Path, path: &str, theirs: bool) -> Result<()> {
    let top = need_top(dir)?;
    inside(&top, path)?;
    if !status(&top)?.changes.iter().any(|c| c.kind == "conflict" && c.path == path) { return Err(format!("충돌한 파일이 아닙니다: {path}")) }
    let there = git(&top, &["cat-file", "-e", &format!(":{}:{path}", if theirs { 3 } else { 2 })], None)?.ok;
    if !there { return must(&top, "해결한 것으로 표시하", &["rm", "--quiet", "--force", "--", path], None).map(|_| ()) }
    must(&top, "파일을 가져오", &["checkout", "--quiet", if theirs { "--theirs" } else { "--ours" }, "--", path], None)?;
    must(&top, "해결한 것으로 표시하", &["add", "--", path], None).map(|_| ())
}

fn nul(paths: &[String]) -> Vec<u8> { paths.iter().flat_map(|p| p.bytes().chain([0])).collect() }

/// Files that are taken away again, together with the locks Git lays beside them.
struct Scratch(Vec<PathBuf>);
impl Drop for Scratch { fn drop(&mut self) { for p in &self.0 { let _ = fs::remove_file(p); let mut lock = p.clone().into_os_string(); lock.push(".lock"); let _ = fs::remove_file(lock); } } }

type Entries = HashMap<String, (String, String)>;
/// Mode and content of every file an index holds.
fn entries(top: &Path, index: &Path) -> Result<Entries> {
    let out = must_on(top, Some(index), "변경 내용을 읽", &["ls-files", "--stage", "-z"], None)?;
    let mut all = HashMap::new();
    for l in String::from_utf8_lossy(&out).split('\0') {
        let Some((a, p)) = l.split_once('\t') else { continue };
        let a: Vec<&str> = a.split(' ').collect();
        if a.len() != 3 { continue }
        if a[2] != "0" { return Err("충돌한 파일이 있습니다. 충돌을 먼저 해결하세요.".into()) }
        all.insert(p.into(), (a[0].into(), a[1].into()));
    }
    Ok(all)
}
/// The same of the last commit.
fn committed(top: &Path) -> Result<Entries> {
    let out = must(top, "마지막 커밋을 읽", &["ls-tree", "-r", "-z", "HEAD"], None)?;
    Ok(String::from_utf8_lossy(&out).split('\0').filter_map(|l| { let (a, p) = l.split_once('\t')?; let mut a = a.split(' '); Some((p.to_string(), (a.next()?.to_string(), a.nth(1)?.to_string()))) }).collect())
}
/// Puts files into an index as they are given, or out of it. The ones to go come first: a folder may take the place of a file.
fn put_in(top: &Path, index: Option<&Path>, what: &str, list: &[(String, Option<(String, String)>)], zero: &str) -> Result<()> {
    let line = |(p, e): &(String, Option<(String, String)>)| match e { Some((mode, id)) => format!("{mode} {id}\t{p}\0"), None => format!("0 {zero}\t{p}\0") };
    let feed: String = list.iter().filter(|x| x.1.is_none()).chain(list.iter().filter(|x| x.1.is_some())).map(line).collect();
    must_on(top, index, what, &["update-index", "-z", "--index-info"], Some(feed.as_bytes())).map(|_| ())
}

/// Commits exactly the given files as they are on disk; whatever else is staged stays staged. For a renamed file give both names.
/// A file the index holds no longer goes out of the repository and stays on disk.
/// The commit is put together in an index of its own, so nothing is changed when a hook or Git itself refuses.
/// Gives the short id, and in a second line what a hook made of the commit, if it did.
pub fn commit(dir: &Path, paths: &[String], message: &str) -> Result<String> {
    static TURN: AtomicU32 = AtomicU32::new(0);
    let Place { top, own, .. } = need_place(dir)?;
    if message.trim().is_empty() { return Err("커밋 메시지를 입력하세요.".into()) }
    if paths.is_empty() { return Err("커밋할 파일을 고르세요.".into()) }
    for p in paths { inside(&top, p)?; }
    let busy = busy_in(&own);
    if !busy.is_empty() { return Err(format!("{busy} 작업이 끝나지 않아 일부 파일만 커밋할 수 없습니다.\n명령줄에서 그 작업을 먼저 마치세요.")) }
    if own.join("index.lock").exists() { return Err("다른 Git 작업이 진행 중입니다. 끝난 뒤 다시 시도하세요.\n아무 작업도 없는데 계속 나오면 .git 폴더의 index.lock을 확인하세요.".into()) }
    let mut seen = HashSet::new();
    let paths: Vec<String> = paths.iter().map(|p| p.trim_end_matches('/').to_string()).filter(|p| seen.insert(p.clone())).collect();

    let made = |n: &str| own.join(format!("lane-{n}-{}-{}", std::process::id(), TURN.fetch_add(1, Ordering::Relaxed)));
    let (all, only) = (made("all"), made("only"));
    let _away = Scratch(vec![all.clone(), only.clone()]);
    if own.join("index").exists() { for to in [&all, &only] { fs::copy(own.join("index"), to).map_err(|e| format!("커밋을 준비하지 못했습니다.\n{e}"))?; } }
    let head = git(&top, &["rev-parse", "--verify", "--quiet", "HEAD"], None)?;
    let old = head.ok.then(|| text(&head.out));
    let (before, staged) = thread::scope(|s| {
        let clear = s.spawn(|| must_on(&top, Some(&only), "커밋을 준비하", if old.is_some() { &["read-tree", "--reset", "HEAD"] } else { &["read-tree", "--empty"] }, None));
        let before = s.spawn(|| if old.is_some() { committed(&top) } else { Ok(HashMap::new()) });
        let staged = entries(&top, &all);
        let broken = |_| "커밋을 준비하지 못했습니다.".to_string();
        clear.join().map_err(broken)??;
        Ok::<_, String>((before.join().map_err(broken)??, staged?))
    })?;

    // First every chosen file as it is now, among all that is staged; from there exactly these go over the last commit.
    let (mut there, mut gone) = (vec![], vec![]);
    for p in &paths {
        let known = staged.get(p);
        if known.is_none() && before.contains_key(p) { continue } // taken out of the index on purpose
        let on_disk = fs::symlink_metadata(files::plain(&top.join(p))).is_ok_and(|m| !m.is_dir() || known.is_none_or(|k| k.0 == "160000"));
        if on_disk { there.push(p.clone()) } else if known.is_some() { gone.push(p.clone()) }
    }
    if !gone.is_empty() { must_on(&top, Some(&all), "지운 파일을 표시하", &["update-index", "--force-remove", "-z", "--stdin"], Some(&nul(&gone)))?; }
    if !there.is_empty() { must_on(&top, Some(&all), "고른 파일을 추가하", &["-c", "advice.addEmbeddedRepo=false", "add", "--pathspec-from-file=-", "--pathspec-file-nul"], Some(&nul(&there)))?; }
    let ready = entries(&top, &all)?;
    let change: Vec<_> = paths.iter().filter(|p| ready.get(*p) != before.get(*p)).map(|p| (p.clone(), ready.get(p).cloned())).collect();
    if change.is_empty() { return Err("고른 파일에 커밋할 변경이 없습니다. 목록을 새로 고치세요.".into()) }
    let zero = "0".repeat(ready.values().chain(before.values()).next().map_or(40, |e| e.1.len()));
    put_in(&top, Some(&only), "커밋을 준비하", &change, &zero)?;
    let tree = text(&must_on(&top, Some(&only), "커밋을 준비하", &["write-tree"], None)?);

    {
        let (at, mut file) = tempfile()?;
        let _away = Scratch(vec![at.clone()]);
        file.write_all(message.trim().as_bytes()).map_err(|e| format!("커밋 메시지를 쓰지 못했습니다. ({e})"))?;
        drop(file);
        must_on(&top, Some(&only), "커밋하", &["commit", "--quiet", "--cleanup=whitespace", "-F", &at.to_string_lossy()], None)?;
    }

    // What really is in there now is asked of Git, not taken for granted.
    let said = text(&must(&top, "커밋을 확인하", &["rev-parse", "HEAD", "HEAD^{tree}", "--short", "HEAD"], None)?);
    let mut l = said.lines().map(str::trim);
    let (Some(new), Some(new_tree), Some(short)) = (l.next(), l.next(), l.next()) else { return Err("커밋을 확인하지 못했습니다. History에서 확인하세요.".into()) };
    if old.as_deref() == Some(new) { return Err("커밋이 만들어지지 않았습니다. 목록을 새로 고친 뒤 다시 시도하세요.".into()) }
    let mut notes = vec![];
    // The real index follows with the chosen files, and right away: until then they look staged the other way round.
    let mut follow = |list: Vec<(String, Option<(String, String)>)>| for i in 0.. {
        match put_in(&top, None, "스테이지 목록을 맞추", &list, &zero) { Ok(()) => break, Err(e) if i == 9 => { notes.push(format!("커밋은 됐지만 {e}")); break } Err(_) => thread::sleep(Duration::from_millis(200)) }
    };
    follow(paths.iter().map(|p| (p.clone(), ready.get(p).cloned())).collect());
    if new_tree != tree {
        // A hook had a hand in it: its files follow too, where nothing else was staged.
        let raw = must(&top, "커밋을 확인하", &["diff-tree", "-r", "-z", "--raw", "--no-renames", &tree, new_tree], None)?;
        let raw = String::from_utf8_lossy(&raw).into_owned();
        let (mut parts, mut names, mut list) = (raw.split('\0'), vec![], vec![]);
        while let (Some(a), Some(p)) = (parts.next().filter(|a| !a.is_empty()), parts.next()) {
            let a: Vec<&str> = a.trim_start_matches(':').split(' ').collect();
            if a.len() < 4 { continue }
            let entry = |mode: &str, id: &str| (!mode.trim_matches('0').is_empty()).then(|| (mode.to_string(), id.to_string()));
            names.push(p.to_string());
            if paths.iter().any(|x| x == p) || staged.get(p) == entry(a[0], a[2]).as_ref() { list.push((p.to_string(), entry(a[1], a[3]))) }
        }
        if !list.is_empty() { follow(list) }
        notes.push(format!("커밋 훅이 고른 것과 다르게 바꾼 파일이 있습니다: {}{}", names.iter().take(5).cloned().collect::<Vec<_>>().join(", "), if names.len() > 5 { format!(" 외 {}개", names.len() - 5) } else { String::new() }));
    }
    // Times and sizes of the files are noted again, or every look would read them anew.
    let _ = git(&top, &["update-index", "-q", "--refresh"], None);
    Ok([vec![short.to_string()], notes].concat().join("\n"))
}
pub(crate) fn tempfile() -> Result<(PathBuf, fs::File)> {
    static TURN: AtomicU32 = AtomicU32::new(0);
    let p = std::env::temp_dir().join(format!("lane-commit-{}-{:x}-{}.txt", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos()), TURN.fetch_add(1, Ordering::Relaxed)));
    let f = fs::File::create_new(&p).map_err(|e| format!("임시 파일을 만들지 못했습니다: {}\n{e}", p.display()))?;
    Ok((p, f))
}

/// Puts tracked files back to the last commit. New files are left on disk, only no longer staged, and a file that was taken out of the index keeps its text.
pub fn restore(dir: &Path, paths: &[String]) -> Result<()> {
    let top = need_top(dir)?;
    for p in paths { inside(&top, p)?; }
    let names = |args: &[&str]| -> Result<HashSet<String>> { Ok(String::from_utf8_lossy(&must(&top, "변경 내용을 읽", args, None)?).split('\0').filter(|n| !n.is_empty()).map(String::from).collect()) };
    let head = if git(&top, &["rev-parse", "--verify", "--quiet", "HEAD"], None)?.ok { names(&["ls-tree", "-r", "-z", "--name-only", "HEAD"])? } else { HashSet::new() };
    let staged = names(&["ls-files", "-z"])?;
    let (mut known, mut dropped, mut fresh) = (vec![], vec![], vec![]);
    for p in paths {
        // Under another case the name on disk belongs to the file it was renamed to.
        let twin = || paths.iter().any(|q| q != p && q.to_lowercase() == p.to_lowercase());
        if !head.contains(p) { fresh.push(p.clone()) } else if !staged.contains(p) && !twin() && fs::symlink_metadata(files::plain(&top.join(p))).is_ok() { dropped.push(p.clone()) } else { known.push(p.clone()) }
    }
    let from = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    if !dropped.is_empty() { must(&top, "되돌리", &["restore", "--source=HEAD", "--staged", from[0], from[1]], Some(&nul(&dropped)))?; }
    if !known.is_empty() { must(&top, "되돌리", &["restore", "--source=HEAD", "--staged", "--worktree", from[0], from[1]], Some(&nul(&known)))?; }
    if !fresh.is_empty() { must(&top, "되돌리", &["rm", "--cached", "--quiet", "--force", "--ignore-unmatch", from[0], from[1]], Some(&nul(&fresh)))?; }
    Ok(())
}
