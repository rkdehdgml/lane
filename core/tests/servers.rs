use lane_core::{tomcat::*, wire::{News, Wire}};
use std::{fs, io::{BufRead, BufReader, Read, Write}, net::{TcpListener, TcpStream}, path::{Path, PathBuf}, process::{Child, Command, Stdio}, sync::{Once, mpsc}, time::{Duration, Instant}};
use tempfile::{TempDir, tempdir};

fn lab() -> PathBuf { Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2).unwrap().to_path_buf() }
fn s(p: &Path) -> String { p.to_string_lossy().replace('/', "\\") }
fn jdk() -> PathBuf { lab().join("tools/jdk-17.0.21.1+2") }
fn home() -> PathBuf { lab().join("tools/apache-tomcat-10.1.63") }
/// All tests of this file share one place for Lane's own files; each has its own project folder.
fn data() { static ONE: Once = Once::new(); ONE.call_once(|| { let d = tempdir().unwrap().keep(); unsafe { std::env::set_var("LANE_DATA", d) } }) }
fn port() -> u16 { TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port() }
fn put(p: &Path, t: &str) { fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, t).unwrap() }
fn all(dir: &Path) -> Vec<(String, Vec<u8>)> { let mut v = vec![]; let mut dirs = vec![dir.to_path_buf()]; while let Some(d) = dirs.pop() { for e in fs::read_dir(d).unwrap().flatten() { if e.path().is_dir() { dirs.push(e.path()) } else { v.push((s(&e.path()), fs::read(e.path()).unwrap())) } } } v.sort(); v }

/// The real Tomcat; only this process is ended.
struct Run(Child);
impl Drop for Run { fn drop(&mut self) { let _ = self.0.kill(); let _ = self.0.wait(); } }
fn run(p: &Published) -> Run {
    let log = fs::File::create(Path::new(&p.ready.base).join("out.txt")).unwrap();
    Run(Command::new(jdk().join("bin/java.exe")).args(&p.ready.vm_args).arg("-cp").arg(p.ready.class_path.join(";")).arg(&p.ready.main).arg("start").stdout(log.try_clone().unwrap()).stderr(log).spawn().unwrap())
}
fn get(port: u16, path: &str) -> String {
    let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) else { return String::new() };
    let mut b = vec![]; let _ = write!(c, "GET {path} HTTP/1.0\r\nHost: localhost\r\n\r\n"); let _ = c.read_to_end(&mut b); String::from_utf8_lossy(&b).into_owned()
}
fn until(p: &Published, port: u16, path: &str, good: impl Fn(&str) -> bool) -> String {
    let end = Instant::now() + Duration::from_secs(60);
    loop { let g = get(port, path); if good(&g) { return g } assert!(Instant::now() < end, "{path}: {g}\n{}", fs::read_to_string(Path::new(&p.ready.base).join("out.txt")).unwrap_or_default()); std::thread::sleep(Duration::from_millis(200)) }
}

const PAGE: &str = "<%@ page contentType=\"text/html; charset=utf-8\" %>NAME <%= application.getResource(\"/WEB-INF/classes/x.txt\") != null %> <%= application.getResource(\"/WEB-INF/lib/h.jar\") != null %> <%= application.getInitParameter(\"who\") %>";
/// Two web projects in one folder, a module of a module among them.
fn shop() -> (TempDir, ServerPlan, u16) {
    data();
    let d = tempdir().unwrap();
    let jar = d.path().join("lib/h.jar"); fs::create_dir_all(jar.parent().unwrap()).unwrap(); fs::copy(lab().join("home/.m2/repository/org/hsqldb/hsqldb/2.7.4/hsqldb-2.7.4.jar"), &jar).unwrap();
    for (dir, web, name) in [("가 게", "src/main/webapp", "front"), ("group/admin", "WebContent", "admin")] {
        let m = d.path().join(dir);
        put(&m.join(web).join("WEB-INF/web.xml"), "<web-app xmlns=\"https://jakarta.ee/xml/ns/jakartaee\" version=\"6.0\"/>");
        put(&m.join(web).join("a.jsp"), &PAGE.replace("NAME", name)); put(&m.join("target/classes/x.txt"), "x");
        put(&m.join(web).join("META-INF/context.xml"), &format!("<Context><Parameter name=\"who\" value=\"한글 {name}\"/></Context>"));
    }
    put(&d.path().join("가 게/src/main/java/a/A.java"), "package a; class A {}");
    let found = modules(d.path());
    assert_eq!(found.iter().map(|m| (m.name.as_str(), m.java)).collect::<Vec<_>>(), [("admin", false), ("가 게", true)]);
    let place = |m: &WebModule, path: &str| Placed { path: path.into(), webapp: m.webapp.clone(), classes: vec![format!("{}\\target\\classes", m.dir)], jars: vec![s(&jar)], reload: true, external: false };
    let plan = ServerPlan { id: "s1".into(), home: s(&home()), host: "localhost".into(), jdk: s(&jdk()), direct: true, modules: vec![place(&found[1], "/front"), place(&found[0], "/admin")], ..Default::default() };
    let port = port();
    config(d.path(), &plan, port).unwrap();
    (d, plan, port)
}

