use lane_core::{perf, search::Query, setup::*};
use std::{collections::HashMap, fs, io::{BufRead, BufReader, Read, Write}, net::{TcpListener, TcpStream}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::{LazyLock, atomic::AtomicBool}, time::{Duration, Instant}};
use tempfile::{TempDir, tempdir};

/// Folders of the tests: Lane's own data must never be the real one.
static DATA: LazyLock<TempDir> = LazyLock::new(|| {
    let d = tempdir().unwrap();
    // SAFETY: every test comes here before it does anything else.
    unsafe { std::env::set_var("LANE_DATA", d.path()); std::env::set_var("LANE_RUNTIME", lab().join("lane/runtime")); }
    d
});
fn lab() -> PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2).unwrap().to_path_buf() }
fn jdk() -> PathBuf { lab().join("tools/jdk-17.0.21.1+2") }
fn s(p: &Path) -> String { p.to_string_lossy().into_owned() }
fn new(d: &Path, kind: &str, name: &str) -> NewProject { NewProject { kind: kind.into(), name: name.into(), dir: s(&d.join(name)), build: "none".into(), java: 17, runtime: "none".into(), manager: "npm".into(), version: "5.0".into(), ..Default::default() } }
/// Runs to the end and gives everything it wrote.
fn run(c: &mut Command) -> String {
    let o = c.stdin(Stdio::null()).env("PYTHONUTF8", "1").output().unwrap_or_else(|e| panic!("{c:?}: {e}"));
    let t = format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr));
    assert!(o.status.success(), "{c:?}\n{t}");
    t
}
fn all(dir: &Path, end: &str) -> Vec<PathBuf> { fs::read_dir(dir).unwrap().flatten().flat_map(|e| if e.path().is_dir() { all(&e.path(), end) } else if s(&e.path()).ends_with(end) { vec![e.path()] } else { vec![] }).collect() }
fn javac(root: &Path, src: &str, out: &str, libs: &str) { run(Command::new(jdk().join("bin/javac.exe")).current_dir(root).args(["--release", "17", "-Xlint:all", "-Werror", "-encoding", "UTF-8", "-d", out, "-cp", if libs.is_empty() { "." } else { libs }]).args(all(&root.join(src), ".java"))); }
fn port() -> u16 { TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port() }
struct Kill(Child);
impl Drop for Kill { fn drop(&mut self) { let _ = self.0.kill(); let _ = self.0.wait(); } }
fn get(port: u16, path: &str) -> String {
    let end = Instant::now() + Duration::from_secs(60);
    let mut b = String::new();
    while Instant::now() < end {
        b.clear();
        if let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) { let _ = write!(c, "GET {path} HTTP/1.0\r\nHost: localhost\r\n\r\n"); let _ = c.read_to_string(&mut b); if b.contains(" 200") { return b } }
        std::thread::sleep(Duration::from_millis(200));
    }
    panic!("no answer for {path}: {b}")
}
fn tomcat(root: &Path, classes: PathBuf, jars: Vec<String>, path: &str) -> String {
    use lane_core::tomcat::{Plan, prepare};
    let port = port();
    let r = prepare(root, &Plan { home: s(&lab().join("tools/apache-tomcat-10.1.63")), port, context: "/t".into(), webapp: s(&root.join("src/main/webapp")), classes: vec![s(&classes)], jars, jdk: s(&jdk()) }).unwrap();
    let _t = Kill(Command::new(jdk().join("bin/java.exe")).args(&r.vm_args).arg("-cp").arg(r.class_path.join(";")).arg(&r.main).arg("start").stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap());
    get(port, path)
}

