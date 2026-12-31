//! An external module in a real Tomcat. Runs where LANE_TOMCAT and LANE_JDK name them; the Tomcat folder is only read.
#![cfg(windows)]
use lane_core::tomcat::*;
use std::{fs, io::{Read, Write}, net::{TcpListener, TcpStream}, path::Path, process::{Child, Command}, time::{Duration, Instant}};

struct Run(Child);
impl Drop for Run { fn drop(&mut self) { let _ = self.0.kill(); let _ = self.0.wait(); } }
fn get(port: u16, path: &str) -> String {
    let Ok(mut c) = TcpStream::connect(("127.0.0.1", port)) else { return String::new() };
    let mut b = vec![]; let _ = write!(c, "GET {path} HTTP/1.0\r\nHost: localhost\r\n\r\n"); let _ = c.read_to_end(&mut b); String::from_utf8_lossy(&b).into_owned()
}
#[test]
fn an_upload_folder_is_served_and_kept() {
    let (Ok(home), Ok(jdk)) = (std::env::var("LANE_TOMCAT"), std::env::var("LANE_JDK")) else { eprintln!("skipped: no LANE_TOMCAT and LANE_JDK"); return };
    let d = tempfile::tempdir().unwrap(); unsafe { std::env::set_var("LANE_DATA", d.path().join("data")) }
    let put = |f: &str, t: &str| { let p = d.path().join(f); fs::create_dir_all(p.parent().unwrap()).unwrap(); fs::write(p, t).unwrap() };
    put("shop/src/main/webapp/WEB-INF/web.xml", "<web-app/>"); put("shop/src/main/webapp/a.jsp", "shop <%= 6 * 7 %>"); put("shop/upload/a.txt", "first");
    let (web, up) = (module(&d.path().join("shop")).unwrap().webapp, module(&d.path().join("shop/upload")).unwrap().webapp);
    let place = |path: &str, webapp: String, external| Placed { path: path.into(), webapp, external, ..Default::default() };
    for separate in [false, true] {
        let plan = ServerPlan { id: format!("r{}", u8::from(separate)), home: home.clone(), host: "localhost".into(), jdk: jdk.clone(), separate, modules: vec![place("/", web.clone(), false), place("/upload", up.clone(), true)], ..Default::default() };
        let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        config(d.path(), &plan, port).unwrap();
        let r = publish(d.path(), &plan, false, false).unwrap().ready;
        let out = Path::new(&r.base).join("out.txt"); let log = fs::File::create(&out).unwrap();
        let run = Run(Command::new(Path::new(&jdk).join("bin/java.exe")).args(&r.vm_args).arg("-cp").arg(r.class_path.join(";")).arg(&r.main).arg("start").stdout(log.try_clone().unwrap()).stderr(log).spawn().unwrap());
        let until = |path: &str, want: &str| { let end = Instant::now() + Duration::from_secs(60); loop { let g = get(port, path); if g.contains(want) { break } assert!(Instant::now() < end, "{path}: {g}\n{}", fs::read_to_string(&out).unwrap_or_default()); std::thread::sleep(Duration::from_millis(200)) } };
        until("/upload/a.txt", "first"); until("/a.jsp", "shop 42");
        // What is uploaded while it runs is there at once, without publishing.
        put(&format!("shop/upload/new{}.txt", port), "uploaded"); until(&format!("/upload/new{port}.txt"), "uploaded");
        assert!(!publish(d.path(), &plan, true, false).unwrap().restart); until("/upload/a.txt", "first");
        drop(run);
        std::thread::sleep(Duration::from_secs(1)); publish(d.path(), &plan, false, true).unwrap();
        assert!(d.path().join("shop/upload/a.txt").is_file() && d.path().join(format!("shop/upload/new{port}.txt")).is_file());
    }
}