/// As Eclipse does it: any folder can be added, such as one for uploads, and it is served where it stands. Needs no real Tomcat.
#[test]
fn an_external_folder_is_served_where_it_stands() {
    data();
    let d = tempdir().unwrap();
    let home = d.path().join("tomcat"); put(&home.join("bin/bootstrap.jar"), ""); put(&home.join("lib/catalina.jar"), ""); put(&home.join("RELEASE-NOTES"), "Apache Tomcat Version 8.5.95\n");
    put(&d.path().join("shop/src/main/webapp/WEB-INF/web.xml"), "<web-app/>"); put(&d.path().join("shop/upload/a.txt"), "a");
    let up = module(&d.path().join("shop/upload")).unwrap();
    assert_eq!((up.name.as_str(), up.webapp.as_str(), up.java), ("upload", s(&d.path().join("shop/upload")).as_str(), false));
    assert!(module(&d.path().join("none")).unwrap_err().contains("폴더가 없습니다"));
    // Only what has WEB-INF is offered as a project.
    assert_eq!(modules(&d.path().join("shop")).len(), 1);
    let web = module(&d.path().join("shop")).unwrap();
    let mut plan = ServerPlan { id: "x1".into(), home: s(&home), host: "localhost".into(), modules: vec![Placed { path: "/".into(), webapp: web.webapp, ..Default::default() }, Placed { path: "/upload".into(), webapp: up.webapp.clone(), ..Default::default() }], ..Default::default() };
    config(d.path(), &plan, port()).unwrap();
    // Copied by an older Lane: that copy goes, the folder itself stays.
    let r = publish(d.path(), &plan, false, false).unwrap(); let into = Path::new(&r.ready.base).join("wtpwebapps"); assert!(into.join("upload/a.txt").is_file());
    plan.modules[1].external = true;
    let r = publish(d.path(), &plan, false, false).unwrap();
    assert!(!into.join("upload").exists() && into.join("ROOT/WEB-INF/web.xml").is_file() && d.path().join("shop/upload/a.txt").is_file());
    let xml = fs::read_to_string(Path::new(&r.ready.base).join("conf/server.xml")).unwrap();
    assert!(xml.contains(&format!("<Context path=\"/upload\" docBase=\"{}\"", up.webapp)), "{xml}");
    // What people uploaded into the copy of an older Lane exists nowhere else, so it is put aside.
    plan.modules[1].external = false; publish(d.path(), &plan, false, false).unwrap(); put(&into.join("upload/only.txt"), "mine");
    plan.modules[1].external = true; let r = publish(d.path(), &plan, false, true).unwrap();
    assert!(!into.join("upload").exists() && r.kept.len() == 1); assert_eq!(fs::read_to_string(Path::new(&r.kept[0]).join("only.txt")).unwrap(), "mine");
    assert!(publish(d.path(), &plan, false, false).unwrap().kept.is_empty());
    // A folder Lane itself fills and clears is never one of those, whatever the name is written like.
    for f in ["ROOT", "root/WEB-INF"] {
        plan.modules[1].webapp = s(&into.join(f)); let e = publish(d.path(), &plan, false, true).unwrap_err();
        assert!(e.contains("Lane이 관리하는 폴더") && into.join("ROOT/WEB-INF/web.xml").is_file(), "{e}");
    }
    // Beside the projects of a Tomcat of one's own it may lie, but not in a copy.
    plan.location = Location::Install; let mine = home.join("wtpwebapps/mine"); put(&mine.join("a.txt"), "a"); plan.modules[1].webapp = s(&mine); config(d.path(), &plan, port()).unwrap();
    publish(d.path(), &plan, false, true).unwrap(); assert!(mine.join("a.txt").is_file());
    plan.modules[1].webapp = s(&home.join("wtpwebapps/ROOT")); assert!(publish(d.path(), &plan, false, true).unwrap_err().contains("Lane이 관리하는 폴더") && home.join("wtpwebapps/ROOT/WEB-INF/web.xml").is_file());
}
#[test]
fn a_java_older_than_the_project_is_told_before_the_start() {
    let (d, plan, _) = shop();
    let at = d.path().join("가 게/target/classes/a/A.class"); fs::create_dir_all(at.parent().unwrap()).unwrap();
    fs::write(&at, [0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 65]).unwrap(); // Java 21
    let e = publish(d.path(), &plan, false, false).unwrap_err();
    assert!(e.contains("/front 프로젝트는 Java 21용") && e.contains("JDK 17"), "{e}");
    fs::write(&at, [0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 61]).unwrap(); // Java 17
    publish(d.path(), &plan, false, false).unwrap();
}
#[test]
fn two_projects_in_one_tomcat_change_while_it_runs() {
    let (d, plan, port) = shop();
    let before = all(d.path());
    let r = publish(d.path(), &plan, false, false).unwrap();
    assert!(!r.restart && r.copied == 0 && r.ready.url == format!("http://localhost:{port}/front/"));
    let _t = run(&r);
    assert!(until(&r, port, "/front/a.jsp", |g| g.contains("200")).contains("front true true 한글 front"));
    assert!(get(port, "/admin/a.jsp").contains("admin true true 한글 admin"));
    assert_ne!(listener(port).unwrap(), 0);
    assert!(publish(d.path(), &plan, false, false).unwrap_err().contains("포트를 다른"));
    // Nothing changed, so nothing waits.
    assert!(!publish(d.path(), &plan, true, false).unwrap().restart);

    // A new project goes into the running server, and stays through the next publishing.
    put(&d.path().join("third/web/WEB-INF/x.txt"), ""); put(&d.path().join("third/web/a.jsp"), &PAGE.replace("NAME", "third"));
    let third = module(&d.path().join("third")).unwrap();
    let mut more = plan.clone(); more.modules.push(Placed { path: "/third".into(), webapp: third.webapp, ..Default::default() });
    for _ in 0..2 { assert!(!publish(d.path(), &more, true, false).unwrap().restart); }
    until(&r, port, "/third/a.jsp", |g| g.contains("third false false null"));
    assert!(get(port, "/front/a.jsp").contains("200"));
    // And out again, without touching its files.
    assert!(!publish(d.path(), &plan, true, false).unwrap().restart);
    until(&r, port, "/third/a.jsp", |g| g.contains(" 404 "));
    assert!(d.path().join("third/web/a.jsp").is_file());
    // One of server.xml only goes with a new start.
    let mut less = plan.clone(); less.modules.pop();
    assert!(publish(d.path(), &less, true, false).unwrap().restart);
    fs::remove_dir_all(d.path().join("third")).unwrap();
    assert_eq!(all(d.path()), before);
}

