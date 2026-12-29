use encoding_rs::EUC_KR;
use lane_core::files::*;
use std::{fs, os::windows::fs::OpenOptionsExt, path::{Path, PathBuf}};
use tempfile::{TempDir, tempdir};

fn put(dir: &TempDir, name: &str, bytes: &[u8]) -> PathBuf {
    let p = dir.path().join(name);
    fs::write(&p, bytes).unwrap();
    p
}
fn kr(s: &str) -> Vec<u8> {
    let (b, _, bad) = EUC_KR.encode(s);
    assert!(!bad);
    b.into_owned()
}
fn utf16(s: &str, to: fn(u16) -> [u8; 2]) -> Vec<u8> { std::iter::once(0xFEFF).chain(s.encode_utf16()).flat_map(to).collect() }
fn names(dir: &Path) -> Vec<String> {
    let mut v: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    v.sort();
    v
}
/// Opens, changes the text, saves; returns the bytes on disk.
fn edit(p: &Path, change: impl Fn(&str) -> String) -> Vec<u8> {
    let mut t = read(p).unwrap();
    assert_eq!(t.read_only, "");
    t.text = change(&t.text);
    let stamp = save(&t).unwrap();
    let again = read(p).unwrap();
    assert_eq!((again.stamp, again.text), (stamp, t.text));
    fs::read(p).unwrap()
}

#[test]
fn lists_folders_first_and_hides_noise() {
    let d = tempdir().unwrap();
    for f in ["zeta", "Alpha", ".git", ".svn", "node_modules", "target", "src"] { fs::create_dir(d.path().join(f)).unwrap() }
    for f in ["b.txt", "A.txt", "가.txt", ".classpath"] { put(&d, f, b""); }
    let get = |all| list(d.path(), all).unwrap().into_iter().map(|e| e.name).collect::<Vec<_>>();
    assert_eq!(get(false), ["Alpha", "src", "zeta", ".classpath", "A.txt", "b.txt", "가.txt"]);
    assert_eq!(get(true), [".git", ".svn", "Alpha", "node_modules", "src", "target", "zeta", ".classpath", "A.txt", "b.txt", "가.txt"]);
    let first = &list(d.path(), false).unwrap()[0];
    assert!(first.dir && Path::new(&first.path) == d.path().join("Alpha"));
}

#[test]
fn list_errors() {
    let d = tempdir().unwrap();
    assert!(list(&d.path().join("none"), false).unwrap_err().contains("없는 경로"));
    let e = list(&put(&d, "a.txt", b""), false).unwrap_err();
    assert!(e.contains("폴더"), "{e}");
}

