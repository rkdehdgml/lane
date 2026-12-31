//! Subversion against a made-up svn.cmd: it answers from files and notes how it was called. The real program was never part of these tests.
#![cfg(windows)]
use lane_core::{files, git::{self, Change, Sides}, svn};
use std::{fs, path::{Path, PathBuf}, sync::Once};
use tempfile::{TempDir, tempdir};

/// Answers with `.fake\<command>.out`, or fails with `.fake\<command>.fail`, both in the folder it is called in.
const FAKE: &str = "@echo off\r\n>>\"%CD%\\.fake\\log.txt\" echo %*\r\nif exist \"%CD%\\.fake\\%~1.fail\" (type \"%CD%\\.fake\\%~1.fail\" 1>&2 & exit /b 1)\r\nif \"%~1\"==\"commit\" copy /y \"%~3\" \"%CD%\\.fake\\message.txt\" >nul\r\nif exist \"%CD%\\.fake\\%~1.out\" type \"%CD%\\.fake\\%~1.out\"\r\nexit /b 0\r\n";
fn start() {
    static ONE: Once = Once::new();
    ONE.call_once(|| {
        let d = tempdir().unwrap().keep();
        fs::write(d.join("svn.cmd"), FAKE).unwrap();
        // Before any test of this file looks at them.
        unsafe { std::env::set_var("LANE_SVN", d.join("svn.cmd")); std::env::set_var("LANE_DATA", d.join("data")) }
    });
}
fn copy() -> (TempDir, PathBuf) { start(); let t = tempdir().unwrap(); let d = t.path().join("한글 작업"); fs::create_dir_all(d.join(".svn")).unwrap(); fs::create_dir_all(d.join(".fake")).unwrap(); answer(&d, "info", INFO); (t, d) }
fn answer(d: &Path, what: &str, text: &str) { fs::write(d.join(format!(".fake/{what}.out")), text).unwrap() }
fn fail(d: &Path, what: &str, text: &str) { fs::write(d.join(format!(".fake/{what}.fail")), text).unwrap() }
fn calls(d: &Path) -> Vec<String> { fs::read(d.join(".fake/log.txt")).map(|b| files::decode(&b).unwrap().text.lines().map(|l| l.trim().replace('"', "")).collect()).unwrap_or_default() }
fn entries(all: &[(&str, &str)]) -> String { format!("<?xml version=\"1.0\"?>\r\n<status><target path=\".\">{}</target></status>", all.iter().map(|(p, i)| format!("<entry\r\n   path=\"{p}\"><wc-status item=\"{i}\" props=\"none\" revision=\"3\"/></entry>")).collect::<String>()) }
fn s(v: &[&str]) -> Vec<String> { v.iter().map(|x| x.to_string()).collect() }
const INFO: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<info>\n<entry kind=\"dir\" path=\".\" revision=\"1842\">\n<url>svn://example.invalid/repo/trunk</url>\n<relative-url>^/trunk</relative-url>\n</entry></info>";

