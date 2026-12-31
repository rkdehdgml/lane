use lane_core::git::*;
use std::{fs, path::Path, process::Command};
use tempfile::{TempDir, tempdir};

fn run(d: &Path, args: &[&str]) {
    let o = Command::new("git").args(args).current_dir(d).output().unwrap();
    assert!(o.status.success(), "{args:?} {}", String::from_utf8_lossy(&o.stderr));
}
/// A repository with a made-up author, away from the settings of the user.
fn repo() -> TempDir {
    let d = tempdir().unwrap();
    run(d.path(), &["init", "-q", "-b", "main"]);
    for (k, v) in [("user.name", "Tester"), ("user.email", "tester@example.invalid"), ("commit.gpgsign", "false"), ("core.hooksPath", "no-hooks"), ("core.autocrlf", "false")] { run(d.path(), &["config", k, v]) }
    d
}
fn put(d: &Path, name: &str, bytes: &[u8]) { let p = d.join(name); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, bytes).unwrap() }
fn kinds(d: &Path) -> Vec<(String, String)> { status(d).unwrap().changes.into_iter().map(|c| (c.kind, c.path)).collect() }
fn s(v: &[&str]) -> Vec<String> { v.iter().map(|s| s.to_string()).collect() }
fn pair(k: &str, p: &str) -> (String, String) { (k.into(), p.into()) }

#[test]
fn a_folder_without_a_repository() {
    let d = tempdir().unwrap();
    assert_eq!(status(d.path()).unwrap(), Status::default());
    assert!(log(d.path(), "", 0, 10).unwrap_err().contains("저장소가 아닌"));
    assert!(status(&d.path().join("none")).unwrap_err().contains("폴더를 찾을 수 없습니다"));
}

#[test]
fn from_the_first_commit_to_history() {
    let d = repo(); let p = d.path();
    put(p, "한글 폴더/가 나.txt", "하나\n".as_bytes()); put(p, "[a].txt", b"x\n"); put(p, "a.txt", b"other\n");
    assert_eq!(status(p).unwrap().branch, "main");
    assert_eq!(log(p, "", 0, 10).unwrap(), []);
    // A name full of pattern signs means only itself.
    commit(p, &s(&["[a].txt"]), "첫 커밋\n\n설명").unwrap();
    assert_eq!(kinds(p), [pair("untracked", "a.txt"), pair("untracked", "한글 폴더/가 나.txt")]);
    commit(p, &s(&["a.txt", "한글 폴더/가 나.txt"]), "둘째").unwrap();
    let l = log(p, "", 0, 10).unwrap();
    assert_eq!(l.iter().map(|c| &c.title[..]).collect::<Vec<_>>(), ["둘째", "첫 커밋"]);
    assert_eq!(log(p, "", 1, 1).unwrap()[0].title, "첫 커밋");
    assert_eq!(log(&p.join("한글 폴더"), "", 0, 10).unwrap().len(), 1);
    assert_eq!(commit_files(p, &l[1].id).unwrap(), [Change { path: "[a].txt".into(), old: "".into(), kind: "added".into() }]);
    assert_eq!(commit_diff(p, &l[0].id, "한글 폴더/가 나.txt", "").unwrap(), Sides { old: "".into(), new: "하나\n".into(), note: "".into() });
    assert!(commit_files(p, "--output=x").is_err());
}

#[test]
fn every_kind_of_change_and_a_subfolder() {
    let d = repo(); let p = d.path();
    for f in ["m.txt", "d.txt", "sub/r.txt", "sub/k.txt"] { put(p, f, format!("{f}\none\ntwo\nthree\n").as_bytes()) }
    commit(p, &s(&["m.txt", "d.txt", "sub/r.txt", "sub/k.txt"]), "base").unwrap();
    put(p, "m.txt", b"new\n"); fs::remove_file(p.join("d.txt")).unwrap(); run(p, &["mv", "sub/r.txt", "sub/r2.txt"]); put(p, "n.txt", b"n"); put(p, "sub/s.txt", b"s"); run(p, &["add", "sub/s.txt"]);
    assert_eq!(kinds(p), [pair("deleted", "d.txt"), pair("modified", "m.txt"), pair("untracked", "n.txt"), pair("renamed", "sub/r2.txt"), pair("added", "sub/s.txt")]);
    assert_eq!(kinds(&p.join("sub")), [pair("renamed", "sub/r2.txt"), pair("added", "sub/s.txt")]);
    assert_eq!(diff(p, "m.txt", "").unwrap().new, "new\n");
    assert_eq!(diff(p, "d.txt", "").unwrap().new, "");
    assert!(diff(p, "sub/r2.txt", "sub/r.txt").unwrap().note.contains("글자는 같습니다"));
    // Only what was chosen goes in; the staged file stays staged.
    commit(p, &s(&["d.txt", "sub/r2.txt", "sub/r.txt"]), "part").unwrap();
    assert_eq!(kinds(p), [pair("modified", "m.txt"), pair("untracked", "n.txt"), pair("added", "sub/s.txt")]);
    assert_eq!(commit_files(p, &log(p, "", 0, 1).unwrap()[0].id).unwrap().into_iter().map(|c| c.kind).collect::<Vec<_>>(), ["deleted", "renamed"]);
    restore(p, &s(&["m.txt", "sub/s.txt", "n.txt"])).unwrap();
    assert_eq!(kinds(p), [pair("untracked", "n.txt"), pair("untracked", "sub/s.txt")]);
    assert!(fs::read_to_string(p.join("m.txt")).unwrap().starts_with("m.txt"));
    assert_eq!(fs::read(p.join("sub/s.txt")).unwrap(), b"s");
}