#[test]
fn paths_are_ordinary() {
    assert_eq!(plain(Path::new(r"\\?\C:\a/b")), Path::new(r"C:\a\b"));
    assert_eq!(plain(Path::new(r"\\?\UNC\srv\share\a")).to_str(), Some(r"\\srv\share\a"));
    assert_eq!(plain(Path::new("C:")).to_str(), Some(r"C:\"));
    let d = tempdir().unwrap();
    put(&d, "a.txt", b"x");
    let long = fs::canonicalize(d.path()).unwrap();
    assert!(long.to_str().unwrap().starts_with(r"\\?\"));
    let slashes = PathBuf::from(d.path().to_str().unwrap().replace('\\', "/"));
    for dir in [long, slashes] {
        let p = &list(&dir, false).unwrap()[0].path;
        assert!(!p.starts_with(r"\\?\") && !p.contains('/'), "{p}");
        assert_eq!(read(&dir.join("a.txt")).unwrap().path, *p);
    }
}

#[test]
fn detects_encodings() {
    let d = tempdir().unwrap();
    let ko = "회원 관리\n똠방각하 뷁\n";
    for (bytes, encoding, bom) in [
        (ko.as_bytes().to_vec(), "UTF-8", false),
        ([b"\xEF\xBB\xBF", ko.as_bytes()].concat(), "UTF-8", true),
        (kr(ko), "EUC-KR", false),
        (utf16(ko, u16::to_le_bytes), "UTF-16LE", true),
        (utf16(ko, u16::to_be_bytes), "UTF-16BE", true),
    ] {
        let p = put(&d, "a.txt", &bytes);
        let t = read(&p).unwrap();
        assert_eq!((t.text.as_str(), t.encoding.as_str(), t.bom, t.read_only.as_str(), t.eol.as_str()), (ko, encoding, bom, "", "\n"));
        // Saving without a change writes nothing and an edit keeps encoding and mark.
        assert_eq!(save(&t).unwrap(), t.stamp);
        assert_eq!(fs::read(&p).unwrap(), bytes);
        edit(&p, |s| s.to_string() + "추가\n");
        let t = read(&p).unwrap();
        assert_eq!((t.encoding.as_str(), t.bom), (encoding, bom));
        assert_eq!(edit(&p, |_| ko.into()), bytes);
    }
    let t = read(&put(&d, "e.txt", b"plain ascii")).unwrap();
    assert_eq!((t.encoding.as_str(), t.bom), ("UTF-8", false));
    let t = read(&put(&d, "0.txt", b"")).unwrap();
    assert_eq!((t.encoding.as_str(), t.text.as_str(), t.read_only.as_str()), ("UTF-8", "", ""));
}

#[test]
fn declaration_only_breaks_ties() {
    let enc = |b: &[u8]| decode(b).map(|d| (d.encoding, d.text.into_owned())).unwrap();
    // "카" in CP949 is C4 AB, which is also valid UTF-8.
    let tie = [b"<?xml version=\"1.0\" encoding=\"EUC-KR\"?><a>", &kr("카")[..], b"</a>"].concat();
    assert!(std::str::from_utf8(&tie).is_ok());
    assert!(enc(&tie).0 == "EUC-KR" && enc(&tie).1.contains('카'));
    let jsp = [b"<%@ page pageEncoding=\"MS949\" %>", &kr("카")[..]].concat();
    assert_eq!(enc(&jsp).0, "EUC-KR");
    // The bytes win over a wrong declaration.
    assert_eq!(enc("<%@ page pageEncoding=\"euc-kr\"%>회원".as_bytes()).0, "UTF-8");
    assert_eq!(enc(&[b"<?xml version='1.0' encoding='UTF-8'?>", &kr("회원")[..]].concat()).0, "EUC-KR");
    assert_eq!(enc(&[b"encoding=euc-kr ", &kr("카")[..]].concat()).0, "UTF-8");
}

#[test]
fn every_cp949_letter_survives() {
    let mut text = String::new();
    for a in 0x81..=0xFEu8 { for b in 0x41..=0xFEu8 {
        let pair = [a, b];
        let (s, bad) = EUC_KR.decode_without_bom_handling(&pair);
        if !bad { text += &s; text.push('\n') }
    } }
    assert!(text.chars().count() > 30_000);
    let d = tempdir().unwrap();
    let p = put(&d, "all.txt", &kr(&text));
    let t = read(&p).unwrap();
    assert!(t.read_only.is_empty() && t.text == text);
    assert_eq!(edit(&p, |s| format!("끝\n{s}")), kr(&format!("끝\n{text}")));
}

#[test]
fn damaged_text_is_read_only() {
    let d = tempdir().unwrap();
    let half = [&b"ok\n"[..], &"회원 관리 화면".as_bytes()[..9], b"\nx"].concat();
    for (bytes, encoding) in [
        (half, "UTF-8"),
        (b"a\ncaf\xE9 cr\xE8me".to_vec(), ""),
        (vec![0xFF, 0xFE, b'a', 0, 0x0A, 0, 0x00, 0xD8, b'b', 0], "UTF-16LE"),
        (vec![0xFF, 0xFE, b'a', 0, 0x0A, 0, b'b'], "UTF-16LE"),
        (b"\xEF\xBB\xBFa\n\xFF".to_vec(), "UTF-8"),
        (kr("회원\n").into_iter().chain([0xC8]).collect(), "EUC-KR"),
    ] {
        let p = put(&d, "a.txt", &bytes);
        let mut t = read(&p).unwrap();
        assert!(t.read_only.contains("2번째 줄"), "{}", t.read_only);
        if !encoding.is_empty() { assert_eq!(t.encoding, encoding) }
        t.text.push('x');
        assert!(save(&t).is_err());
        // Also when the caller forgets the flag.
        t.read_only.clear();
        assert!(save(&t).is_err());
        assert_eq!(fs::read(&p).unwrap(), bytes);
    }
}

#[test]
fn refuses_binary_big_folder_missing() {
    let d = tempdir().unwrap();
    assert!(read(&put(&d, "a.png", b"\x89PNG\r\n\x1a\n\0\0")).unwrap_err().contains("텍스트가 아닌"));
    assert!(read(&put(&d, "32.txt", b"\xFF\xFE\0\0a\0\0\0")).unwrap_err().contains("텍스트가 아닌"));
    assert!(read(d.path()).unwrap_err().contains("폴더"));
    assert!(read(&d.path().join("none.txt")).unwrap_err().contains("없는 경로"));
    let big = d.path().join("big.log");
    fs::File::create(&big).unwrap().set_len(MAX_SIZE + 1).unwrap();
    assert!(read(&big).unwrap_err().contains("50MB"));
}

#[test]
fn keeps_line_endings() {
    let d = tempdir().unwrap();
    let eol = |b: &[u8]| { let t = read(&put(&d, "e", b)).unwrap(); assert!(!t.text.contains('\r')); t.eol };
    assert_eq!([eol(b"a\r\nb\r\nc\n"), eol(b"a\nb\r\nc\n"), eol(b"a\n"), eol(b"one")], ["\r\n", "\n", "\n", "\r\n"]);
    assert_eq!(edit(&put(&d, "a", b"a\r\nb\r\n"), |s| s.replace('b', "b\nc")), b"a\r\nb\r\nc\r\n");
    assert_eq!(edit(&put(&d, "a", b"a\nb"), |s| s.replace('b', "b\nc")), b"a\nb\nc");
}

#[test]
fn mixed_endings_only_change_where_edited() {
    let d = tempdir().unwrap();
    let case = |old: &[u8], change: &dyn Fn(&str) -> String| edit(&put(&d, "m", old), change);
    let old = b"a\r\nb\nc\r\nd\r\re\r\nf";
    assert_eq!(case(old, &|s| s.replace('b', "B")), b"a\r\nB\nc\r\nd\r\re\r\nf");
    assert_eq!(case(old, &|s| format!("new\n{s}")), b"new\r\na\r\nb\nc\r\nd\r\re\r\nf");
    assert_eq!(case(old, &|s| s.replace("a\n", "")), b"b\nc\r\nd\r\re\r\nf");
    assert_eq!(case(old, &|s| s.to_string() + "\ng\n"), b"a\r\nb\nc\r\nd\r\re\r\nf\r\ng\r\n");
    // Two edits far apart with unchanged lines between them
    assert_eq!(case(old, &|s| s.replace('a', "a1\na2").replace('e', "e1\ne2")), b"a1\r\na2\r\nb\nc\r\nd\r\re1\r\ne2\r\nf");
    assert_eq!(case(old, &|_| String::new()), b"");
    assert_eq!(case(b"a\rb\rc", &|s| s.replace('b', "b\nx")), b"a\rb\rx\rc");
    // Asking for the other ending converts everything.
    let p = put(&d, "m", old);
    let mut t = read(&p).unwrap();
    t.eol = "\n".into();
    save(&t).unwrap();
    assert_eq!(fs::read(&p).unwrap(), b"a\nb\nc\nd\n\ne\nf");
}

#[test]
fn big_mixed_file_is_saved_quickly() {
    let d = tempdir().unwrap();
    let old: String = (0..200_000).map(|i| format!("line {i}{}", if i % 3 == 0 { "\n" } else { "\r\n" })).collect();
    let p = put(&d, "m", old.as_bytes());
    let start = std::time::Instant::now();
    assert_eq!(edit(&p, |s| s.replace("line 7\n", "").replace("line 199990\n", "x\n")), old.replace("line 7\r\n", "").replace("line 199990\r\n", "x\r\n").as_bytes());
    // Nothing in common: must end as well.
    edit(&p, |s| s.replace("line", "row"));
    assert!(start.elapsed().as_secs() < 20, "{:?}", start.elapsed());
}

#[test]
fn names_the_letter_that_does_not_fit() {
    let d = tempdir().unwrap();
    let bytes = kr("회원\r\n관리\r\n");
    let p = put(&d, "a.jsp", &bytes);
    let mut t = read(&p).unwrap();
    t.text = "회원\n관리\n가나😀다\n".into();
    let e = save(&t).unwrap_err();
    assert!(e.contains("3번째 줄") && e.contains('😀') && e.contains("U+1F600"), "{e}");
    assert_eq!(fs::read(&p).unwrap(), bytes);
    assert_eq!(names(d.path()), ["a.jsp"]);
}

#[test]
fn refuses_when_changed_or_gone() {
    let d = tempdir().unwrap();
    let p = put(&d, "a.txt", b"one");
    let mut t = read(&p).unwrap();
    t.text = "mine".into();
    // Same length, so only the content tells.
    fs::write(&p, "two").unwrap();
    assert!(save(&t).unwrap_err().contains("다른 프로그램이"));
    assert_eq!(fs::read(&p).unwrap(), b"two");
    fs::remove_file(&p).unwrap();
    assert!(save(&t).unwrap_err().contains("지워졌거나"));
    assert!(names(d.path()).is_empty());
}

#[test]
fn read_only_attribute() {
    let d = tempdir().unwrap();
    let p = put(&d, "a.txt", b"one");
    let mut t = read(&p).unwrap();
    let set = |on| { let mut m = fs::metadata(&p).unwrap().permissions(); m.set_readonly(on); fs::set_permissions(&p, m).unwrap() };
    set(true);
    assert!(read(&p).unwrap().read_only.contains("읽기 전용"));
    t.text = "two".into();
    assert!(save(&t).unwrap_err().contains("읽기 전용"));
    assert_eq!((fs::read(&p).unwrap(), names(d.path())), (b"one".to_vec(), vec!["a.txt".into()]));
    set(false);
    save(&t).unwrap();
}

#[test]
fn locked_file_leaves_nothing_behind() {
    let d = tempdir().unwrap();
    let p = put(&d, "a.txt", b"one");
    let mut t = read(&p).unwrap();
    t.text = "two".into();
    // Others may read but not replace it, as with a file open in Word or held by Tomcat.
    let hold = fs::OpenOptions::new().read(true).share_mode(1).open(&p).unwrap();
    let e = save(&t).unwrap_err();
    assert!(e.contains("사용 중"), "{e}");
    assert_eq!(names(d.path()), ["a.txt"]);
    drop(hold);
    let hold = fs::OpenOptions::new().read(true).share_mode(0).open(&p).unwrap();
    assert!(read(&p).unwrap_err().contains("사용 중"));
    drop(hold);
    save(&t).unwrap();
    assert_eq!((fs::read(&p).unwrap(), names(d.path())), (b"two".to_vec(), vec!["a.txt".into()]));
}

#[test]
fn only_one_of_many_savers_wins() {
    let d = tempdir().unwrap();
    let t = read(&put(&d, "a.txt", b"0")).unwrap();
    let won = std::thread::scope(|s| {
        let all: Vec<_> = (1..9).map(|i| { let mut t = t.clone(); t.text = format!("text {i}"); s.spawn(move || save(&t).is_ok()) }).collect();
        all.into_iter().map(|h| h.join().unwrap()).filter(|&ok| ok).count()
    });
    assert_eq!((won, names(d.path())), (1, vec!["a.txt".into()]));
}

#[test]
fn long_and_korean_paths() {
    let d = tempdir().unwrap();
    let mut dir = d.path().to_path_buf();
    for _ in 0..8 { dir.push("아주긴폴더이름".repeat(5)) }
    fs::create_dir_all(&dir).unwrap();
    let p = dir.join("한".repeat(200) + ".txt");
    fs::write(&p, "a").unwrap();
    assert_eq!(edit(&p, |_| "가".into()), "가".as_bytes());
    assert_eq!(list(&dir, false).unwrap()[0].path, p.to_str().unwrap());
}

#[test]
fn json_uses_the_names_the_window_expects() {
    let d = tempdir().unwrap();
    let v = serde_json::to_value(read(&put(&d, "a", b"x")).unwrap()).unwrap();
    assert!(v["readOnly"] == "" && v["stamp"].is_string());
}

#[test]
fn save_keeps_attributes_creation_time_and_streams() {
    use std::os::windows::fs::MetadataExt;
    let d = tempdir().unwrap();
    let p = put(&d, "a.txt", b"one\r\n");
    fs::write(format!("{}:note", p.display()), b"mine").unwrap();
    assert!(std::process::Command::new("attrib").arg("+H").arg(&p).status().unwrap().success());
    let old = fs::metadata(&p).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(50));
    assert_eq!(edit(&p, |t| t.replace("one", "two")), b"two\r\n");
    let new = fs::metadata(&p).unwrap();
    assert_eq!(new.creation_time(), old.creation_time());
    assert_eq!(new.file_attributes() & 2, 2, "still hidden");
    assert_eq!(fs::read(format!("{}:note", p.display())).unwrap(), b"mine");
    assert_eq!(names(d.path()), ["a.txt"]);
}

#[test]
fn makes_renames_and_removes_without_replacing() {
    let d = tempdir().unwrap(); let p = d.path();
    let f = create(p, "가/나/A.java", false, "class A {}").unwrap();
    assert_eq!(fs::read_to_string(&f).unwrap(), "class A {}");
    assert!(create(p, "가", true, "").unwrap_err().contains("이미 있는"));
    assert!(create(p, "가/나/a.JAVA", false, "").unwrap_err().contains("이미 있는"));
    for bad in ["", " ", "a?", "a:b", "../x", "x/..", "con", "nul.txt", "COM1.a", "end.", "end ", "a//b"] { assert!(create(p, bad, false, "").is_err(), "{bad}") }
    assert_eq!(names(p), ["가"]);
    put(&d, "b.txt", b"b");
    assert!(rename(&p.join("b.txt"), Path::new(&f)).unwrap_err().contains("이미 있는"));
    rename(&p.join("b.txt"), &p.join("B.txt")).unwrap();
    assert_eq!(names(p), ["B.txt", "가"]);
    assert!(rename(&p.join("가"), &p.join("가/다")).unwrap_err().contains("자기 안"));
    rename(&p.join("가"), &p.join("새/가")).unwrap();
    assert!(remove(&p.join("none")).unwrap_err().contains("없는"));
}

#[test]
fn a_declared_encoding_holds_for_a_file_with_english_letters_only() {
    let d = tempdir().unwrap();
    for (name, text) in [("a.jsp", "<%@ page pageEncoding=\"EUC-KR\" %>\n<p></p>"), ("a.xml", "<?xml version=\"1.0\" encoding=\"euc-kr\"?>\n<a/>")] {
        put(&d, name, text.as_bytes());
        let mut f = read(&d.path().join(name)).unwrap();
        assert_eq!((f.encoding.as_str(), f.read_only.as_str()), ("EUC-KR", ""), "{name}");
        f.text.push('한'); save(&f).unwrap();
        assert!(fs::read(d.path().join(name)).unwrap().ends_with(&[0xC7, 0xD1]), "{name}");
    }
    put(&d, "b.jsp", b"<%@ page pageEncoding=\"UTF-8\" %>");
    assert_eq!(read(&d.path().join("b.jsp")).unwrap().encoding, "UTF-8");
}
#[test]
fn a_new_name_never_leaves_its_folder_by_dots() {
    let d = tempdir().unwrap(); put(&d, "a.txt", b"a");
    for bad in ["../out.txt", "sub/../b.txt"] { assert!(rename(&d.path().join("a.txt"), &d.path().join(bad)).is_err(), "{bad}") }
    assert_eq!(names(d.path()), ["a.txt"]);
}
