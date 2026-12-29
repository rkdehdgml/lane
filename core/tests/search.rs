use lane_core::search::*;
use std::{fs, path::{Path, PathBuf}, sync::atomic::AtomicBool, time::{Duration, Instant}};
use tempfile::{TempDir, tempdir};

static GO: AtomicBool = AtomicBool::new(false);

fn tree(files: &[(&str, &[u8])]) -> TempDir {
    let d = tempdir().unwrap();
    for (name, bytes) in files {
        let p = d.path().join(name.replace('/', "\\"));
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, bytes).unwrap();
    }
    d
}
fn kr(s: &str) -> Vec<u8> { encoding_rs::EUC_KR.encode(s).0.into_owned() }
fn q(text: &str) -> Query { Query { text: text.into(), ..Default::default() } }
fn find(d: &TempDir, q: &Query) -> TextHits { text(d.path(), q, 1000, &GO).unwrap() }
fn count(d: &TempDir, q: &Query) -> usize { find(d, q).hits.len() }
/// The part of `text` that `from` and `to` name.
fn part(h: &TextHit) -> String { String::from_utf16(&h.text.encode_utf16().collect::<Vec<_>>()[h.from as usize..h.to as usize]).unwrap() }
fn found(d: &TempDir, text: &str) -> Vec<String> { files(d.path(), text, 100, &GO).unwrap().into_iter().map(|f| f.name).collect() }

#[test]
fn ranks_file_names() {
    let d = tree(&[("a/Member.java", b""), ("a/MemberVO.java", b""), ("b/EgovMemberManageController.java", b""), ("b/xMember.txt", b""), ("c/EgovMberManageController.java", b""), ("c/egov_mber_mng.xml", b""), ("c/other.xml", b"")]);
    assert_eq!(found(&d, "member"), ["Member.java", "MemberVO.java", "xMember.txt", "EgovMemberManageController.java"]);
    assert_eq!(found(&d, "MEMBER.JAVA")[0], "Member.java");
    // MemberManage fits as well: M-b-r and M-n-g with gaps
    assert_eq!(found(&d, "MbrMng"), ["egov_mber_mng.xml", "EgovMberManageController.java", "EgovMemberManageController.java"]);
    assert_eq!(found(&d, "EMMC"), ["EgovMberManageController.java", "EgovMemberManageController.java"]);
    assert_eq!(found(&d, "MngMbr"), [""; 0]);
    assert_eq!(found(&d, "  "), [""; 0]);
    let hit = &files(d.path(), "other", 5, &GO).unwrap()[0];
    assert_eq!((hit.folder.as_str(), Path::new(&hit.path)), ("c", d.path().join("c").join("other.xml").as_path()));
    assert_eq!(files(d.path(), "m", 2, &GO).unwrap().len(), 2);
}

#[test]
fn camel_backtracks() {
    // The first M cannot lead to "Mng", nor the first b in "Mbabr" to a direct "br".
    let d = tree(&[("MapMemberManager.java", b"")]);
    assert_eq!(found(&d, "MemMng").len(), 1);
    assert_eq!(found(&d, "MMbrMgr").len(), 1);
    assert_eq!(found(&d, "MMbrMgrX").len(), 0);
}

#[test]
fn skips_what_is_not_source() {
    let d = tree(&[(".git/x.txt", b"word"), (".svn/x.txt", b"word"), ("node_modules/x.txt", b"word"), ("target/classes/x.txt", b"word"), ("m/target/x.txt", b"word"), ("bin/x.txt", b"word"),
        ("src/main/java/egov/target/x.txt", b"word"), (".settings/x.txt", b"word"), ("nul.txt", b"word\0"), ("a.png", b"word"), (".gitignore", b"*.txt")]);
    let folders = |v: Vec<String>| v.iter().map(|p| Path::new(p).strip_prefix(d.path()).unwrap().to_str().unwrap().to_string()).collect::<Vec<_>>();
    let want = [r".settings\x.txt", r"src\main\java\egov\target\x.txt"];
    assert_eq!(folders(find(&d, &q("word")).hits.into_iter().map(|h| h.path).collect()), want);
    assert_eq!(folders(files(d.path(), "x.txt", 9, &GO).unwrap().into_iter().map(|h| h.path).collect()), want);
    // A folder with such a name opened on purpose is searched.
    assert_eq!(text(&d.path().join("target"), &q("word"), 9, &GO).unwrap().hits.len(), 1);
}

#[test]
fn finds_korean_in_every_encoding() {
    let s = "첫 줄\r\n😀 회원 관리 회원\r\n";
    let u16: Vec<u8> = std::iter::once(0xFEFF).chain(s.encode_utf16()).flat_map(u16::to_le_bytes).collect();
    let d = tree(&[("a.txt", s.as_bytes()), ("b.txt", &kr(&s.replace('😀', "ab"))), ("c.txt", &u16)]);
    let r = find(&d, &q("회원"));
    assert_eq!((r.files, r.more), (3, false));
    assert_eq!(r.hits.iter().map(|h| (h.line, h.from, h.to)).collect::<Vec<_>>(), [(2, 3, 5), (2, 9, 11)].repeat(3));
    assert!(r.hits.iter().all(|h| part(h) == "회원"));
    assert_eq!(r.hits[0].text, "😀 회원 관리 회원");
}