#[test]
fn korean_encoding_binary_and_line_ends() {
    let d = repo(); let p = d.path();
    let kr = |s: &str| encoding_rs::EUC_KR.encode(s).0.into_owned();
    put(p, "k.jsp", &kr("가나\r\n")); put(p, "b.bin", b"a\0b"); put(p, "e.txt", b"a\nb\n");
    commit(p, &s(&["k.jsp", "b.bin", "e.txt"]), "base").unwrap();
    put(p, "k.jsp", &kr("가다\r\n")); put(p, "b.bin", b"a\0c"); put(p, "e.txt", b"a\r\nb\r\n");
    assert_eq!(diff(p, "k.jsp", "").unwrap(), Sides { old: "가나\n".into(), new: "가다\n".into(), note: "".into() });
    assert!(diff(p, "b.bin", "").unwrap().note.contains("텍스트가 아닌"));
    assert!(diff(p, "e.txt", "").unwrap().note.contains("줄바꿈"));
}

#[test]
fn refusals_leave_everything_as_it_was() {
    let d = repo(); let p = d.path();
    put(p, "a.txt", b"1\n"); commit(p, &s(&["a.txt"]), "base").unwrap();
    for bad in ["../x", "C:/x", "/x", ""] { assert!(diff(p, bad, "").is_err(), "{bad}"); assert!(restore(p, &s(&[bad])).is_err()); assert!(commit(p, &s(&[bad]), "m").is_err()) }
    assert!(commit(p, &s(&["a.txt"]), " ").unwrap_err().contains("메시지"));
    assert!(commit(p, &[], "m").unwrap_err().contains("고르세요"));
    // A hook that says no: the new file is untracked again.
    put(p, "no-hooks/pre-commit", b"#!/bin/sh\necho stopped >&2\nexit 1\n"); put(p, "n.txt", b"n");
    let before = kinds(p);
    assert!(commit(p, &s(&["n.txt"]), "m").unwrap_err().contains("stopped"));
    assert_eq!(kinds(p), before);
    fs::remove_dir_all(p.join("no-hooks")).unwrap(); fs::remove_file(p.join("n.txt")).unwrap();
    // A conflict
    run(p, &["checkout", "-q", "-b", "side"]); put(p, "a.txt", b"2\n"); commit(p, &s(&["a.txt"]), "side").unwrap();
    run(p, &["checkout", "-q", "main"]); put(p, "a.txt", b"3\n"); commit(p, &s(&["a.txt"]), "main").unwrap();
    assert!(!Command::new("git").args(["merge", "-q", "side"]).current_dir(p).output().unwrap().status.success());
    let st = status(p).unwrap();
    assert_eq!((&st.busy[..], &st.changes[0].kind[..]), ("병합", "conflict"));
    assert!(commit(p, &s(&["a.txt"]), "m").unwrap_err().contains("병합"));
}

#[test]
fn very_many_files() {
    let d = repo(); let p = d.path();
    let names: Vec<String> = (0..1500).map(|i| format!("a-rather-long-folder-name/and-another/file-number-{i:05}.txt")).collect();
    for n in &names { put(p, n, b"x") }
    commit(p, &names, "many").unwrap();
    assert_eq!(kinds(p), []);
}