#[test]
fn copied_projects_and_separate_files() {
    let (d, mut plan, port) = shop();
    plan.direct = false; plan.separate = true;
    let before = all(d.path());
    let r = publish(d.path(), &plan, false, false).unwrap();
    assert_eq!(r.copied, 8); assert_eq!(publish(d.path(), &plan, false, false).unwrap().copied, 0);
    let _t = run(&r);
    assert!(until(&r, port, "/admin/a.jsp", |g| g.contains("200")).contains("admin true true 한글 admin"));
    assert!(get(port, "/front/a.jsp").contains("front true true 한글 front"));
    let web = d.path().join("가 게/src/main/webapp");
    put(&web.join("b.txt"), "neu");
    assert!(get(port, "/front/b.txt").contains(" 404 "));
    let again = publish(d.path(), &plan, true, false).unwrap();
    assert!(again.copied == 1 && !again.restart);
    until(&r, port, "/front/b.txt", |g| g.ends_with("neu"));
    fs::remove_file(web.join("b.txt")).unwrap(); publish(d.path(), &plan, true, false).unwrap();
    until(&r, port, "/front/b.txt", |g| g.contains(" 404 "));
    // Every project can be taken out of the running server here.
    let mut less = plan.clone(); less.modules.pop();
    assert!(!publish(d.path(), &less, true, false).unwrap().restart);
    until(&r, port, "/admin/a.jsp", |g| g.contains(" 404 "));
    assert_eq!(all(d.path()), before);
    drop(_t);
    // Clean copies all anew; a folder that is not Lane's is left alone.
    assert_eq!(publish(d.path(), &plan, false, true).unwrap().copied, 8);
    let into = Path::new(&r.ready.base).join("wtpwebapps");
    fs::remove_file(into.join(".admin.lane")).unwrap();
    assert!(publish(d.path(), &plan, false, false).unwrap_err().contains("Lane이 만들지 않은")); assert!(into.join("admin/a.jsp").is_file());
}

