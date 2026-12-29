use lane_core::tomcat::*;
use std::{fs, io::{Read, Write}, net::{TcpListener, TcpStream}, path::Path, process::{Command, Stdio}, time::{Duration, Instant}};
use tempfile::tempdir;

/// The real Tomcat with a small project whose parts lie in different folders.
#[test]
fn puts_a_project_together() {
    let lab = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2).unwrap().to_path_buf();
    let (d, data) = (tempdir().unwrap(), tempdir().unwrap());
    unsafe { std::env::set_var("LANE_DATA", data.path()); }
    let p = d.path().join("가 게"); let web = p.join("src/main/webapp");
    fs::create_dir_all(web.join("WEB-INF")).unwrap(); fs::create_dir_all(web.join("META-INF")).unwrap(); fs::create_dir_all(p.join("target/classes")).unwrap();
    fs::write(web.join("a.jsp"), "<%@ page contentType=\"text/html; charset=utf-8\" %><%= application.getResourceAsStream(\"/WEB-INF/classes/x.txt\") != null %>-<%= application.getResource(\"/WEB-INF/lib/h.jar\") != null %>-<%= application.getInitParameter(\"who\") %>").unwrap();
    fs::write(web.join("META-INF/context.xml"), "<Context path=\"/old\"><Parameter name=\"who\" value=\"한글\"/></Context>").unwrap();
    fs::write(p.join("target/classes/x.txt"), "x").unwrap();
    let jar = d.path().join("h.jar"); fs::copy(lab.join("home/.m2/repository/org/hsqldb/hsqldb/2.7.4/hsqldb-2.7.4.jar"), &jar).unwrap();
    assert_eq!(webapp(&p).unwrap(), (p.to_string_lossy().into_owned(), web.to_string_lossy().replace('/', "\\")));
    assert_eq!(webapp(d.path()), webapp(&p)); assert_eq!(webapp(&web), None);
    let s = |p: &Path| p.to_string_lossy().into_owned();
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let plan = Plan { home: s(&lab.join("tools/apache-tomcat-10.1.63")), port, context: "/shop".into(), webapp: s(&web), classes: vec![s(&p.join("target/classes"))], jars: vec![s(&jar), s(&jar), "C:\\x\\servlet-api-3.jar".into()], jdk: s(&lab.join("tools/jdk-17.0.21.1+2")) };
    for bad in [Plan { home: s(d.path()), ..plan.clone() }, Plan { context: "a b".into(), ..plan.clone() }, Plan { port: 0, ..plan.clone() }] { assert!(prepare(&p, &bad).is_err()) }
    { let l = TcpListener::bind(("127.0.0.1", port)).unwrap(); assert!(prepare(&p, &plan).unwrap_err().contains("포트를 다른")); drop(l) }
    let r = prepare(&p, &plan).unwrap();
    assert!(r.major == 10 && r.vm_args.iter().any(|a| a.starts_with("--add-opens")));
    assert_eq!(r.url, format!("http://localhost:{port}/shop/"));
    let mut t = Command::new(lab.join("tools/jdk-17.0.21.1+2/bin/java.exe")).args(&r.vm_args).arg("-cp").arg(r.class_path.join(";")).arg(&r.main).arg("start").stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
    let end = Instant::now() + Duration::from_secs(40);
    let got = loop {
        if let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) { let mut b = String::new(); let _ = write!(c, "GET /shop/a.jsp HTTP/1.0\r\nHost: localhost\r\n\r\n"); let _ = c.read_to_string(&mut b); if b.contains("200") { break b } }
        assert!(Instant::now() < end); std::thread::sleep(Duration::from_millis(200));
    };
    t.kill().unwrap(); t.wait().unwrap();
    assert!(got.contains("true-true-한글"), "{got}");
    assert_eq!(fs::read_dir(&p).unwrap().count(), 2);
}
/// "localhost" may lead to ::1 first; whoever listens only there would answer instead of the server.
#[test]
fn a_port_taken_at_the_other_localhost() {
    let Ok(l) = TcpListener::bind("[::1]:0") else { return };
    let lab = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2).unwrap().to_path_buf();
    let d = tempdir().unwrap(); fs::create_dir_all(d.path().join("web/WEB-INF")).unwrap();
    let s = |p: &Path| p.to_string_lossy().into_owned();
    let plan = Plan { home: s(&lab.join("tools/apache-tomcat-10.1.63")), port: l.local_addr().unwrap().port(), context: "/".into(), webapp: s(&d.path().join("web")), ..Default::default() };
    assert!(prepare(d.path(), &plan).unwrap_err().contains("다른 프로그램이 쓰고 있습니다"));
}