fn out(d: &Path, args: &[&str]) -> String { String::from_utf8_lossy(&Command::new("git").args(args).current_dir(d).output().unwrap().stdout).trim_end().to_string() }
#[test]
fn a_file_taken_out_of_the_repository_stays_out() {
    let d = repo(); let p = d.path();
    put(p, "secret.txt", b"KEY=1\n"); put(p, "seen.txt", b"KEY=2\n"); put(p, "a.txt", b"1\n"); put(p, "b.txt", b"1\n");
    commit(p, &s(&["secret.txt", "seen.txt", "a.txt", "b.txt"]), "base").unwrap();
    put(p, ".gitignore", b"secret.txt\n"); run(p, &["rm", "-q", "--cached", "secret.txt", "seen.txt"]);
    // One is ignored, the other is not; Git names the second one twice.
    let k = kinds(p);
    assert_eq!(k.iter().filter(|c| c.0 == "dropped").map(|c| &c.1[..]).collect::<Vec<_>>(), ["secret.txt", "seen.txt"], "{k:?}");
    assert_eq!(k.iter().filter(|c| c.1 == "seen.txt").count(), 1);
    // Something else that is staged, and must not come along.
    put(p, "b.txt", b"staged\n"); run(p, &["add", "b.txt"]); put(p, "b.txt", b"later\n"); put(p, "a.txt", b"2\n");
    commit(p, &s(&["secret.txt", "seen.txt", "a.txt"]), "out").unwrap();
    assert_eq!(out(p, &["ls-tree", "-r", "--name-only", "HEAD"]), "a.txt\nb.txt");
    assert_eq!((out(p, &["show", "HEAD:b.txt"]), out(p, &["show", ":b.txt"]), fs::read(p.join("b.txt")).unwrap()), ("1".into(), "staged".into(), b"later\n".to_vec()));
    assert_eq!((fs::read(p.join("secret.txt")).unwrap(), fs::read(p.join("seen.txt")).unwrap()), (b"KEY=1\n".to_vec(), b"KEY=2\n".to_vec()));
    assert_eq!(out(p, &["status", "--porcelain"]), "MM b.txt\n?? .gitignore\n?? seen.txt");
    // Nothing is left to commit, and that is no success.
    assert!(commit(p, &s(&["a.txt"]), "again").unwrap_err().contains("커밋할 변경이 없습니다"));
}
#[test]
fn going_back_on_a_file_taken_out_keeps_its_text() {
    let d = repo(); let p = d.path();
    put(p, "x.txt", b"old\n"); commit(p, &s(&["x.txt"]), "base").unwrap();
    run(p, &["rm", "-q", "--cached", "x.txt"]); put(p, "x.txt", b"MY WORK\n");
    restore(p, &s(&["x.txt"])).unwrap();
    assert_eq!((fs::read(p.join("x.txt")).unwrap(), kinds(p)), (b"MY WORK\n".to_vec(), vec![pair("modified", "x.txt")]));
}
#[test]
fn a_name_that_changes_only_its_case() {
    let d = repo(); let p = d.path();
    put(p, "Case.txt", b"one\ntwo\n"); put(p, "Dir/In.txt", b"three\nfour\n"); put(p, "z.txt", b"1\n");
    commit(p, &s(&["Case.txt", "Dir/In.txt", "z.txt"]), "base").unwrap();
    run(p, &["mv", "Case.txt", "case.txt"]); run(p, &["mv", "Dir/In.txt", "Dir/in.txt"]); put(p, "z.txt", b"2\n");
    let all: Vec<String> = status(p).unwrap().changes.into_iter().flat_map(|c| [c.path, c.old]).filter(|n| !n.is_empty()).collect();
    commit(p, &all, "case").unwrap();
    assert_eq!(out(p, &["ls-tree", "-r", "--name-only", "HEAD"]), "Dir/in.txt\ncase.txt\nz.txt");
    assert_eq!(kinds(p), []);
}
#[test]
fn a_hook_that_refuses_leaves_the_index_as_it_was() {
    let d = repo(); let p = d.path();
    put(p, "a.txt", b"1\n"); put(p, "b.txt", b"1\n"); put(p, "c.txt", b"1\n"); commit(p, &s(&["a.txt", "b.txt", "c.txt"]), "base").unwrap();
    put(p, "a.txt", b"staged\n"); put(p, "b.txt", b"staged\n"); run(p, &["add", "a.txt", "b.txt"]); put(p, "a.txt", b"disk\n"); run(p, &["rm", "-q", "--cached", "c.txt"]); put(p, "n.txt", b"n");
    put(p, "no-hooks/pre-commit", b"#!/bin/sh\ngit diff --cached --name-only > seen.log\nexit 1\n");
    let before = out(p, &["ls-files", "-s"]);
    assert!(commit(p, &s(&["a.txt", "c.txt", "n.txt"]), "m").is_err());
    assert_eq!(out(p, &["ls-files", "-s"]), before);
    // The hook saw exactly what was chosen.
    assert_eq!(fs::read_to_string(p.join("seen.log")).unwrap(), "a.txt\nc.txt\nn.txt\n");
    assert!(fs::read_dir(p.join(".git")).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().starts_with("lane-")));
}
#[test]
fn what_a_hook_changed_is_told() {
    let d = repo(); let p = d.path();
    put(p, "a.txt", b"1\n"); put(p, "made.txt", b"1\n"); commit(p, &s(&["a.txt", "made.txt"]), "base").unwrap();
    put(p, "no-hooks/pre-commit", b"#!/bin/sh\necho formatted > a.txt\necho 2 > made.txt\ngit add a.txt made.txt\n"); put(p, "a.txt", b"2\n");
    let said = commit(p, &s(&["a.txt"]), "m").unwrap();
    assert!(said.contains("a.txt") && said.contains("made.txt"), "{said}");
    fs::remove_dir_all(p.join("no-hooks")).unwrap();
    assert_eq!((out(p, &["show", "HEAD:a.txt"]), kinds(p)), ("formatted".into(), vec![]));
}
#[test]
fn a_repository_inside_of_another() {
    let d = repo(); let p = d.path();
    put(p, "a.txt", b"1\n"); commit(p, &s(&["a.txt"]), "base").unwrap();
    let i = p.join("inner"); fs::create_dir(&i).unwrap(); run(&i, &["init", "-q", "-b", "main"]);
    for (k, v) in [("user.name", "Tester"), ("user.email", "tester@example.invalid"), ("commit.gpgsign", "false")] { run(&i, &["config", k, v]) }
    put(&i, "deep.txt", b"x\n");
    assert_eq!(kinds(p), [pair("untracked", "inner/")]);
    assert!(diff(p, "inner/", "").unwrap().note.contains("다른 Git 저장소"));
    assert!(commit(p, &s(&["inner/"]), "m").unwrap_err().contains("커밋이 하나도 없는"));
    assert_eq!(kinds(p), [pair("untracked", "inner/")]);
    commit(&i, &s(&["deep.txt"]), "deep").unwrap();
    commit(p, &s(&["inner/"]), "link").unwrap();
    assert!(out(p, &["ls-tree", "HEAD", "inner"]).starts_with("160000 commit"));
    assert_eq!(kinds(p), []);
}
#[test]
fn names_of_branches() {
    let d = repo(); let p = d.path();
    put(p, "a.txt", b"1\n"); commit(p, &s(&["a.txt"]), "base").unwrap(); create_branch(p, "one").unwrap(); create_branch(p, "two").unwrap();
    for bad in ["@", "HEAD", "@{-1}", "x@{y", "x.lock", "a//b", "a b", "-x", ".x", "x."] { assert!(create_branch(p, bad).unwrap_err().contains("쓸 수 없습니다"), "{bad}") }
    create_branch(p, "한글/기능-1").unwrap();
}
#[test]
fn a_second_working_folder_and_a_folder_in_place_of_a_file() {
    let d = repo(); let p = d.path();
    put(p, "x", b"1\n"); put(p, "k.txt", b"1\n"); commit(p, &s(&["x", "k.txt"]), "base").unwrap();
    let t = tempdir().unwrap(); let w = t.path().join("second"); run(p, &["worktree", "add", "-q", "-b", "other", w.to_str().unwrap()]);
    fs::remove_file(w.join("x")).unwrap(); put(&w, "x/in.txt", b"2\n"); put(&w, "k.txt", b"2\n"); run(&w, &["add", "k.txt"]);
    commit(&w, &s(&["x", "x/in.txt"]), "folder").unwrap();
    assert_eq!(out(&w, &["ls-tree", "-r", "--name-only", "HEAD"]), "k.txt\nx/in.txt");
    assert_eq!((out(&w, &["status", "--porcelain"]), kinds(p)), ("M  k.txt".into(), vec![]));
}

#[test]
fn a_commit_belongs_to_the_branch_that_went_through_it() {
    let d = repo(); let p = d.path();
    put(p, "a.txt", b"1"); commit(p, &s(&["a.txt"]), "one").unwrap();
    run(p, &["branch", "develop"]);
    put(p, "a.txt", b"2"); commit(p, &s(&["a.txt"]), "two").unwrap();
    run(p, &["branch", "feature/x"]);
    run(p, &["checkout", "-q", "develop"]); put(p, "b.txt", b"b"); commit(p, &s(&["b.txt"]), "side").unwrap();
    run(p, &["checkout", "-q", "main"]); run(p, &["merge", "-q", "--no-edit", "develop"]);
    let mut l: Vec<_> = log(p, "", 0, 10).unwrap().into_iter().map(|c| (c.title, c.branch)).collect(); l.sort();
    let of = |t: &str, b: &str| (t.to_string(), b.to_string());
    assert_eq!(l, [of("Merge branch 'develop'", "main"), of("one", "main"), of("side", "develop"), of("two", "main")]);
    assert_eq!(log(p, "", 3, 1).unwrap()[0].branch, "main");
}