#[test]
fn settings_ports_and_places() {
    let (d, plan, first) = shop();
    let c = config(d.path(), &plan, 1).unwrap();
    assert_eq!(c.ports, [Port { name: "Tomcat admin port".into(), at: 0, port: -1 }, Port { name: "HTTP/1.1".into(), at: 1, port: first.into() }]);
    assert!(c.mime > 500 && c.files.iter().any(|f| f.ends_with("web.xml")));
    // A file written by hand: comments and other connectors stay as they are.
    let file = Path::new(&c.dir).join("server.xml");
    let hand = "<?xml version='1.0' encoding='utf-8'?>\n<!-- <Connector port=\"1\"/> -->\n<Server port=\"8005\" shutdown=\"A>B\">\n <Service name=\"Catalina\">\n  <Connector executor='x'\n     port='8080' protocol=\"HTTP/1.1\" address=\"127.0.0.1\"/>\n  <Connector protocol=\"AJP/1.3\" port=\"8009\"/>\n  <Engine name=\"Catalina\" defaultHost=\"localhost\"><Host name=\"localhost\"/></Engine>\n </Service>\n</Server>\n";
    fs::write(&file, hand).unwrap();
    let (a, b) = (port(), port());
    assert!(lane_core::tomcat::port(d.path(), &plan, 1, 8005).unwrap_err().contains("이미"));
    for bad in [(1, -1), (1, 0), (0, 70000)] { assert!(lane_core::tomcat::port(d.path(), &plan, bad.0, bad.1).is_err()) }
    lane_core::tomcat::port(d.path(), &plan, 0, a.into()).unwrap(); let c = lane_core::tomcat::port(d.path(), &plan, 1, b.into()).unwrap();
    assert_eq!(c.ports.iter().map(|p| p.port).collect::<Vec<_>>(), [a.into(), b.into(), 8009]);
    assert_eq!(fs::read_to_string(&file).unwrap(), hand.replace("8005", &a.to_string()).replace("8080", &b.to_string()));
    let r = publish(d.path(), &plan, false, false).unwrap();
    let made = fs::read_to_string(Path::new(&r.ready.base).join("conf/server.xml")).unwrap();
    assert!(made.contains("<Host name=\"localhost\">\n<Context path=\"/front\"") && made.matches("127.0.0.1").count() == 2 && made.contains("</Context>\n</Host>"), "{made}");
    // Bad plans say why.
    let bad = |f: &dyn Fn(&mut ServerPlan), why: &str| { let mut p = plan.clone(); f(&mut p); let e = publish(d.path(), &p, false, false).unwrap_err(); assert!(e.contains(why), "{e}") };
    bad(&|p| p.modules[1].path = "/FRONT".into(), "경로가 같습니다"); bad(&|p| p.modules[0].path = "../x".into(), "컨텍스트"); bad(&|p| p.deploy = "..\\x".into(), "Deploy path"); bad(&|p| p.deploy = "conf".into(), "Deploy path");
    bad(&|p| p.location = Location::Custom, "Server path"); bad(&|p| p.id = "../x".into(), "서버 번호"); bad(&|p| p.home = s(d.path()), "Tomcat 폴더가");
    assert_eq!(look(&home()).unwrap(), Home { home: s(&home()), major: 10, line: "10.1".into(), version: "10.1.63".into() });
    assert!(module(d.path()).is_err()); assert_eq!(module(&d.path().join("group/admin/WebContent")).unwrap().webapp, s(&d.path().join("group/admin/WebContent")));
    let twin = ServerPlan { id: "twin".into(), ..plan.clone() }; let t = duplicate(d.path(), &plan, &twin, 1234).unwrap(); assert_eq!(t.ports.iter().map(|p| p.port).collect::<Vec<_>>(), [a.into(), 1234, 8009]); assert!(duplicate(d.path(), &plan, &twin, 1).is_err()); assert_eq!(config(d.path(), &plan, 0).unwrap().ports[1].port, i32::from(b));
    let base = Path::new(&r.ready.base).to_path_buf(); put(&base.join("work/Catalina/x.txt"), ""); clean_work(d.path(), &plan).unwrap(); assert_eq!(fs::read_dir(base.join("work")).unwrap().count(), 0);
    forget(d.path(), &plan).unwrap(); assert!(!base.exists() && d.path().join("group").is_dir());
}