#[test]
fn what_has_changed() {
    let (_t, d) = copy();
    answer(&d, "status", &entries(&[(r"src\가 &amp; 나.java", "modified"), ("new.txt", "unversioned"), ("lost.txt", "missing"), ("b.txt", "conflicted"), ("b.txt.mine", "unversioned"), ("b.txt.r12", "unversioned"), ("b.txt.more", "unversioned"), ("same.txt", "normal")]));
    let s = svn::status(&d).unwrap();
    assert_eq!((s.url.as_str(), s.path.as_str(), s.revision), ("svn://example.invalid/repo/trunk", "trunk", 1842));
    assert_eq!(s.changes.iter().map(|c| (c.kind.as_str(), c.path.as_str())).collect::<Vec<_>>(), [("conflict", "b.txt"), ("untracked", "b.txt.more"), ("deleted", "lost.txt"), ("untracked", "new.txt"), ("modified", "src/가 & 나.java")]);
    assert!(calls(&d).iter().all(|c| c.contains("--non-interactive")));
    // A folder below a working copy is one too; any other is none, and svn is not asked.
    fs::create_dir(d.join("sub")).unwrap(); assert!(svn::working(&d.join("sub")));
    let other = tempdir().unwrap(); assert_eq!(svn::status(other.path()).unwrap(), svn::Status::default());
}
#[test]
fn what_the_server_has() {
    let (_t, d) = copy();
    answer(&d, "status", "<status><target path=\".\"><entry path=\"a.txt\"><wc-status item=\"normal\" props=\"none\"/><repos-status item=\"modified\" props=\"none\"/></entry><entry path=\"n.txt\"><repos-status item=\"added\" props=\"none\"/></entry><entry path=\"mine.txt\"><wc-status item=\"modified\" props=\"none\"/></entry></target></status>");
    assert_eq!(svn::incoming(&d).unwrap().iter().map(|c| (c.kind.as_str(), c.path.as_str())).collect::<Vec<_>>(), [("modified", "a.txt"), ("added", "n.txt")]);
    assert!(calls(&d)[0].contains("--show-updates"));
}
#[test]
fn compare_with_base() {
    let (_t, d) = copy();
    answer(&d, "cat", "하나\r\n둘\r\n"); fs::write(d.join("a@b.txt"), "하나\r\n셋\r\n").unwrap();
    assert_eq!(svn::diff(&d, "a@b.txt", "modified").unwrap(), Sides { old: "하나\n둘\n".into(), new: "하나\n셋\n".into(), note: "".into() });
    assert!(calls(&d)[0].ends_with("-- ./a@b.txt@"), "{:?}", calls(&d));
    assert_eq!(svn::diff(&d, "a@b.txt", "untracked").unwrap().old, "");
    assert_eq!(calls(&d).len(), 1, "a new file has no BASE to ask for");
    for bad in ["../x", "C:/x", ""] { assert!(svn::diff(&d, bad, "modified").is_err(), "{bad}") }
}
#[test]
fn commit_takes_only_what_was_chosen() {
    let (_t, d) = copy();
    answer(&d, "status", &entries(&[("a.txt", "modified"), ("left.txt", "modified"), ("new.txt", "unversioned"), ("lost.txt", "missing"), ("gone.txt", "deleted")]));
    answer(&d, "commit", "Sending        a.txt\r\nTransmitting file data .done\r\nCommitting transaction...\r\nCommitted revision 1843.\r\n");
    assert_eq!(svn::commit(&d, &s(&["a.txt", "new.txt", "lost.txt", "gone.txt"]), "메시지 \"첫\" 줄\n둘째\n").unwrap(), "1843");
    let c = calls(&d);
    assert!(c[1].starts_with("add --parents --non-interactive -- ./new.txt") && c[2].starts_with("delete --force") && c[2].ends_with("-- ./lost.txt"), "{c:?}");
    assert!(c[3].starts_with("commit -F") && c[3].contains("--encoding UTF-8") && c[3].ends_with("-- ./a.txt ./new.txt ./lost.txt ./gone.txt") && !c[3].contains("left.txt"), "{c:?}");
    assert_eq!(fs::read_to_string(d.join(".fake/message.txt")).unwrap(), "메시지 \"첫\" 줄\n둘째");
    assert!(svn::commit(&d, &s(&["a.txt"]), " ").unwrap_err().contains("메시지"));
    assert!(svn::commit(&d, &[], "x").unwrap_err().contains("고르세요"));
}
#[test]
fn a_folder_never_takes_what_was_left_out() {
    let (_t, d) = copy();
    answer(&d, "status", &entries(&[("src", "added"), (r"src\a.txt", "added"), (r"src\b.txt", "added"), ("old", "deleted"), (r"old\c.txt", "deleted")]));
    answer(&d, "commit", "Committed revision 7.");
    svn::commit(&d, &s(&["src", "src/a.txt"]), "x").unwrap();
    assert!(calls(&d).last().unwrap().contains("--depth empty"));
    svn::commit(&d, &s(&["src", "src/a.txt", "src/b.txt"]), "x").unwrap();
    assert!(!calls(&d).last().unwrap().contains("--depth"));
    let n = calls(&d).len();
    assert!(svn::commit(&d, &s(&["old"]), "x").unwrap_err().contains("함께 커밋"));
    assert!(calls(&d)[n..].iter().all(|c| !c.starts_with("commit")));
}
#[test]
fn a_failed_commit_takes_new_files_back() {
    let (_t, d) = copy();
    answer(&d, "status", &entries(&[("new.txt", "unversioned")]));
    fail(&d, "commit", "svn: E170001: Authorization failed");
    let e = svn::commit(&d, &s(&["new.txt"]), "x").unwrap_err();
    assert!(e.contains("로그인") && e.contains("E170001"), "{e}");
    let c = calls(&d); assert!(c.last().unwrap().starts_with("revert") && c.last().unwrap().ends_with("./new.txt"), "{c:?}");
}
#[test]
fn update_with_a_conflict_and_mark_resolved() {
    let (_t, d) = copy();
    answer(&d, "status", &entries(&[("a.txt", "conflicted")]));
    assert!(svn::update(&d).unwrap());
    assert!(calls(&d)[0].contains("--accept postpone"));
    let disk = "one\r\n<<<<<<< .mine\r\nMINE\r\n||||||| .r1\r\ntwo\r\n=======\r\nTHEIRS\r\n>>>>>>> .r2\r\n";
    for (n, t) in [("a.txt", disk), ("a.txt.mine", "one\r\nMINE\r\n"), ("a.txt.r1", "one\r\ntwo\r\n"), ("a.txt.r2", "one\r\nTHEIRS\r\n")] { fs::write(d.join(n), t).unwrap() }
    answer(&d, "info", "<info><entry path=\"a.txt\" revision=\"2\"><conflict><prev-base-file>a.txt.r1</prev-base-file><prev-wc-file>a.txt.mine</prev-wc-file><cur-base-file>a.txt.r2</cur-base-file></conflict></entry></info>");
    let c = svn::conflict(&d, "a.txt").unwrap();
    assert_eq!((c.base.as_str(), c.ours.as_str(), c.theirs.as_str(), c.note.as_str()), ("one\ntwo\n", "one\nMINE\n", "one\nTHEIRS\n", ""));
    let n = calls(&d).len();
    assert!(svn::resolve(&d, "a.txt", Some(&c.disk)).unwrap_err().contains("충돌 표시"));
    assert!(calls(&d)[n..].iter().all(|c| !c.starts_with("resolve")), "nothing is marked while marks are left");
    svn::resolve(&d, "a.txt", Some("one\nMINE\nTHEIRS\n")).unwrap();
    assert_eq!(fs::read(d.join("a.txt")).unwrap(), b"one\r\nMINE\r\nTHEIRS\r\n");
    assert!(calls(&d).last().unwrap().starts_with("resolve --accept working"));
    svn::take(&d, "a.txt", true).unwrap(); assert!(calls(&d).last().unwrap().contains("theirs-full"));
    assert!(svn::resolve(&d, "other.txt", None).unwrap_err().contains("충돌한 파일이 아닙니다"));
}
#[test]
fn history() {
    let (_t, d) = copy();
    answer(&d, "log", "<log><logentry revision=\"12\"><author>kim</author><date>2026-12-01T01:02:03.000000Z</date><paths><path action=\"M\" kind=\"file\">/trunk/src/a.txt</path><path action=\"A\" kind=\"file\" copyfrom-path=\"/trunk/old.txt\" copyfrom-rev=\"3\">/trunk/b.txt</path></paths><msg>고침 &lt;중요&gt;\n둘째 줄</msg></logentry></log>");
    let l = svn::log(&d, "", 0, 50).unwrap();
    assert_eq!((l[0].revision, l[0].author.as_str(), l[0].title.as_str(), l[0].path.as_str()), (12, "kim", "고침 <중요>", "/trunk"));
    assert_eq!(l[0].files[1], Change { path: "/trunk/b.txt".into(), old: "/trunk/old.txt".into(), kind: "added".into() });
    assert!(calls(&d)[0].contains("HEAD:1"));
    svn::log(&d, "", 11, 50).unwrap(); assert!(calls(&d)[1].contains("11:1"));
    assert_eq!(l[0].message, "고침 <중요>\n둘째 줄");
    answer(&d, "cat", "text\n");
    svn::revision_diff(&d, 12, "/trunk/src/a.txt", "", "modified").unwrap();
    let c = calls(&d); assert!(c[2].ends_with("/trunk/src/a.txt@11") && c[3].ends_with("/trunk/src/a.txt@12"), "{c:?}");
    assert!(svn::revision_diff(&d, 12, "/../x", "", "modified").is_err());
}
#[test]
fn the_other_commands() {
    let (_t, d) = copy();
    answer(&d, "status", &entries(&[]));
    svn::revert(&d, &s(&["a.txt"])).unwrap(); svn::lock(&d, &s(&["a.txt"]), true).unwrap(); svn::lock(&d, &s(&["a.txt"]), false).unwrap();
    assert!(!svn::switch(&d, "svn://example.invalid/repo/branches/x/").unwrap());
    let c = calls(&d);
    assert_eq!(c[..4].iter().map(|c| c.split(' ').next().unwrap()).collect::<Vec<_>>(), ["revert", "lock", "unlock", "switch"]);
    assert!(c[3].ends_with("-- svn://example.invalid/repo/branches/x ."), "{c:?}");
    for bad in ["--config-dir=x", "C:/repo", "svn://", ""] { assert!(svn::switch(&d, bad).is_err(), "{bad}") }
    let t = tempdir().unwrap(); fs::create_dir(t.path().join(".fake")).unwrap();
    svn::connect(t.path(), "https://example.invalid/repo/trunk").unwrap();
    assert!(calls(t.path())[0].starts_with("checkout --force"));
    assert!(svn::connect(&d, "https://example.invalid/repo").unwrap_err().contains("이미"));
}
#[test]
fn programs_and_commands_of_the_user() {
    let (_t, d) = copy();
    let all = svn::tools();
    assert_eq!(all.iter().map(|f| f.id.as_str()).collect::<Vec<_>>(), ["git", "svn", "hg", "p4", "cvs"]);
    assert!(all[0].problem.is_empty() && all[0].version.contains("git version"), "{all:?}");
    assert_eq!(svn::find_in("svn", [PathBuf::from("relative")]), None);
    // `svn` here is the fake. Quotes and signs of a shell in a message stay plain text.
    let r = svn::run(&d, "git  rev-parse --sq-quote {message} {files}", "", &s(&["가 나.txt", "-b.txt"]), "a & b {file} | \"c\"").unwrap();
    assert_eq!((r.code, r.out.trim()), (0, r#"'a & b {file} | "c"' '가 나.txt' './-b.txt'"#), "{r:?}");
    let r = svn::run(&d, "git rev-parse --sq-quote \"x y\" pre{file}", "a.txt", &[], "").unwrap();
    assert_eq!((r.shown.as_str(), r.out.trim()), ("git rev-parse --sq-quote \"x y\" prea.txt", "'x y' 'prea.txt'"));
    assert_ne!(svn::run(&d, "git no-such-command", "", &[], "").unwrap().code, 0);
    for (line, why) in [("", "비어"), ("git \"x", "큰따옴표"), ("./tool.cmd", "전체 경로"), ("lane-no-such-tool x", "찾지 못했습니다")] { let e = svn::run(&d, line, "", &[], "").unwrap_err(); assert!(e.contains(why), "{line}: {e}") }
    assert!(svn::run(&d, "git {files}", "", &s(&["../x"]), "").is_err());
}
#[test]
fn contents_before_each_save() {
    start();
    let t = tempdir().unwrap(); let f = t.path().join("Merge.py");
    svn::remember(&f).unwrap(); // Nothing is there yet.
    for text in ["one\n", "two\n", "two\n", "three\n"] { fs::write(&f, text).unwrap(); svn::remember(&f).unwrap(); }
    fs::write(&f, "now\n").unwrap();
    let all = svn::past(t.path()).unwrap();
    assert_eq!(all.iter().map(|p| p.size).collect::<Vec<_>>(), [6, 4, 4], "the same content twice is kept once");
    assert_eq!(svn::past_diff(&f, all[2].at).unwrap(), Sides { old: "one\n".into(), new: "now\n".into(), note: "".into() });
    svn::past_restore(&f, all[2].at).unwrap();
    assert_eq!(fs::read(&f).unwrap(), b"one\n");
    let after = svn::past(t.path()).unwrap();
    assert_eq!(svn::past_diff(&f, after[0].at).unwrap().old, "now\n", "what was there is kept too");
    assert!(svn::past_restore(&f, 1).unwrap_err().contains("이전 내용"));
    assert!(svn::past(tempdir().unwrap().path()).unwrap().is_empty());
    for i in 0..60 { fs::write(&f, format!("{i}")).unwrap(); svn::remember(&f).unwrap(); }
    assert_eq!(svn::past(t.path()).unwrap().len(), 50);
}
/// The parts of git.rs that only the version control page uses. The repository lies in a temporary folder.
#[test]
fn a_merge_in_git_taken_side_by_side() {
    let t = tempdir().unwrap(); let d = t.path();
    let sh = |a: &[&str]| { let o = std::process::Command::new("git").args(a).current_dir(d).output().unwrap(); assert!(o.status.success(), "{a:?} {}", String::from_utf8_lossy(&o.stderr)) };
    sh(&["init", "-q", "-b", "main"]);
    for (k, v) in [("user.name", "Tester"), ("user.email", "tester@example.invalid"), ("commit.gpgsign", "false"), ("core.autocrlf", "false")] { sh(&["config", k, v]) }
    let put = |n: &str, b: &[u8]| fs::write(d.join(n), b).unwrap();
    let all = |names: &[&str], m: &str| git::commit(d, &s(names), m).unwrap();
    for n in ["pic.bin", "gone.txt", "easy.txt"] { put(n, b"\0base") } all(&["pic.bin", "gone.txt", "easy.txt"], "first");
    git::create_branch(d, "develop").unwrap(); put("pic.bin", b"\0theirs"); put("easy.txt", b"new"); fs::remove_file(d.join("gone.txt")).unwrap(); all(&["pic.bin", "gone.txt", "easy.txt"], "theirs");
    git::switch(d, "main").unwrap(); put("pic.bin", b"\0mine"); put("gone.txt", b"changed"); all(&["pic.bin", "gone.txt"], "mine");
    // The first commit lies as near to one branch as to the other.
    assert_eq!(git::log(d, "", 0, 9).unwrap()[0].branch, "main");
    assert!(git::merge(d, "develop").unwrap());
    assert_eq!(git::merged(d).unwrap(), ["easy.txt"]);
    assert!(git::conflict(d, "pic.bin").unwrap().note.contains("텍스트가 아닌"));
    git::take(d, "pic.bin", true).unwrap(); git::take(d, "gone.txt", true).unwrap();
    assert!(git::take(d, "easy.txt", true).unwrap_err().contains("충돌한 파일이 아닙니다") && git::take(d, "../x", true).is_err());
    assert_eq!((fs::read(d.join("pic.bin")).unwrap(), d.join("gone.txt").exists()), (b"\0theirs".to_vec(), false));
    git::merge_finish(d).unwrap();
    let l = git::log(d, "", 0, 9).unwrap(); assert_eq!((l.len(), l.iter().find(|c| c.title == "theirs").unwrap().branch.as_str()), (4, "develop"));
}
#[test]
fn a_command_that_hangs_can_be_stopped() {
    let (_t, d) = copy();
    // The user's own command and svn go the same way.
    let there = d.clone(); let run = std::thread::spawn(move || svn::run(&there, "ping -n 60 127.0.0.1", "", &[], ""));
    let from = std::time::Instant::now();
    while !svn::stop(&d) { assert!(from.elapsed().as_secs() < 20); std::thread::sleep(std::time::Duration::from_millis(50)) }
    assert!(run.join().unwrap().unwrap_err().contains("멈췄습니다"));
    assert!(from.elapsed().as_secs() < 30 && !svn::stop(&d));
}
#[test]
fn equal_signs_inside_a_conflict_of_svn() {
    let (_t, d) = copy();
    for (n, t) in [("a.txt", "one\n<<<<<<< .mine\nMINE\n=======\nmore\n||||||| .r1\ntwo\n=======\nTHEIRS\n>>>>>>> .r2\n"), ("a.txt.mine", "one\nMINE\n=======\nmore\n"), ("a.txt.r1", "one\ntwo\n"), ("a.txt.r2", "one\nTHEIRS\n")] { fs::write(d.join(n), t).unwrap() }
    answer(&d, "info", "<info><entry path=\"a.txt\" revision=\"2\"><conflict><prev-base-file>a.txt.r1</prev-base-file><prev-wc-file>a.txt.mine</prev-wc-file><cur-base-file>a.txt.r2</cur-base-file></conflict></entry></info>");
    let c = svn::conflict(&d, "a.txt").unwrap();
    assert_eq!((c.state.as_str(), c.parts.iter().map(|p| if p.clash { &p.ours[..] } else { &p.same }).collect::<String>()), ("", "one\nMINE\n=======\nmore\n".into()));
}
