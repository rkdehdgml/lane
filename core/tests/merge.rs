//! Branches, merging and a remote, in repositories made here. The remote is a folder: nothing goes over a network.
use lane_core::git;
use std::{fs, path::{Path, PathBuf}, process::Command};

struct Place(PathBuf);
impl Drop for Place { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
fn sh(dir: &Path, args: &[&str]) { let o = Command::new("git").args(args).current_dir(dir).output().unwrap(); assert!(o.status.success(), "{args:?}: {}", String::from_utf8_lossy(&o.stderr)); }
fn repo(name: &str) -> (Place, PathBuf) {
    let at = std::env::temp_dir().join(format!("lane-merge-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&at);
    let work = at.join("work");
    fs::create_dir_all(&work).unwrap();
    git::init(&work).unwrap();
    for (k, v) in [("user.name", "Tester"), ("user.email", "tester@example.invalid"), ("core.autocrlf", "false"), ("commit.gpgsign", "false")] { sh(&work, &["config", k, v]) }
    fs::write(work.join("a.txt"), "one\r\ntwo\r\nthree\r\n").unwrap();
    git::commit(&work, &["a.txt".into()], "first").unwrap();
    sh(&work, &["branch", "-M", "main"]);
    (Place(at), work)
}
fn commit(d: &Path, t: &str, m: &str) { fs::write(d.join("a.txt"), t).unwrap(); git::commit(d, &["a.txt".into()], m).unwrap() ; }
/// main and side changed the same line.
fn split(d: &Path) { git::create_branch(d, "side/한글").unwrap(); commit(d, "one\r\nSIDE\r\nthree\r\n", "side"); git::switch(d, "main").unwrap(); commit(d, "one\r\nMAIN\r\nthree\r\n", "main"); }

#[test]
fn a_conflict_is_solved_and_the_merge_ends() {
    let (_p, d) = repo("solve");
    split(&d);
    assert_eq!(git::branches(&d).unwrap().iter().map(|b| (b.name.as_str(), b.current)).collect::<Vec<_>>(), [("main", true), ("side/한글", false)]);
    assert!(git::merge(&d, "side/한글").unwrap());
    let c = git::conflict(&d, "a.txt").unwrap();
    assert_eq!((c.ours.as_str(), c.theirs.as_str(), c.base.as_str()), ("one\nMAIN\nthree\n", "one\nSIDE\nthree\n", "one\ntwo\nthree\n"));
    assert_eq!((c.our_name.as_str(), c.their_name.as_str(), c.note.as_str()), ("main", "side/한글", ""));
    assert!(c.disk.contains("<<<<<<<"));
    assert!(git::resolve(&d, "a.txt", Some(&c.disk)).unwrap_err().contains("충돌 표시"));
    assert!(git::merge_finish(&d).unwrap_err().contains("충돌"));
    assert!(git::switch(&d, "side/한글").unwrap_err().contains("병합"));
    git::resolve(&d, "a.txt", Some("one\nMAIN\nSIDE\nthree\n")).unwrap();
    git::merge_finish(&d).unwrap();
    assert_eq!(fs::read(d.join("a.txt")).unwrap(), b"one\r\nMAIN\r\nSIDE\r\nthree\r\n", "keeps the line ends of the file");
    let s = git::status(&d).unwrap();
    assert_eq!((s.busy.as_str(), s.changes.len()), ("", 0));
    assert!(git::log(&d, "", 0, 1).unwrap()[0].title.contains("side/한글"));
}
#[test]
fn a_merge_can_be_given_up() {
    let (_p, d) = repo("abort");
    split(&d);
    assert!(git::merge(&d, "side/한글").unwrap());
    git::merge_abort(&d).unwrap();
    assert_eq!(fs::read(d.join("a.txt")).unwrap(), b"one\r\nMAIN\r\nthree\r\n");
    assert!(git::merge_abort(&d).unwrap_err().contains("없습니다"));
    // Names never reach Git as options.
    for bad in ["--all", "-x", "nowhere"] { assert!(git::switch(&d, bad).is_err()); assert!(git::merge(&d, bad).is_err()); }
    assert!(git::create_branch(&d, "-x").is_err() && git::create_branch(&d, "a..b").is_err());
}
#[test]
fn a_file_taken_away_on_one_side() {
    let (_p, d) = repo("gone");
    git::create_branch(&d, "side").unwrap(); fs::remove_file(d.join("a.txt")).unwrap(); git::commit(&d, &["a.txt".into()], "gone").unwrap();
    git::switch(&d, "main").unwrap(); commit(&d, "changed\n", "main");
    assert!(git::merge(&d, "side").unwrap());
    assert!(git::conflict(&d, "a.txt").unwrap().note.contains("상대 브랜치에서 지운"));
    git::resolve(&d, "a.txt", None).unwrap(); git::merge_finish(&d).unwrap();
    assert!(!d.join("a.txt").exists());
}
#[test]
fn push_and_pull_with_a_folder_as_remote() {
    let (p, d) = repo("remote");
    assert!(git::push(&d).unwrap_err().contains("원격 저장소가 없어"));
    assert!(git::pull(&d).unwrap_err().contains("따라가는"));
    let bare = p.0.join("bare.git");
    sh(&p.0, &["init", "--quiet", "--bare", "-b", "main", bare.to_str().unwrap()]);
    sh(&d, &["remote", "add", "origin", bare.to_str().unwrap()]);
    git::push(&d).unwrap();
    let other = p.0.join("other");
    sh(&p.0, &["clone", "--quiet", bare.to_str().unwrap(), other.to_str().unwrap()]);
    for (k, v) in [("user.name", "Other"), ("user.email", "other@example.invalid"), ("core.autocrlf", "false"), ("commit.gpgsign", "false")] { sh(&other, &["config", k, v]) }
    git::create_branch(&other, "topic").unwrap(); commit(&other, "topic\n", "topic"); git::push(&other).unwrap();
    git::switch(&other, "main").unwrap(); commit(&other, "newer\n", "newer"); git::push(&other).unwrap();
    assert!(!git::pull(&d).unwrap());
    assert_eq!(fs::read(d.join("a.txt")).unwrap(), b"newer\n");
    // A branch only the remote has gets a local one of the same name.
    let b = git::branches(&d).unwrap(); assert!(b.iter().any(|b| b.name == "origin/topic" && b.remote), "{b:?}");
    git::switch(&d, "origin/topic").unwrap();
    assert_eq!(git::status(&d).unwrap().branch, "topic");
    assert!(!git::branches(&d).unwrap().iter().any(|b| b.name == "origin/topic"));
}

fn kr(s: &str) -> Vec<u8> { encoding_rs::EUC_KR.encode(s).0.into_owned() }
/// Both sides change `a.txt` from `base`, and the merge stops.
fn clash(name: &str, base: &[u8], ours: &[u8], theirs: &[u8]) -> (Place, PathBuf) {
    // Kept copies go to a folder of the tests.
    static ONE: std::sync::Once = std::sync::Once::new();
    ONE.call_once(|| unsafe { std::env::set_var("LANE_DATA", std::env::temp_dir().join(format!("lane-merge-data-{}", std::process::id()))) });
    let (p, d) = repo(name);
    let put = |b: &[u8], m: &str| { fs::write(d.join("a.txt"), b).unwrap(); git::commit(&d, &["a.txt".into()], m).unwrap(); };
    put(base, "base"); git::create_branch(&d, "side").unwrap(); put(theirs, "theirs"); git::switch(&d, "main").unwrap(); put(ours, "ours");
    assert!(git::merge(&d, "side").unwrap());
    (p, d)
}
fn side(c: &git::Conflict, theirs: bool) -> String { c.parts.iter().map(|p| if !p.clash { &p.same[..] } else if theirs { &p.theirs } else { &p.ours }).collect() }

#[test]
fn a_line_of_equal_signs_inside_a_conflict() {
    let (_p, d) = clash("equals", b"# t\nbase\nend\n", b"# t\nMine\n=======\nmy text\nend\n", b"# t\nTheirs\n=======\n>>>>>>> quoted\nend\n");
    let c = git::conflict(&d, "a.txt").unwrap();
    assert_eq!((side(&c, false).as_str(), side(&c, true).as_str(), c.state.as_str()), ("# t\nMine\n=======\nmy text\nend\n", "# t\nTheirs\n=======\n>>>>>>> quoted\nend\n", ""));
    // A mark that belongs to the text of one side is no mark that was left.
    git::resolve(&d, "a.txt", Some(&side(&c, true))).unwrap(); git::merge_finish(&d).unwrap();
    assert_eq!(fs::read(d.join("a.txt")).unwrap(), b"# t\nTheirs\n=======\n>>>>>>> quoted\nend\n");
}
#[test]
fn a_conflict_at_the_end_without_a_line_end_and_with_the_base_shown() {
    let (_p, d) = clash("end", b"a\nx", b"a\nMINE", b"a\nTHEIRS\n");
    let c = git::conflict(&d, "a.txt").unwrap();
    assert_eq!((side(&c, false).as_str(), side(&c, true).as_str(), c.state.as_str()), ("a\nMINE", "a\nTHEIRS\n", ""));
    git::merge_abort(&d).unwrap(); sh(&d, &["config", "merge.conflictstyle", "diff3"]); assert!(git::merge(&d, "side").unwrap());
    let c = git::conflict(&d, "a.txt").unwrap(); assert!(c.disk.contains("|||||||"));
    assert_eq!((side(&c, false).as_str(), c.state.as_str()), ("a\nMINE", ""));
}
#[test]
fn a_file_in_conflict_that_was_changed_or_removed_on_disk() {
    let (_p, d) = clash("disk", b"a\r\nx\r\n", b"a\r\nMINE\r\n", b"a\r\nTHEIRS\r\n");
    fs::write(d.join("a.txt"), "by hand\r\n").unwrap();
    let c = git::conflict(&d, "a.txt").unwrap(); assert_eq!((c.state.as_str(), c.disk.as_str(), side(&c, true).as_str()), ("typed", "by hand\n", "a\nTHEIRS\n"));
    fs::remove_file(d.join("a.txt")).unwrap();
    let c = git::conflict(&d, "a.txt").unwrap(); assert_eq!((c.state.as_str(), side(&c, false).as_str()), ("gone", "a\nMINE\n"));
    git::resolve(&d, "a.txt", Some("a\nMINE\nTHEIRS\n")).unwrap();
    assert_eq!(fs::read(d.join("a.txt")).unwrap(), b"a\r\nMINE\r\nTHEIRS\r\n");
}
#[test]
fn sides_in_different_encodings() {
    let (base, ours, theirs) = ("한글 주석\n둘째\n", "한글 주석 가나다\n둘째\n", "한글 주석 라마바\n둘째\n셋째\n");
    let begin = |n: &str| clash(n, &kr(base), &kr(ours), theirs.as_bytes());
    let (_p, d) = begin("enc1");
    let c = git::conflict(&d, "a.txt").unwrap();
    assert_eq!((c.ours.as_str(), c.theirs.as_str(), c.state.as_str()), (ours, theirs, ""));
    assert_eq!((side(&c, false).as_str(), side(&c, true).as_str()), ("한글 주석 가나다\n둘째\n셋째\n", theirs));
    git::resolve(&d, "a.txt", Some(theirs)).unwrap(); assert_eq!(fs::read(d.join("a.txt")).unwrap(), theirs.as_bytes());
    let (_p, d) = begin("enc2"); git::resolve(&d, "a.txt", Some(ours)).unwrap(); assert_eq!(fs::read(d.join("a.txt")).unwrap(), kr(ours));
    // The other side moved the file to UTF-8, so what was put together is UTF-8 too.
    let (_p, d) = begin("enc3"); git::resolve(&d, "a.txt", Some("섞은 결과\n")).unwrap(); assert_eq!(fs::read(d.join("a.txt")).unwrap(), "섞은 결과\n".as_bytes());
}
#[test]
fn a_conflict_outside_of_the_opened_folder() {
    let (_p, d) = clash("part", b"x\n", b"MINE\n", b"THEIRS\n");
    let sub = d.join("app"); fs::create_dir(&sub).unwrap(); fs::write(sub.join("own.txt"), "1").unwrap(); fs::write(d.join("other.txt"), "1").unwrap();
    assert_eq!(git::status(&sub).unwrap().changes.iter().map(|c| (&c.kind[..], &c.path[..])).collect::<Vec<_>>(), [("conflict", "a.txt"), ("untracked", "app/own.txt")]);
}
#[test]
fn the_other_side_of_a_pull_has_its_name() {
    let (p, d) = repo("names");
    let bare = p.0.join("bare.git"); sh(&p.0, &["init", "--quiet", "--bare", "-b", "main", bare.to_str().unwrap()]);
    sh(&d, &["remote", "add", "origin", bare.to_str().unwrap()]); git::push(&d).unwrap(); sh(&d, &["remote", "set-head", "origin", "main"]);
    let other = p.0.join("other"); sh(&p.0, &["clone", "--quiet", bare.to_str().unwrap(), other.to_str().unwrap()]);
    for (k, v) in [("user.name", "Other"), ("user.email", "other@example.invalid"), ("core.autocrlf", "false"), ("commit.gpgsign", "false")] { sh(&other, &["config", k, v]) }
    commit(&other, "theirs\n", "theirs"); git::push(&other).unwrap(); commit(&d, "mine\n", "mine");
    assert!(git::pull(&d).unwrap());
    assert_eq!(git::conflict(&d, "a.txt").unwrap().their_name, "origin/main");
}
#[test]
fn line_ends_that_git_turns_by_itself() {
    let (_p, d) = clash("crlf", b"a\nx\nb\n", b"a\nMINE\nb\n", b"a\nTHEIRS\nb\n");
    git::merge_abort(&d).unwrap(); sh(&d, &["config", "core.autocrlf", "true"]); fs::remove_file(d.join("a.txt")).unwrap(); sh(&d, &["checkout", "-q", "--", "a.txt"]);
    assert!(git::merge(&d, "side").unwrap());
    let c = git::conflict(&d, "a.txt").unwrap(); assert_eq!((c.state.as_str(), side(&c, true).as_str()), ("", "a\nTHEIRS\nb\n"));
    fs::remove_file(d.join("a.txt")).unwrap(); git::resolve(&d, "a.txt", Some("a\nMINE\nb\n")).unwrap();
    assert_eq!(fs::read(d.join("a.txt")).unwrap(), b"a\r\nMINE\r\nb\r\n");
}
#[test]
fn a_merge_that_ended_is_no_removed_file() {
    let (_p, d) = clash("ended", b"x\n", b"MINE\n", b"THEIRS\n");
    git::merge_abort(&d).unwrap();
    assert!(git::conflict(&d, "a.txt").unwrap_err().contains("충돌한 파일이 아닙니다"));
}