/// "Use Tomcat installation" writes into that Tomcat, so this works on a copy. Also the admin port and a stop through it.
#[test]
fn a_tomcat_taken_over_keeps_what_was_there() {
    let (d, mut plan, _) = shop();
    let own = d.path().join("tomcat"); 
    for dir in ["bin", "lib", "conf"] { for (f, b) in all(&home().join(dir)) { let to = own.join(Path::new(&f).strip_prefix(home()).unwrap()); fs::create_dir_all(to.parent().unwrap()).unwrap(); fs::write(to, b).unwrap() } }
    fs::copy(home().join("RELEASE-NOTES"), own.join("RELEASE-NOTES")).unwrap(); put(&own.join("webapps/mine/index.html"), "mine"); put(&own.join("conf/Catalina/localhost/other.xml"), "<Context docBase=\"C:/nowhere\"/>");
    let old = fs::read_to_string(own.join("conf/server.xml")).unwrap();
    plan.home = s(&own); plan.location = Location::Install; plan.id = "s2".into();
    let (http, admin) = (port(), port());
    config(d.path(), &plan, http).unwrap(); lane_core::tomcat::port(d.path(), &plan, 0, admin.into()).unwrap();
    let r = publish(d.path(), &plan, false, false).unwrap();
    assert_eq!(r.ready.base, s(&own)); assert_eq!(fs::read_to_string(own.join("conf/server.xml.lane-backup")).unwrap(), old);
    publish(d.path(), &plan, false, true).unwrap(); assert_eq!(fs::read_to_string(own.join("conf/server.xml.lane-backup")).unwrap(), old);
    assert!(own.join("conf/Catalina/localhost/other.xml").is_file() && own.join("webapps/mine/index.html").is_file());
    let mut t = run(&r);
    until(&r, http, "/front/a.jsp", |g| g.contains("한글 front")); assert!(get(http, "/mine/index.html").ends_with("mine"));
    TcpStream::connect(("127.0.0.1", admin)).unwrap().write_all(b"SHUTDOWN").unwrap();
    let end = Instant::now() + Duration::from_secs(20); while t.0.try_wait().unwrap().is_none() { assert!(Instant::now() < end); std::thread::sleep(Duration::from_millis(100)) }
}

