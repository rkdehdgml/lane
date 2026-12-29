use lane_core::{java, wire::{News, Wire}};
use serde_json::{Value, json};
use std::{fs, io::{Read, Write}, net::TcpListener, path::Path, process::Command, sync::mpsc, time::Duration};
use tempfile::tempdir;

fn hear() -> (Box<dyn Fn(News) + Send>, mpsc::Receiver<News>) { let (a, b) = mpsc::channel(); (Box::new(move |n| { let _ = a.send(n); }), b) }
const WAIT: Duration = Duration::from_secs(40);

#[test]
fn versions_of_jdks() {
    let d = tempdir().unwrap();
    let make = |n: &str, v: &str| { let p = d.path().join(n); fs::create_dir_all(p.join("bin")).unwrap(); fs::write(p.join("bin/javac.exe"), "").unwrap(); fs::write(p.join("release"), format!("IMPLEMENTOR=\"x\"\r\nJAVA_VERSION=\"{v}\"\r\n")).unwrap(); p };
    for (n, v, want) in [("a", "1.8.0_402", 8), ("b", "17.0.21", 17), ("c", "25", 25), ("e", "21-ea", 21)] { assert_eq!(java::jdk(&make(n, v)).unwrap().version, want) }
    fs::create_dir_all(d.path().join("jre/bin")).unwrap();
    assert_eq!(java::jdk(&d.path().join("jre")), None);
    let all = java::jdks(&[d.path().join("a"), d.path().join("c"), d.path().join("nothing")]);
    assert!(all.iter().any(|j| j.version == 8) && all.iter().any(|j| j.version == 25));
    assert!(all.is_sorted_by(|a, b| a.version >= b.version));
}
#[test]
fn messages_in_pieces_over_a_socket() {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let (h, news) = hear();
    let w = Wire::connect(l.local_addr().unwrap().port(), h).unwrap();
    let (mut s, _) = l.accept().unwrap();
    let body = "{\"a\":\"가\"}";
    let all = format!("Content-Length: {}\r\nContent-Type: x\r\n\r\n{body}content-length: 2\r\n\r\n{{}}", body.len());
    for b in all.as_bytes().chunks(3) { s.write_all(b).unwrap(); s.flush().unwrap() }
    for want in [body, "{}"] { assert!(matches!(news.recv_timeout(WAIT).unwrap(), News::Message(m) if m == want)) }
    w.send("나".into()).unwrap();
    let mut got = [0; 24]; s.read_exact(&mut got).unwrap();
    assert_eq!(std::str::from_utf8(&got).unwrap(), "Content-Length: 3\r\n\r\n나");
    drop(s);
    assert!(matches!(news.recv_timeout(WAIT).unwrap(), News::End(_)));
}
#[test]
fn a_program_that_fails_says_why() {
    let (h, news) = hear();
    let mut c = Command::new("cmd"); c.args(["/c", "echo no luck 1>&2 & exit 3"]);
    let _w = Wire::start(c, h).unwrap();
    assert!(matches!(news.recv_timeout(WAIT).unwrap(), News::End(e) if e.contains("no luck")));
    let (h, _n) = hear();
    assert!(Wire::start(Command::new("no-such-program-here"), h).err().unwrap().contains("시작하지 못했습니다"));
}
/// The real server on a small project: errors of the source come back, and nothing is written into the project but class files.
#[test]
fn the_java_server_reads_a_project() {
    let lane = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let (d, p) = (tempdir().unwrap(), tempdir().unwrap());
    // SAFETY: the other tests here read none of these.
    unsafe { std::env::set_var("LANE_RUNTIME", lane.join("runtime")); std::env::set_var("LANE_DATA", d.path()); }
    fs::write(p.path().join("A.java"), "public class A { int x = \"no\"; }").unwrap();
    let (h, news) = hear();
    let w = Wire::start(java::server(p.path(), 384).unwrap(), h).unwrap();
    let uri = format!("file:///{}", p.path().to_string_lossy().replace('\\', "/"));
    w.send(json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "processId": null, "rootUri": uri, "capabilities": {} } }).to_string()).unwrap();
    let mut open = false;
    loop {
        let News::Message(m) = news.recv_timeout(WAIT).unwrap() else { panic!("ended") };
        let m: Value = serde_json::from_str(&m).unwrap();
        if m["id"] == 1 && !open { open = true; w.send(json!({ "jsonrpc": "2.0", "method": "initialized", "params": {} }).to_string()).unwrap(); w.send(json!({ "jsonrpc": "2.0", "method": "textDocument/didOpen", "params": { "textDocument": { "uri": format!("{uri}/A.java"), "languageId": "java", "version": 1, "text": fs::read_to_string(p.path().join("A.java")).unwrap() } } }).to_string()).unwrap() }
        if m["method"] == "textDocument/publishDiagnostics" && m["params"]["diagnostics"].as_array().unwrap().iter().any(|d| d["message"].as_str().unwrap().contains("cannot convert")) { break }
    }
    drop(w);
    while !matches!(news.recv_timeout(WAIT).unwrap(), News::End(_)) {}
    assert_eq!(fs::read_dir(p.path()).unwrap().flatten().map(|e| e.file_name().into_string().unwrap()).collect::<Vec<_>>(), ["A.java"]);
}
/// The database program with HSQLDB in memory; asks in turn and gives the result or the error.
#[test]
fn the_database_program() {
    let lane = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    unsafe { std::env::set_var("LANE_RUNTIME", lane.join("runtime")); }
    let repo = lane.parent().unwrap().join("home/.m2/repository");
    let d = tempdir().unwrap();
    let settings = d.path().join("settings.xml"); fs::write(&settings, format!("<settings><localRepository>{}</localRepository></settings>", repo.display())).unwrap();
    let found = java::drivers(d.path(), &settings.to_string_lossy());
    let jar = found.iter().find(|f| f.contains("hsqldb-")).expect("driver").clone();
    let (h, news) = hear();
    let w = Wire::start(java::database().unwrap(), h).unwrap();
    let ask = |method: &str, params: Value| {
        w.send(json!({ "jsonrpc": "2.0", "id": 5, "method": method, "params": params }).to_string()).unwrap();
        let News::Message(m) = news.recv_timeout(WAIT).unwrap() else { panic!("ended") };
        let m: Value = serde_json::from_str(&m).unwrap();
        if m["error"].is_object() { Err(m["error"]["message"].as_str().unwrap().to_string()) } else { Ok(m["result"].clone()) }
    };
    let run = |sql: &str| ask("run", json!({ "sql": sql, "max": 2 }));
    assert!(run("select 1").unwrap_err().contains("연결되어 있지"));
    assert!(ask("connect", json!({ "jars": [jar], "url": "jdbc:mysql://x/y" })).unwrap_err().contains("드라이버를 찾지"));
    assert!(ask("connect", json!({ "jars": ["C:\\none.jar"], "url": "jdbc:hsqldb:mem:a" })).unwrap_err().contains("파일이 없습니다"));
    assert!(ask("connect", json!({ "jars": [jar], "url": "jdbc:hsqldb:mem:a", "user": "SA", "password": "" })).unwrap()["product"].as_str().unwrap().starts_with("HSQL"));
    assert_eq!(run("create table t_board (board_id int primary key, title varchar(100) not null, data varbinary(9))").unwrap()["updated"], 0);
    assert_eq!(run("insert into t_board values (1,'가\"나',X'00ff'),(2,'b',null),(3,'c',null)").unwrap()["updated"], 3);
    let r = run("select * from t_board order by board_id").unwrap();
    assert_eq!((&r["rows"], &r["more"], &r["columns"][0]["number"]), (&json!([["1", "가\"나", "(이진 데이터 2바이트)"], ["2", "b", null]]), &json!(true), &json!(true)));
    assert_eq!(ask("tables", json!({ "text": "board" })).unwrap()[0]["name"], "T_BOARD");
    let c = ask("columns", json!({ "schema": "PUBLIC", "table": "T_BOARD" })).unwrap();
    assert_eq!((&c[0]["key"], &c[1]["must"], &c[1]["size"]), (&json!(true), &json!(true), &json!(100)));
    assert!(run("select nothing from t_board").unwrap_err().contains("NOTHING"));
    assert_eq!(ask("cancel", json!({})).unwrap(), false);
    drop(w);
}