#[test]
fn nothing_is_written_over() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    fs::create_dir(d.path().join("a")).unwrap(); fs::write(d.path().join("a/x"), "mine").unwrap(); fs::write(d.path().join("b"), "mine").unwrap();
    for n in ["a", "b"] { assert!(create(&new(d.path(), "java", n)).unwrap_err().contains("이미 있는")) }
    assert_eq!((fs::read_to_string(d.path().join("a/x")).unwrap(), fs::read_to_string(d.path().join("b")).unwrap()), ("mine".into(), "mine".into()));
    for n in ["", "a?b", "con", "a."] { assert!(create(&new(d.path(), "java", n)).is_err(), "{n}") }
    assert!(create(&NewProject { dir: "rel".into(), ..new(d.path(), "java", "c") }).unwrap_err().contains("드라이브"));
    assert!(create(&new(d.path(), "what", "c")).is_err());
    let e = create(&new(d.path(), "any", "빈 것")).unwrap();
    assert_eq!((fs::read_dir(&e.path).unwrap().count(), e.open.as_str()), (0, ""));
    assert_eq!(fs::read_dir(d.path()).unwrap().count(), 3, "no half project is left");
}
#[test]
fn plain_java_compiles_and_runs() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let c = create(&new(d.path(), "java", "내 & 것")).unwrap();
    let p = Path::new(&c.path);
    javac(p, "src", "bin", "");
    let out = run(Command::new(jdk().join("bin/java.exe")).current_dir(p).args(["-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-cp", "bin", "com.example.app.App"]));
    assert!(!out.is_empty());
    assert!(fs::read_to_string(p.join(".project")).unwrap().contains("내 &amp; 것"));
    assert!(Path::new(&c.open).is_file());
    let f = look(p);
    assert_eq!((f.kinds, f.run.as_str(), f.project), (vec!["Java".to_string()], "Java Application", true));
}
#[test]
fn a_dynamic_web_project_answers_on_tomcat() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let home = s(&lab().join("tools/apache-tomcat-10.1.63"));
    let wrong = NewProject { runtime: "9.0".into(), tomcat: home.clone(), ..new(d.path(), "web", "w") };
    assert!(create(&wrong).unwrap_err().contains("10.1"));
    let c = create(&NewProject { runtime: "10.1".into(), tomcat: home, ..new(d.path(), "web", "가게") }).unwrap();
    let p = Path::new(&c.path);
    javac(p, "src/main/java", "build/classes", "lib/servlet-api.jar;lib/jsp-api.jar");
    assert!(tomcat(p, p.join("build/classes"), vec![], "/t/hello").contains("안녕하세요"));
    assert!(tomcat(p, p.join("build/classes"), vec![], "/t/").contains("<h1>가게</h1>"));
    let f = look(p);
    assert!(f.run == "Run on Server" && f.kinds.contains(&"JSP".into()), "{f:?}");
    // Without a Tomcat there is no servlet that could not be compiled.
    let c = create(&new(d.path(), "web", "bare")).unwrap();
    javac(Path::new(&c.path), "src/main/java", "build/classes", "");
    assert!(all(Path::new(&c.path), "Servlet.java").is_empty());
}
#[test]
fn node_and_python_run() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let c = create(&NewProject { template: "node".into(), ..new(d.path(), "ts", "노드 앱") }).unwrap();
    let node = facts(&[]).node; let npm = facts(&[]).npm;
    assert!(!node.is_empty() && !npm.is_empty(), "this computer has Node.js");
    assert!(run(Command::new(&npm).current_dir(&c.path).args(["test"]).env("npm_config_offline", "true").env("npm_config_cache", d.path().join("npm"))).contains("pass 1"));
    let at = port();
    let mut k = Kill(Command::new(&node).arg("src/server.js").current_dir(&c.path).env("PORT", at.to_string()).stdout(Stdio::piped()).spawn().unwrap());
    let mut line = String::new(); BufReader::new(k.0.stdout.take().unwrap()).read_line(&mut line).unwrap();
    assert!(get(at, "/?name=%EB%82%98").contains("안녕하세요, 나"));
    assert!(look(Path::new(&c.path)).run.starts_with("npm 스크립트"));
    let c = create(&NewProject { template: "own".into(), manager: "pnpm".into(), ..new(d.path(), "ts", "own") }).unwrap();
    assert!(c.next == "pnpm start" && run(Command::new(&node).arg("src/index.js").current_dir(&c.path)).contains("own: 준비"));
    for (t, open) in [("react", "App.tsx"), ("vue", "App.vue")] {
        let c = create(&NewProject { template: t.into(), ..new(d.path(), "ts", t) }).unwrap();
        for f in ["package.json", "tsconfig.json"] { serde_json::from_str::<serde_json::Value>(&fs::read_to_string(Path::new(&c.path).join(f)).unwrap()).unwrap(); }
        assert!(c.open.ends_with(open) && c.next == "npm install" && look(Path::new(&c.path)).kinds.iter().any(|k| k.eq_ignore_ascii_case(t)));
    }
    let c = create(&NewProject { venv: true, ..new(d.path(), "py", "파이썬") }).unwrap();
    let p = Path::new(&c.path);
    assert!(c.next.starts_with(".venv"), "{c:?}");
    assert!(run(Command::new(p.join(".venv/Scripts/python.exe")).arg("main.py").current_dir(p)).contains("안녕하세요, 파이썬"));
    assert!(run(Command::new(p.join(".venv/Scripts/python.exe")).args(["-m", "unittest"]).current_dir(p)).contains("OK"));
}
/// A Gradle that this computer already has, with a new home and only reading what was once loaded.
fn gradlew(root: &Path, args: &[&str]) -> Option<String> {
    let user = PathBuf::from(std::env::var("USERPROFILE").unwrap()).join(".gradle");
    let bat = all_dirs(&user.join("wrapper/dists"), 3).into_iter().find(|d| d.join("bin/gradle.bat").is_file())?;
    let home = tempdir().unwrap();
    Some(run(Command::new(root.join("gradlew.bat")).current_dir(root).args(["--offline", "--no-daemon", "--console=plain"]).args(args).env("GRADLE_HOME", bat).env("GRADLE_USER_HOME", home.path()).env("GRADLE_RO_DEP_CACHE", user.join("caches")).env("JAVA_HOME", jdk())))
}
fn all_dirs(d: &Path, deep: u32) -> Vec<PathBuf> { let here: Vec<_> = fs::read_dir(d).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect(); if deep == 1 { here } else { here.iter().flat_map(|p| all_dirs(p, deep - 1)).collect() } }
fn swap(f: PathBuf, a: &str, b: &str) { let t = fs::read_to_string(&f).unwrap(); assert!(t.contains(a), "{a} in {}", f.display()); fs::write(f, t.replace(a, b)).unwrap() }
#[test]
fn spring_boot_with_gradle_tests_itself() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let c = create(&NewProject { build: "gradle".into(), ..new(d.path(), "spring", "부트 my-app") }).unwrap();
    let p = Path::new(&c.path);
    // Only 4.2.0 is in the cache of this computer, and nothing may be loaded here.
    swap(p.join("build.gradle"), "4.2.1", "4.2.0");
    let Some(out) = gradlew(p, &["test", "bootJar"]) else { panic!("no Gradle on this computer") };
    assert!(out.contains("BUILD SUCCESSFUL"), "{out}");
    assert!(fs::read_to_string(&all(&p.join("build/test-results/test"), ".xml")[0]).unwrap().contains("tests=\"1\" skipped=\"0\" failures=\"0\" errors=\"0\""));
    let (jar, at) = (all(&p.join("build/libs"), ".jar").remove(0), port());
    let _k = Kill(Command::new(jdk().join("bin/java.exe")).arg("-jar").arg(jar).arg(format!("--server.port={at}")).stdout(Stdio::null()).spawn().unwrap());
    assert!(get(at, "/hello").contains("안녕하세요, Lane"));
}
#[test]
fn java_with_gradle_tests_itself() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    for (kind, template, name) in [("java", "", "앱"), ("mvn", "library", "lib")] {
        let c = create(&NewProject { build: "gradle".into(), template: template.into(), ..new(d.path(), kind, name) }).unwrap();
        // The cache of this computer has a newer part of JUnit than JUnit itself asks for.
        let build = Path::new(&c.path).join("build.gradle");
        fs::write(&build, fs::read_to_string(&build).unwrap() + "\nconfigurations.configureEach { resolutionStrategy.force 'org.jspecify:jspecify:1.0.1' }\n").unwrap();
        let out = gradlew(Path::new(&c.path), if name == "lib" { &["build"] } else { &["test", "run"] }).expect("no Gradle on this computer");
        assert!(out.contains("BUILD SUCCESSFUL"), "{out}");
        assert_eq!(all(&Path::new(&c.path).join("build/test-results/test"), ".xml").len(), 1);
    }
}
/// The Maven that lies in the Java analysis, reading only what the lab has.
fn maven(root: &Path, args: &[&str]) -> String {
    static JARS: LazyLock<TempDir> = LazyLock::new(|| {
        let d = tempdir().unwrap();
        let j = fs::read_dir(lab().join("lane/runtime/jdtls/plugins")).unwrap().flatten().map(|e| e.path()).find(|p| s(p).contains("org.eclipse.m2e.maven.runtime_")).unwrap();
        run(Command::new(jdk().join("bin/jar.exe")).current_dir(d.path()).arg("xf").arg(j));
        d
    });
    let plugins = fs::read_dir(lab().join("lane/runtime/jdtls/plugins")).unwrap().flatten().map(|e| e.path()).filter(|p| ["slf4j.api_", "org.apache.commons.c", "org.apache.commons.lang3", "inject", "guava", "jakarta.annotation"].iter().any(|n| s(p).contains(n)));
    let cp = all(JARS.path(), ".jar").into_iter().chain(plugins).map(|p| s(&p)).chain([s(JARS.path())]).collect::<Vec<_>>().join(";");
    run(Command::new(jdk().join("bin/java.exe")).current_dir(root).env("JAVA_HOME", jdk()).arg(format!("-Dmaven.multiModuleProjectDirectory={}", root.display())).arg(format!("-Dmaven.home={}", JARS.path().display())).arg("-cp").arg(cp).args(["-Daether.enhancedLocalRepository.trackingFilename=none.tracked", "org.apache.maven.cli.MavenCli", "-o", "-B", &format!("-Dmaven.repo.local={}", lab().join("home-egov/.m2/repository").display())]).args(args))
}
#[test]
fn egov_web_builds_and_answers() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let c = create(&NewProject { template: "web".into(), ..new(d.path(), "egov", "egov-app") }).unwrap();
    assert!(c.notes[0].contains("공식 템플릿이 아니라"));
    let p = Path::new(&c.path);
    maven(p, &["package"]);
    let out = all_dirs(&p.join("target"), 1).into_iter().find(|d| d.join("WEB-INF/lib").is_dir()).unwrap();
    let jars = all(&out.join("WEB-INF/lib"), ".jar").iter().map(|j| s(j)).collect();
    assert!(tomcat(p, p.join("target/classes"), jars, "/t/hello.do?name=%3Cb%3E").contains("안녕하세요, &lt;b&gt;"));
    assert!(look(p).kinds.starts_with(&["전자정부프레임워크".into()]));
}
#[test]
fn java_with_maven_builds() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let c = create(&NewProject { template: "quickstart".into(), ..new(d.path(), "mvn", "quick") }).unwrap();
    // The lab has the parts of JUnit, but not the package that names them all.
    swap(Path::new(&c.path).join("pom.xml"), "<artifactId>junit-jupiter</artifactId>", "<artifactId>junit-jupiter-api</artifactId>");
    let out = maven(Path::new(&c.path), &["test"]);
    assert!(out.contains("Tests run: 1, Failures: 0"), "{out}");
}
/// Every other pom is at least well formed and names what the kind needs.
#[test]
fn every_kind_is_made() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let mut n = 0;
    let mut make = |p: NewProject| { n += 1; let name = format!("p{n}"); create(&NewProject { dir: s(&d.path().join(&name)), name, ..p }).unwrap() };
    for v in ["5.0", "4.3"] { for t in ["web", "boot", "batch"] {
        let c = make(NewProject { template: t.into(), version: v.into(), ..new(d.path(), "egov", "x") });
        let pom = fs::read_to_string(Path::new(&c.path).join("pom.xml")).unwrap();
        assert!(pom.contains(if v == "4.3" { "org.egovframe.rte." } else { "egovframe-rte-" }) && Path::new(&c.open).is_file());
        assert_eq!(all(Path::new(&c.path), ".java").iter().any(|f| fs::read_to_string(f).unwrap().contains("javax.")), v == "4.3" && t != "batch");
    } }
    for (k, t, b) in [("spring", "", "maven"), ("mvn", "webapp", ""), ("mvn", "application", "")] { assert!(!make(NewProject { template: t.into(), build: b.into(), ..new(d.path(), k, "x") }).notes.is_empty()) }
    // A build file that is already there.
    let from = d.path().join("pom.xml");
    fs::write(&from, "<project><modules><module>a</module></modules></project>").unwrap();
    assert!(create(&NewProject { file: s(&from), ..new(d.path(), "mvn", "from") }).unwrap_err().contains("모듈"));
    fs::write(&from, "<project><packaging>jar</packaging></project>").unwrap();
    let c = create(&NewProject { file: s(&from), ..new(d.path(), "mvn", "from") }).unwrap();
    assert_eq!(fs::read(&from).unwrap(), fs::read(Path::new(&c.path).join("pom.xml")).unwrap());
    let py = "import sys,glob,xml.dom.minidom as m\nfor f in glob.glob(sys.argv[1]+'/**/*.xml',recursive=True): m.parse(f)\nprint('fine')";
    assert!(run(Command::new(python().unwrap()).args(["-I", "-c", py]).arg(d.path())).contains("fine"));
}
#[test]
fn what_lies_in_a_folder() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let put = |f: &str, t: &str| { let p = d.path().join(f); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, t).unwrap() };
    put("docs/a.md", "x"); put("docs/b.png", "x"); put("web/.git/HEAD", "x"); put("web/package.json", "{\"scripts\":{\"dev\":\"vite\"},\"dependencies\":{\"react\":\"1\"}}"); put("web/node_modules/a/x.py", "x"); put("web/src/a.tsx", "x"); put("old/.svn/wc.db", "x"); put("old/x.c", "x"); put("lib/A.java", "class A {}"); fs::create_dir(d.path().join("none")).unwrap(); put(".hidden/x", "x");
    let r = survey(d.path()).unwrap();
    let f = |n: &str| r.inside.iter().find(|f| f.name == n).unwrap().clone();
    assert!(!r.here.project && f("web").project && f("lib").project, "a folder of projects is none itself");
    assert_eq!(r.inside.len(), 5);
    assert_eq!((f("docs").kinds, f("docs").project, f("docs").run.as_str()), (vec!["문서".to_string(), "이미지".into()], false, ""));
    assert_eq!((f("web").kinds, f("web").vcs.as_str(), f("web").run.as_str()), (vec!["TypeScript".to_string(), "React".into(), "npm".into()], "Git", "npm 스크립트: dev"));
    assert_eq!((f("old").vcs.as_str(), f("lib").kinds, f("none").kinds), ("SVN", vec!["Java 라이브러리".to_string()], vec!["빈 폴더".to_string()]));
    assert!(survey(Path::new("rel")).is_err() && survey(&d.path().join("zz")).is_err() && look(&d.path().join("zz")).problem.contains("없는"));
    assert_eq!(times(&[d.path().join("zz")]), [0]); assert!(times(&[d.path().join("old/x.c")])[0] > 1_700_000_000_000);
    put("k/A.java", ""); fs::write(d.path().join("k/A.java"), b"// \xb0\xa1\xb3\xaa\xb4\xd9 \xc7\xd1\xb1\xdb").unwrap();
    assert_eq!((encoding(&d.path().join("k")).as_str(), encoding(&d.path().join("lib")).as_str()), ("EUC-KR", ""));
    let q = Query { text: "deep".into(), case: false, word: false, regex: false, files: Default::default() };
    put("web/node_modules/a/y.js", "deep deep"); put("web/src/z.ts", "deep");
    let go = AtomicBool::new(false);
    assert_eq!(find_text(&d.path().join("web"), &q, 100, false, &go).unwrap().hits.len(), 1);
    assert_eq!(find_text(&d.path().join("web"), &q, 100, true, &go).unwrap().files, 2);
    let cut = find_text(&d.path().join("web"), &q, 2, true, &go).unwrap(); assert!(cut.more && cut.hits.len() == 2);
    assert!(find_files(&d.path().join("web"), "y.js", 10, false, &go).unwrap().is_empty());
    assert_eq!(find_files(&d.path().join("web"), "y.js", 10, true, &go).unwrap()[0].folder, "node_modules\\a");
}
#[test]
fn tools_with_conditions_that_were_looked_at() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    let jar = |n: &str, b: &[u8]| { let p = d.path().join(n); fs::write(&p, b).unwrap(); s(&p) };
    let (a, b, bad) = (jar("ojdbc8.jar", b"PK\x03\x04"), jar("ojdbc11.jar", b"PK\x03\x04"), jar("some.jar", b"PK"));
    assert!(register(Path::new(&a)).unwrap().0.starts_with("driver:") && register(Path::new(&bad)).is_err() && register(d.path()).is_err());
    let cat = register(&lab().join("tools/apache-tomcat-10.1.63")).unwrap();
    assert_eq!(register(&jdk()).unwrap().0, "jdk");
    let ask = ToolsAsk { root: s(d.path()), heap: 512, jdk: s(&jdk()), added: vec![register(Path::new(&a)).unwrap(), register(Path::new(&b)).unwrap(), cat], ..Default::default() };
    let t = tools(&ask);
    let by: HashMap<_, _> = t.iter().map(|t| (t.id.clone(), t)).collect();
    assert_eq!(by.len(), t.len(), "ids are single");
    assert!(by["java"].own && by["java"].checks.iter().all(|c| (c.what == "남은 메모리" && c.result == "info") || c.result == "ok"), "{:?}", by["java"]);
    let o = t.iter().find(|t| t.name == "ojdbc8.jar").unwrap();
    assert!(o.rivals.len() == 1 && o.checks[1].result == "clash");
    assert!(t.iter().any(|t| t.name.starts_with("Tomcat 10.1") && t.checks.iter().all(|c| c.result == "ok")));
    for x in &t { assert!(!x.path.is_empty() || !x.get.is_empty(), "{x:?}") }
    let has = |l: bool| { lombok(l); server(d.path(), 512).unwrap() }.get_args().any(|a| a.to_string_lossy().contains("lombok"));
    assert!(!has(false) && has(true));
}
#[test]
fn earlier_settings_are_kept() {
    LazyLock::force(&DATA);
    assert!(backup("../x", "").is_err());
    for i in 0..23 { backup("probe", &i.to_string()).unwrap(); }
    let b = backups("probe").unwrap();
    assert_eq!((b.len(), b[0].text.as_str(), b[19].text.as_str()), (20, "22", "3"));
    assert!(Path::new(&b[0].path).starts_with(DATA.path()));
}
#[test]
fn memory_of_this_program_and_its_children_only() {
    LazyLock::force(&DATA);
    let d = tempdir().unwrap();
    fs::write(d.path().join("W.java"), "public class W { public static void main(String[] a) throws Exception { Thread.sleep(60000); } }").unwrap();
    // The other tests of this file start programs too, so only this one is looked for.
    let k = Kill(Command::new(jdk().join("bin/java.exe")).args(["-Xmx64m", "-cp", &s(d.path())]).arg(d.path().join("W.java")).spawn().unwrap());
    let end = Instant::now() + Duration::from_secs(40);
    let h = loop { match perf::heap(k.0.id()) { Ok(h) if h.used > 0 => break h, r => assert!(Instant::now() < end, "{r:?}") } std::thread::sleep(Duration::from_millis(300)) };
    assert!(h.used <= h.size && h.size <= 70 << 20, "{h:?}");
    let all = perf::processes();
    assert!(all[0].pid == std::process::id() && all[0].part == "lane" && all[0].memory > 100_000);
    assert!(all.iter().any(|p| p.pid == k.0.id() && p.memory > 5_000_000));
    let mine: Vec<_> = all.iter().map(|p| p.pid).collect();
    assert!(all.iter().skip(1).all(|p| mine.contains(&p.parent)), "nobody else's program");
    assert!(perf::heap(4).is_err());
    assert!(perf::since_start() > 0 && perf::ram().0 > perf::ram().1);
    let r = perf::measure(); assert!(r.total >= r.processes[0].memory);
}
#[test]
fn heaps_of_every_collector() {
    let g1 = " garbage-first heap   total reserved 524288K, committed 262144K, used 21000K [0x1, 0x2)\n  region size 1024K, 1 young\n Metaspace       used 5000K, committed 5120K, reserved 1114112K\n  class space    used 500K, committed 512K, reserved 1048576K";
    assert_eq!(perf::heap_of(g1), Some(perf::Heap { used: 21000 << 10, size: 262144 << 10 }));
    let serial = " def new generation   total 9216K, used 1000K [0x1)\n  eden space 8192K,  12% used\n tenured generation   total 10240K, used 24K [0x1)\n Metaspace       used 88K, committed 192K, reserved 1056768K";
    assert_eq!(perf::heap_of(serial), Some(perf::Heap { used: 1024 << 10, size: 19456 << 10 }));
    assert_eq!(perf::heap_of("no"), None);
}