#[test]
fn more_is_logged_when_wanted() {
    let (d, mut plan, _) = shop();
    let log = |p: &ServerPlan| { let r = publish(d.path(), p, false, false).unwrap(); fs::read_to_string(Path::new(&r.ready.base).join("conf/logging.properties")).unwrap() };
    let quiet = log(&plan); plan.debug = true;
    let loud = log(&plan); assert!(loud.starts_with(&quiet) && loud.contains("org.apache.catalina.core.level = FINE"), "{loud}");
    assert!(!publish(d.path(), &plan, true, false).unwrap().restart);
    plan.debug = false; assert_eq!(log(&plan), quiet);
}
#[test]
fn security_manager_lets_a_project_read_itself() {
    let (d, mut plan, port) = shop();
    plan.security = true;
    let r = publish(d.path(), &plan, false, false).unwrap();
    assert!(r.ready.vm_args.iter().any(|a| a == "-Djava.security.manager"));
    let _t = run(&r);
    assert!(until(&r, port, "/front/a.jsp", |g| !g.is_empty()).contains("front true true"), "{}", fs::read_to_string(Path::new(&r.ready.base).join("out.txt")).unwrap());
}

// ---- tests of a project
fn jars(names: &[&str]) -> Vec<PathBuf> { names.iter().map(|n| lab().join(n)).inspect(|p| assert!(p.is_file(), "{}", p.display())).collect() }
/// Compiles the files, runs them by Lane's runner, and gives all it said.
fn junit(sources: &[(&str, &str)], libs: &[PathBuf], ask: &str) -> (Vec<serde_json::Value>, i32) {
    let d = tempdir().unwrap();
    let mut c = Command::new(jdk().join("bin/javac.exe"));
    let cp = libs.iter().map(|p| s(p)).collect::<Vec<_>>().join(";");
    c.args(["-encoding", "UTF-8", "-d"]).arg(d.path().join("out")).arg("-cp").arg(&cp);
    for (f, t) in sources { put(&d.path().join(f), t); c.arg(d.path().join(f)); }
    let o = c.output().unwrap(); assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let mut p = Command::new(jdk().join("bin/java.exe")).arg("-cp").arg(format!("{};{cp};{}", s(&d.path().join("out")), s(&lab().join("lane/runtime/lane-run.jar")))).arg("lane.junit.Runner").stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap();
    let mut line = String::new(); let mut out = BufReader::new(p.stdout.take().unwrap()); out.read_line(&mut line).unwrap();
    let port = line.trim().strip_prefix("Lane JUnit: ").and_then(|l| l.strip_suffix(';')).unwrap().parse().unwrap();
    let (tx, rx) = mpsc::channel();
    let w = Wire::connect(port, Box::new(move |n| { let _ = tx.send(match n { News::Message(m) => Some(m), News::End(_) => None }); })).unwrap();
    w.send(ask.into()).unwrap();
    let mut all = vec![];
    while let Some(m) = rx.recv_timeout(Duration::from_secs(60)).unwrap() { all.push(serde_json::from_str(&m).unwrap()) }
    (all, p.wait().unwrap().code().unwrap())
}
/// "name result" of everything that ended, with the first line of what went wrong.
fn ends(all: &[serde_json::Value]) -> Vec<String> {
    let t = |v: &serde_json::Value, k: &str| v[k].as_str().unwrap_or_default().to_string();
    let mut v: Vec<String> = all.iter().filter(|e| e["event"] == "end").map(|e| { let a = all.iter().find(|a| a["event"] == "add" && a["id"] == e["id"]).unwrap_or_else(|| panic!("{e}")); format!("{} {} {}", t(a, "name"), t(e, "result"), t(e, "message").lines().next().unwrap_or_default()).trim().to_string() }).collect();
    v.sort(); v
}
const FIVE: &str = "package a;\nimport org.junit.jupiter.api.*;\nimport static org.junit.jupiter.api.Assertions.*;\nclass 다섯Test {\n  @Test void 통과한다() {}\n  @Test void 실패한다() { assertEquals(3, 0); }\n  @Test void 오류() { throw new IllegalStateException(\"망가짐 \\\"x\\\"\"); }\n  @Disabled(\"나중에\") @Test void 건너뛴다() {}\n  @RepeatedTest(2) void twice() {}\n  @Nested class 안 { @Test void inner() {} }\n}\n";
fn five(version: &str, platform: &str, launcher: bool) -> Vec<PathBuf> {
    let m = "home/.m2/repository/org/junit";
    let mut v = vec![format!("{m}/jupiter/junit-jupiter-api/{version}/junit-jupiter-api-{version}.jar"), format!("{m}/jupiter/junit-jupiter-engine/{version}/junit-jupiter-engine-{version}.jar"), format!("{m}/platform/junit-platform-engine/{platform}/junit-platform-engine-{platform}.jar"), format!("{m}/platform/junit-platform-commons/{platform}/junit-platform-commons-{platform}.jar"),
        "home-egov/.m2/repository/org/opentest4j/opentest4j/1.3.0/opentest4j-1.3.0.jar".into(), "home-egov/.m2/repository/org/apiguardian/apiguardian-api/1.1.2/apiguardian-api-1.1.2.jar".into()];
    if launcher { v.push(format!("{m}/platform/junit-platform-launcher/{platform}/junit-platform-launcher-{platform}.jar")) }
    jars(&v.iter().map(String::as_str).collect::<Vec<_>>())
}
const FIVE_ENDS: [&str; 10] = ["JUnit Jupiter", "건너뛴다() skip 나중에", "다섯Test ok", "실패한다() fail org.opentest4j.AssertionFailedError: expected: <3> but was: <0>", "안 ok", "오류() error java.lang.IllegalStateException: 망가짐 \"x\"", "통과한다() ok", "inner() ok", "repetition 1 of 2 ok", "repetition 2 of 2 ok"];