#[test]
fn options() {
    let d = tree(&[("a.java", b"int userId; // userid\nUserIdGenerator x;\n#{userId} a.b axb"), ("b.xml", b"userId")]);
    let base = q("userId");
    assert_eq!(count(&d, &base), 5);
    assert_eq!(count(&d, &Query { case: true, ..base.clone() }), 3);
    assert_eq!(count(&d, &Query { word: true, ..base.clone() }), 4);
    assert_eq!(count(&d, &Query { word: true, text: "#{userId}".into(), ..base.clone() }), 1);
    assert_eq!(count(&d, &q("a.b")), 1);
    assert_eq!(count(&d, &Query { regex: true, ..q("a.b") }), 2);
    assert_eq!(count(&d, &Query { regex: true, word: true, ..q("user|userId") }), 4);
    assert_eq!(count(&d, &Query { regex: true, case: true, ..q("^UserId.*;$") }), 1);
    // No match across lines, no empty matches
    assert_eq!(count(&d, &Query { regex: true, ..q(r";\s+U") }), 0);
    assert_eq!(count(&d, &Query { regex: true, ..q("z*") }), 0);
    for (files, n) in [("*.java", 4), ("*.java, *.xml", 5), (" *.JSP ;*.XML", 1), (".xml", 1), ("b.*", 1), ("?.java", 4), ("java", 0), (" , ", 5)] {
        assert_eq!(count(&d, &Query { files: files.into(), ..base.clone() }), n, "{files}");
    }
    assert_eq!(find(&d, &q("")), TextHits { hits: vec![], files: 0, more: false });
}

#[test]
fn file_pattern_with_folder() {
    let d = tree(&[("src/a/x.xml", b"w"), ("src/b/x.xml", b"w"), ("x.xml", b"w")]);
    for (files, n) in [("a/*.xml", 1), (r"src\**.xml", 2), ("x.xml", 3)] { assert_eq!(count(&d, &Query { files: files.into(), ..q("w") }), n, "{files}") }
}

#[test]
fn errors_are_korean() {
    let d = tree(&[]);
    for bad in ["(", "a)(b", "[a", "(?=x)", r"(a)\1", "*"] {
        for word in [false, true] {
            let e = text(d.path(), &Query { regex: true, word, ..q(bad) }, 9, &GO).unwrap_err();
            assert!(e.starts_with("정규식이 올바르지 않습니다"), "{bad}: {e}");
        }
    }
    let none = d.path().join("none");
    assert!(text(&none, &q("a"), 9, &GO).unwrap_err().contains("폴더가 없습니다"));
    assert!(files(&none, "a", 9, &GO).unwrap_err().contains("폴더가 없습니다"));
}

#[test]
fn same_first_hits_whatever_the_limit() {
    let all: Vec<(String, Vec<u8>)> = (0..400).map(|i| (format!("d{}/f{i}.txt", i % 7), format!("no\n{}", "hit hit\n".repeat(i % 5)).into_bytes())).collect();
    let d = tree(&all.iter().map(|(n, b)| (n.as_str(), b.as_slice())).collect::<Vec<_>>());
    let full = text(d.path(), &q("hit"), 100_000, &GO).unwrap();
    assert_eq!((full.hits.len(), full.files, full.more), (1600, 320, false));
    assert!(full.hits.is_sorted_by_key(|h| (h.path.clone(), h.line, h.from)));
    for max in [1, 7, 500, 1599, 1600] {
        for _ in 0..5 {
            let r = text(d.path(), &q("hit"), max, &GO).unwrap();
            assert!(r.hits == full.hits[..max] && r.more == (max < 1600), "{max}");
            let mut paths: Vec<_> = r.hits.iter().map(|h| &h.path).collect();
            paths.dedup();
            assert_eq!(paths.len(), r.files as usize);
        }
    }
}

#[test]
fn long_lines_are_cut_around_the_hit() {
    let line = |a: usize, b: usize| format!("{}찾기{}", "😀".repeat(a), "나".repeat(b));
    let d = tree(&[("a", line(1000, 1000).as_bytes()), ("b", line(1000, 3).as_bytes()), ("c", line(3, 1000).as_bytes()), ("d", line(5, 5).as_bytes())]);
    let r = find(&d, &q("찾기"));
    assert_eq!(r.hits.iter().map(|h| (h.text.chars().count(), h.from)).collect::<Vec<_>>(), [(400, 200), (400, 790), (400, 6), (12, 10)]);
    assert!(r.hits.iter().all(|h| part(h) == "찾기"));
    // A hit longer than the window ends with it.
    let h = &find(&d, &Query { regex: true, ..q("찾.*") }).hits[0];
    assert_eq!((h.text.chars().count(), h.from, h.to), (400, 200, 500));
}

