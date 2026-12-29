use lane_core::http::{Request, send};
use std::{io::{BufRead, BufReader, Read, Write}, net::TcpListener, thread};

/// Answers one connection after another with the given bytes and hands back what was asked.
fn server(answers: Vec<Vec<u8>>) -> (String, thread::JoinHandle<Vec<String>>) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let at = format!("http://{}", l.local_addr().unwrap());
    (at, thread::spawn(move || answers.into_iter().map(|a| {
        let (mut s, _) = l.accept().unwrap();
        let mut r = BufReader::new(s.try_clone().unwrap());
        let (mut all, mut n) = (String::new(), 0);
        loop { let mut line = String::new(); r.read_line(&mut line).unwrap(); if let Some(v) = line.to_lowercase().strip_prefix("content-length:") { n = v.trim().parse().unwrap() } let end = line == "\r\n"; all += &line; if end { break } }
        let mut b = vec![0; n]; r.read_exact(&mut b).unwrap(); all += &String::from_utf8(b).unwrap();
        s.write_all(&a).unwrap();
        all
    }).collect()))
}
fn answer(head: &str, body: &[u8]) -> Vec<u8> { [format!("HTTP/1.1 {head}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes(), body].concat() }
fn get(url: String) -> Request { Request { method: "GET".into(), url, seconds: 5, ..Default::default() } }

#[test]
fn sends_what_was_written_and_reads_korean() {
    let (at, seen) = server(vec![answer("404 Not Found\r\nContent-Type: text/html;charset=EUC-KR", &[0xB0, 0xA1])]);
    let r = send(&Request { method: "post".into(), url: format!("{at}/a b?q=가"), headers: vec![("X-One".into(), "1".into()), ("".into(), "x".into())], body: "id=한".into(), seconds: 5, follow: false }).unwrap();
    assert_eq!((r.status, &r.reason[..], &r.body[..], r.size), (404, "Not Found", "가", 2));
    let asked = &seen.join().unwrap()[0];
    assert!(asked.starts_with("POST /a%20b?q=%EA%B0%80 HTTP/1.1") && asked.to_lowercase().contains("x-one: 1") && asked.ends_with("id=한"), "{asked}");
}
#[test]
fn redirects_only_when_wanted() {
    let hop = || answer("302 Found\r\nLocation: /next", b"");
    let (at, _s) = server(vec![hop()]);
    let r = send(&get(at)).unwrap();
    assert!(r.status == 302 && r.headers.iter().any(|(k, v)| k == "location" && v == "/next"));
    let (at, seen) = server(vec![hop(), answer("200 OK", b"{}")]);
    let r = send(&Request { follow: true, ..get(at.clone()) }).unwrap();
    assert_eq!((&r.body[..], r.note), ("{}", format!("이동한 주소: {at}/next")));
    assert!(seen.join().unwrap()[1].starts_with("GET /next"));
}
#[test]
fn bodies_that_are_no_text() {
    let (at, _s) = server(vec![answer("200 OK\r\nContent-Type: image/png", b"\x89PNG\0\0")]);
    let r = send(&get(at)).unwrap();
    assert!(r.body.is_empty() && r.note.contains("image/png") && r.size == 6);
}
#[test]
fn reasons_for_no_answer() {
    assert!(send(&get("localhost:8080".into())).unwrap_err().contains("http://"));
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    let e = send(&get(format!("http://127.0.0.1:{port}/"))).unwrap_err(); assert!(e.contains("연결하지 못했습니다"), "{e}");
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let e = send(&Request { seconds: 1, ..get(format!("http://{}/", l.local_addr().unwrap())) }).unwrap_err(); assert!(e.contains("시간"), "{e}");
    let e = send(&Request { headers: vec![("a b".into(), "1".into())], ..get("http://127.0.0.1/".into()) }).unwrap_err(); assert!(e.contains("헤더"), "{e}");
}
#[test]
fn a_body_goes_out_whatever_the_method() {
    for method in ["GET", "DELETE", "OPTIONS", "PATCH"] {
        let (at, seen) = server(vec![answer("200 OK", b"{}")]);
        let r = send(&Request { method: method.into(), headers: vec![("Content-Type".into(), "application/json".into()), ("X-One".into(), "1".into())], body: "{\"이름\":1}".into(), ..get(format!("{at}/x")) }).unwrap();
        let asked = &seen.join().unwrap()[0];
        assert!(r.status == 200 && asked.starts_with(&format!("{method} /x HTTP/1.1")) && asked.ends_with("{\"이름\":1}") && asked.contains("1") && asked.to_lowercase().matches("content-type").count() == 1, "{asked}");
    }
}
/// Windows tries a refused address for about two seconds; `localhost` is ::1 first, and most servers for trying out listen on 127.0.0.1.
#[test]
fn localhost_answers_at_once() {
    let (url, _) = server(vec![answer("200 OK", b"ok")]);
    let t = std::time::Instant::now();
    assert_eq!(send(&get(url.replace("127.0.0.1", "localhost"))).unwrap().body, "ok");
    assert!(t.elapsed().as_millis() < 1000, "{:?}", t.elapsed());
}
#[test]
fn localhost_is_reached_on_the_newer_address_too() {
    let l = std::net::TcpListener::bind("[::1]:0").unwrap();
    let port = l.local_addr().unwrap().port();
    std::thread::spawn(move || { use std::io::{Read, Write}; let (mut s, _) = l.accept().unwrap(); let _ = s.read(&mut [0; 4096]); let _ = s.write_all(&answer("200 OK", b"six")); });
    assert_eq!(send(&Request { seconds: 10, ..get(format!("http://localhost:{port}/")) }).unwrap().body, "six");
}