#[test]
fn junit_5_with_and_without_its_launcher() {
    for launcher in [true, false] {
        let (got, code) = junit(&[("a/다섯Test.java", FIVE)], &five("5.12.1", "1.12.1", launcher), "5\ta.다섯Test\t\n");
        let e = ends(&got);
        for want in &FIVE_ENDS[1..] { assert!(e.iter().any(|x| x == want), "{want} is not in {e:#?}") }
        assert_eq!(e.len(), 10, "{e:#?}"); // and the container of twice()
        assert_eq!((got.last().unwrap()["event"].as_str(), code), (Some("done"), 1));
        let bad = got.iter().find(|x| x["result"] == "fail").unwrap(); assert!(bad["trace"].as_str().unwrap().contains("(다섯Test.java:6)"));
    }
    // One method, also one with several runs and one of a class inside.
    let (got, code) = junit(&[("a/다섯Test.java", FIVE)], &five("5.12.1", "1.12.1", true), "5\ta.다섯Test\t통과한다\n5\ta.다섯Test\ttwice\n5\ta.다섯Test$안\tinner\n");
    assert_eq!(code, 0); let e = ends(&got); assert!(e.iter().any(|x| x == "통과한다() ok") && e.iter().any(|x| x == "inner() ok") && e.iter().any(|x| x == "repetition 2 of 2 ok") && !e.iter().any(|x| x.starts_with("실패한다")), "{e:?}");
    let (got, code) = junit(&[("a/다섯Test.java", FIVE)], &five("5.12.1", "1.12.1", true), "5\ta.다섯Test\tnone\n5\ta.Gone\t\n");
    let e = ends(&got); assert!(code == 1 && e.iter().any(|x| x.starts_with("a.Gone error java.lang.ClassNotFoundException")) && e.iter().any(|x| x.contains("none() 메서드를 찾지")), "{e:?}");
}
/// Newer JUnit, as another Eclipse of the lab carries it. Skipped where that is not there.
#[test]
fn newer_junit() {
    let at = lab().join("trial/eclipse/plugins");
    if !at.is_dir() { eprintln!("no newer JUnit here"); return }
    for (j, p) in [("5.14.4", "1.14.4"), ("6.1.3", "6.1.3")] {
        let mut libs = five("5.12.1", "1.12.1", false).split_off(4);
        for n in ["junit-jupiter-api", "junit-jupiter-engine"] { libs.push(at.join(format!("{n}_{j}.jar"))) }
        for n in ["junit-platform-engine", "junit-platform-commons", "junit-platform-launcher"] { libs.push(at.join(format!("{n}_{p}.jar"))) }
        if j.starts_with('6') { libs.extend(fs::read_dir(&at).unwrap().flatten().map(|e| e.path()).filter(|f| f.file_name().unwrap().to_string_lossy().starts_with("org.jspecify"))) }
        let got = junit(&[("a/다섯Test.java", FIVE)], &libs, "5\ta.다섯Test\t\n").0; let e = ends(&got);
        for want in &FIVE_ENDS[1..] { assert!(e.iter().any(|x| x == want), "{j}: {want} is not in {e:#?}") }
        libs.retain(|l| !l.to_string_lossy().contains("launcher"));
        let got = junit(&[("a/다섯Test.java", FIVE)], &libs, "5\ta.다섯Test\t\n").0; let e = ends(&got);
        for want in &FIVE_ENDS[1..] { assert!(e.iter().any(|x| x == want), "{j} without launcher: {want} is not in {e:#?} {}", got.iter().map(|v| v["trace"].as_str().unwrap_or_default()).collect::<String>()) }
    }
}
#[test]
fn junit_4_and_3() {
    let plugins = lab().join("lane/runtime/jdtls/plugins");
    let libs: Vec<PathBuf> = fs::read_dir(plugins).unwrap().flatten().map(|e| e.path()).filter(|p| { let n = p.file_name().unwrap().to_string_lossy().into_owned(); n.starts_with("org.junit_4") || n.starts_with("org.hamcrest_") }).collect();
    let four = "package b;\nimport org.junit.*;\nimport static org.junit.Assert.*;\npublic class FourTest {\n  @Test public void good() {}\n  @Test public void bad() { assertEquals(\"가\", \"나\"); }\n  @Test public void broken() throws Exception { throw new java.io.IOException(\"x\"); }\n  @Ignore(\"later\") @Test public void off() {}\n  @Test public void unless() { Assume.assumeTrue(false); }\n}\n";
    let many = "package b;\nimport java.util.*;\nimport org.junit.*;\nimport org.junit.runner.RunWith;\nimport org.junit.runners.Parameterized;\n@RunWith(Parameterized.class) public class ManyTest {\n  @Parameterized.Parameters public static List<Object[]> all() { return Arrays.asList(new Object[] {1}, new Object[] {2}); }\n  private final int n; public ManyTest(int n) { this.n = n; }\n  @Test public void one() { Assert.assertEquals(1, n); }\n  @Test public void two() { }\n}\n";
    let start = "package b;\npublic class StartTest { @org.junit.BeforeClass public static void no() { throw new RuntimeException(\"no start\"); } @org.junit.Test public void a() {} }\n";
    let three = "package b;\npublic class ThreeTest extends junit.framework.TestCase { public void testIt() { assertTrue(true); } }\n";
    let base = "package b;\npublic abstract class BaseTest { @org.junit.Test public void a() {} }\n";
    let files = [("b/FourTest.java", four), ("b/ManyTest.java", many), ("b/StartTest.java", start), ("b/ThreeTest.java", three), ("b/BaseTest.java", base)];
    let (got, code) = junit(&files, &libs, "4\tb.FourTest\t\n4\tb.StartTest\t\n4\tb.ThreeTest\t\n4\tb.BaseTest\t\n");
    let e = ends(&got);
    assert_eq!((code, e), (1, ["StartTest error java.lang.RuntimeException: no start", "bad() fail org.junit.ComparisonFailure: expected:<[가]> but was:<[나]>", "broken() error java.io.IOException: x", "good() ok", "off() skip later", "testIt() ok", "unless() skip got: <false>, expected: is <true>"].map(String::from).to_vec()));
    let (got, code) = junit(&files, &libs, "4\tb.ManyTest\tone\n4\tb.FourTest\tgood\n");
    assert_eq!((code, ends(&got)), (1, ["good() ok", "one[0]() ok", "one[1]() fail java.lang.AssertionError: expected:<1> but was:<2>"].map(String::from).to_vec()));
}
