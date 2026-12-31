//! Subversion against the real program and a repository in a temporary folder. Skipped where svn or svnadmin is not there; no server is spoken to.
#![cfg(windows)]
use lane_core::{git, svn};
use std::{fs, path::Path, process::Command};
use tempfile::tempdir;

fn run(at: &Path, exe: &Path, args: &[&str]) { let o = Command::new(exe).args(args).current_dir(at).output().unwrap(); assert!(o.status.success(), "{args:?} {}", String::from_utf8_lossy(&o.stderr)) }
#[test]
fn history_of_one_file_and_what_would_come() {
    let dirs = || std::env::split_paths(&std::env::var_os("PATH").unwrap()).collect::<Vec<_>>();
    let (Some(exe), Some(admin)) = (svn::find_in("svn", dirs()), svn::find_in("svnadmin", dirs())) else { eprintln!("skipped: no svn"); return };
    let t = tempdir().unwrap(); let (one, two) = (t.path().join("one"), t.path().join("two"));
    run(t.path(), &admin, &["create", "repo"]);
    let url = format!("file:///{}", t.path().join("repo").to_string_lossy().replace('\\', "/"));
    run(t.path(), &exe, &["mkdir", "-m", "start", &format!("{url}/trunk")]);
    for w in ["one", "two"] { run(t.path(), &exe, &["checkout", "-q", &format!("{url}/trunk"), w]) }
    let put = |d: &Path, n: &str, text: &str| { let p = d.join(n); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, text).unwrap() };
    let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    put(&one, "src/가 나@.txt", "1\n"); put(&one, "b.txt", "b\n");
    svn::commit(&one, &s(&["src", "src/가 나@.txt", "b.txt"]), "첫 줄\n둘째 줄").unwrap();
    svn::update(&two).unwrap();
    put(&one, "src/가 나@.txt", "2\n"); svn::commit(&one, &s(&["src/가 나@.txt"]), "가 고침").unwrap();
    put(&one, "b.txt", "b2\n"); put(&one, "새것.txt", "n\n"); svn::commit(&one, &s(&["b.txt", "새것.txt"]), "b 고침").unwrap();
    let titles = |p: &str| svn::log(&one, p, 0, 50).unwrap().into_iter().map(|r| r.title).collect::<Vec<_>>();
    assert_eq!(titles("src/가 나@.txt"), ["가 고침", "첫 줄"]);
    assert_eq!(titles("src"), ["가 고침", "첫 줄"]);
    // The working copy lies a revision behind: what is newer on the server is shown nevertheless.
    assert_eq!(titles(""), ["b 고침", "가 고침", "첫 줄", "start"]);
    let r = &svn::log(&one, "src/가 나@.txt", 0, 1).unwrap()[0];
    let d = svn::revision_diff(&one, r.revision, &r.files[0].path, "", "modified").unwrap(); assert_eq!((d.old.as_str(), d.new.as_str()), ("1\n", "2\n"));
    // The other working copy has not updated yet.
    let come = svn::incoming(&two).unwrap(); assert_eq!(come.iter().map(|c| (c.path.as_str(), c.kind.as_str())).collect::<Vec<_>>(), [("b.txt", "modified"), ("src/가 나@.txt", "modified"), ("새것.txt", "added")]);
    let see = |p: &str, k: &str| { let d = svn::incoming_diff(&two, p, k).unwrap(); (d.old, d.new) };
    assert_eq!(see("src/가 나@.txt", "modified"), ("1\n".into(), "2\n".into())); assert_eq!(see("새것.txt", "added"), (String::new(), "n\n".into())); assert_eq!(see("b.txt", "deleted"), ("b\n".into(), String::new()));
    assert!(svn::log(&one, "../x", 0, 1).is_err());
    // A name that looks like an escaped one is taken as it is.
    put(&one, "a%20b.txt", "percent\n"); put(&one, "a b.txt", "space\n"); svn::commit(&one, &s(&["a%20b.txt", "a b.txt"]), "이름").unwrap();
    assert_eq!(see("a%20b.txt", "added").1, "percent\n");
    let top = &svn::log(&one, "a%20b.txt", 0, 1).unwrap()[0]; assert_eq!(svn::revision_diff(&one, top.revision, "/trunk/a%20b.txt", "", "added").unwrap().new, "percent\n");
    // A copy is held against what it was made of, not against what became of that later.
    let from = svn::log(&one, "b.txt", 0, 9).unwrap()[1].revision;
    run(&one, &exe, &["copy", "-q", &format!("b.txt@{from}"), "copy.txt"]); run(&one, &exe, &["commit", "-qm", "copied"]);
    let r = &svn::log(&one, "copy.txt", 0, 1).unwrap()[0]; assert_eq!(svn::revision_diff(&one, r.revision, &r.files[0].path, &r.files[0].old, "added").unwrap().old, "b\n");
    // A folder that was switched belongs to another branch, also for a file that is not here yet.
    run(&one, &exe, &["copy", "-q", "-m", "branch", &format!("{url}/trunk/src"), &format!("{url}/src2")]); run(&one, &exe, &["switch", "-q", "--ignore-ancestry", &format!("{url}/src2"), "src"]);
    run(t.path(), &exe, &["checkout", "-q", &format!("{url}/src2"), "three"]); let three = t.path().join("three"); put(&three, "가 나@.txt", "branch\n"); put(&three, "더.txt", "more\n"); svn::commit(&three, &s(&["가 나@.txt", "더.txt"]), "가지").unwrap();
    let see = |p: &str, k: &str| svn::incoming_diff(&one, p, k).unwrap().new;
    assert_eq!((see("src/가 나@.txt", "modified"), see("src/더.txt", "added")), ("branch\n".into(), "more\n".into()));
    fs::remove_file(one.join("b.txt")).unwrap(); assert_eq!(see("b.txt", "modified"), "b2\n");
}
#[test]
fn history_of_one_file_in_git() {
    let t = tempdir().unwrap(); let d = t.path();
    let g = |a: &[&str]| run(d, Path::new("git"), a);
    g(&["init", "-q"]); for (k, v) in [("user.name", "T"), ("user.email", "t@example.invalid"), ("commit.gpgsign", "false")] { g(&["config", k, v]) }
    fs::create_dir(d.join("가")).unwrap(); fs::write(d.join("가/a[1].txt"), "one\ntwo\nthree\n").unwrap(); g(&["add", "."]); g(&["commit", "-qm", "first"]);
    fs::write(d.join("b.txt"), "b").unwrap(); g(&["add", "."]); g(&["commit", "-qm", "other"]);
    g(&["mv", "가/a[1].txt", "가/c.txt"]); g(&["commit", "-qm", "moved"]);
    let titles = |p: &str| git::log(&d.join("가"), p, 0, 9).unwrap().into_iter().map(|c| c.title).collect::<Vec<_>>();
    assert_eq!(titles("가/c.txt"), ["moved", "first"]); assert_eq!(titles("b.txt"), ["other"]); assert_eq!(titles("가"), ["moved", "first"]);
    assert_eq!(git::log(&d.join("가"), "가/c.txt", 0, 9).unwrap().into_iter().map(|c| c.path).collect::<Vec<_>>(), ["가/c.txt", "가/a[1].txt"]);
}