#[test]
fn minified_file_is_quick() {
    let d = tree(&[("min.js", "var abc=1;".repeat(2_000_000).as_bytes())]);
    let start = Instant::now();
    let r = text(d.path(), &q("abc"), 2000, &GO).unwrap();
    assert!(r.hits.len() == 2000 && r.more && r.hits.iter().all(|h| h.text.len() <= 400 && part(h) == "abc"));
    assert!(start.elapsed() < Duration::from_secs(5), "{:?}", start.elapsed());
}

#[test]
fn stops_when_told() {
    let files_: Vec<(String, Vec<u8>)> = (0..100).map(|i| (format!("f{i}.txt"), "word \n".repeat(100_000).into_bytes())).collect();
    let d = tree(&files_.iter().map(|(n, b)| (n.as_str(), b.as_slice())).collect::<Vec<_>>());
    let stopped = AtomicBool::new(true);
    assert!(files(d.path(), "f", 9, &stopped).unwrap().is_empty());
    let r = text(d.path(), &q("word"), 9, &stopped).unwrap();
    assert!(r.hits.is_empty() && r.more);

    let stop = AtomicBool::new(false);
    std::thread::scope(|s| {
        // No hit, so that only `stop` can end it early
        let run = s.spawn(|| { let r = text(d.path(), &Query { regex: true, ..q("w.r.x|nothing") }, usize::MAX - 1, &stop); (r, Instant::now()) });
        std::thread::sleep(Duration::from_millis(30));
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        let told = Instant::now();
        let (r, end) = run.join().unwrap();
        assert!(r.unwrap().more);
        assert!(end.saturating_duration_since(told) < Duration::from_millis(500));
    });
}

/// The sample project: LANE_SAMPLE, or the one beside this folder.
fn board() -> PathBuf { std::env::var_os("LANE_SAMPLE").map_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("../../project/any4/board"), PathBuf::from) }

/// cargo test --release -p lane-core --test search -- --ignored --nocapture
#[test]
#[ignore = "needs the sample project"]
fn timing() {
    let root = &board();
    let time = |what: &str, run: &dyn Fn() -> String| {
        let start = Instant::now();
        let first = run();
        let cold = start.elapsed();
        let mut t: Vec<_> = (0..20).map(|_| { let s = Instant::now(); run(); s.elapsed() }).collect();
        t.sort();
        println!("{what}: {first}; first {cold:?}, then median {:?}, worst {:?}", t[10], t[19]);
    };
    for name in ["MbrMng", "controller", "e"] { time(&format!("files {name}"), &|| format!("{} hits", files(root, name, 200, &GO).unwrap().len())) }
    for (word, regex, max) in [("egov", false, 1000), ("egov", false, 1_000_000), ("회원", false, 1_000_000), ("no such text", false, 1000), (r"select\s+\w+", true, 1_000_000)] {
        time(&format!("text {word} max {max}"), &|| { let r = text(root, &Query { regex, ..q(word) }, max, &GO).unwrap(); format!("{} hits in {} files, more {}", r.hits.len(), r.files, r.more) });
    }
}

/// Reads every file of the sample (never saves there) and checks that a copy survives an edit and its undoing byte for byte.
#[test]
#[ignore = "needs the sample project"]
fn sample_files_survive() {
    use lane_core::files::{list, read, save};
    let tmp = tempdir().unwrap();
    let (mut dirs, mut ok, mut refused, mut locked) = (vec![board()], 0, vec![], vec![]);
    while let Some(dir) = dirs.pop() {
        for e in list(&dir, false).unwrap() {
            if e.dir { dirs.push(e.path.into()); continue }
            let copy = tmp.path().join("copy");
            let bytes = fs::read(&e.path).unwrap();
            fs::write(&copy, &bytes).unwrap();
            let Ok(mut t) = read(&copy) else { refused.push(e.name); continue };
            if !t.read_only.is_empty() { locked.push((e.path, t.read_only)); continue }
            let text = t.text.clone();
            t.text = format!("x\n{text}\ny");
            t.stamp = save(&t).unwrap_or_else(|m| panic!("{}: {m}", e.path));
            t.text = text;
            save(&t).unwrap();
            assert!(fs::read(&copy).unwrap() == bytes, "{}", e.path);
            ok += 1;
        }
    }
    let mut kinds = std::collections::BTreeMap::new();
    for n in &refused { *kinds.entry(n.rsplit('.').next().unwrap()).or_insert(0) += 1 }
    println!("{ok} survived; not text: {kinds:?}; read only: {locked:?}");
}

#[test]
fn small_letters_with_gaps_come_last() {
    let d = tree(&[("EgovMberManageController.java", b""), ("mbrmng.txt", b""), ("Number.java", b"")]);
    assert_eq!(found(&d, "mbrmng"), ["mbrmng.txt", "EgovMberManageController.java"]);
    assert_eq!(found(&d, "mbrq"), Vec::<String>::new());
}
