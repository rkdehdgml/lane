use lane_core::term::{News, Term, shell};
use std::{collections::HashMap, process::Command, sync::mpsc, time::{Duration, Instant}};
use tempfile::tempdir;

fn start(cmd: &[&str], env: &[(&str, &str)]) -> (Term, mpsc::Receiver<News>, tempfile::TempDir) {
    let (a, b) = mpsc::channel();
    let d = tempdir().unwrap();
    let env: HashMap<_, _> = env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
    let t = Term::start(&cmd.iter().map(|s| s.to_string()).collect::<Vec<_>>(), d.path(), &env, 100, 30, Box::new(move |n| { let _ = a.send(n); })).unwrap();
    (t, b, d)
}
/// Reads until the text shows up; answers what a terminal answers to the console's question about the cursor.
fn until(t: &Term, r: &mpsc::Receiver<News>, want: &str) -> String {
    let (mut all, end) = (vec![], Instant::now() + Duration::from_secs(20));
    loop {
        match r.recv_timeout(end.saturating_duration_since(Instant::now())) {
            Ok(News::Bytes(b)) => { t.drawn(b.len()); if b.windows(4).any(|w| w == b"\x1b[6n") { t.write(b"\x1b[1;1R".to_vec()).unwrap() } all.extend(b) }
            Ok(News::End(c)) => { let s = String::from_utf8_lossy(&all).into_owned(); assert!(s.contains(want) || want == format!("end {c}"), "ended {c}: {s}"); return s }
            Err(_) => panic!("no {want:?} in {:?}", String::from_utf8_lossy(&all)),
        }
        if String::from_utf8_lossy(&all).contains(want) { return String::from_utf8_lossy(&all).into_owned() }
    }
}
#[test]
fn environment_korean_and_exit_code() {
    let (t, r, _d) = start(&["cmd.exe", "/c", "echo %LANE_X% & exit 7"], &[("LANE_X", "가나다")]);
    assert!(until(&t, &r, "end 7").contains("가나다"));
}
#[test]
fn typing_into_the_shell() {
    let s = shell();
    let (t, r, _d) = start(&s.iter().map(|s| &s[..]).collect::<Vec<_>>(), &[]);
    until(&t, &r, "PS ");
    t.write("echo ('한'+'글'); $Host.UI.RawUI.WindowSize.Width\r".as_bytes().to_vec()).unwrap();
    until(&t, &r, "한글"); until(&t, &r, "100");
    t.resize(120, 30).unwrap();
    t.write(b"$Host.UI.RawUI.WindowSize.Width\r".to_vec()).unwrap();
    until(&t, &r, "120");
}
#[test]
fn closing_ends_everything_it_started() {
    let (t, r, _d) = start(&["cmd.exe", "/c", "echo go & ping -n 60 127.0.0.1 > nul"], &[]);
    until(&t, &r, "go");
    std::thread::sleep(Duration::from_millis(500));
    let children = |pid: u32| { let o = Command::new("powershell").args(["-NoProfile", "-c", &format!("(Get-CimInstance Win32_Process -Filter 'ParentProcessId={pid}' | Where-Object Name -eq 'PING.EXE').ProcessId")]).output().unwrap(); String::from_utf8_lossy(&o.stdout).trim().to_string() };
    let ping = children(t.pid());
    assert!(!ping.is_empty());
    drop(t);
    std::thread::sleep(Duration::from_millis(500));
    let o = Command::new("tasklist").args(["/FI", &format!("PID eq {ping}")]).output().unwrap();
    assert!(!String::from_utf8_lossy(&o.stdout).contains("PING"));
}
#[test]
fn a_flood_waits_for_the_window() {
    let (t, r, _d) = start(&["powershell.exe", "-NoProfile", "-c", "$s='x'*98; 1..80000 | % { $s }"], &[]);
    std::thread::sleep(Duration::from_secs(6));
    // Nothing was reported as drawn, so the sender stopped at its limit.
    let mut n = 0; while let Ok(News::Bytes(b)) = r.try_recv() { n += b.len() }
    assert!(n < 3 * 1024 * 1024, "{n}");
    drop(t);
}
#[test]
fn what_cannot_start() {
    let go = |c: &str, d: &std::path::Path| Term::start(&[c.to_string()], d, &HashMap::new(), 80, 25, Box::new(|_| {})).err().unwrap();
    let d = tempdir().unwrap();
    assert!(go("no-such-program", d.path()).contains("실행하지 못했습니다"));
    assert!(go("cmd.exe", &d.path().join("none")).contains("폴더를 찾을 수 없습니다"));
}
#[test]
fn many_small_lines_come_in_few_pieces_and_all_before_the_end() {
    // Each piece costs the window a call of its own; a line for each made 20,000 of them take a minute.
    let (t, r, _d) = start(&["powershell.exe", "-NoProfile", "-c", "1..3000 | % { [Console]::Out.WriteLine(\"line $_\"); [Console]::Out.Flush() }; [Console]::Out.WriteLine('last one')"], &[]);
    let (mut all, mut n) = (vec![], 0);
    loop {
        match r.recv_timeout(Duration::from_secs(30)).unwrap() {
            News::Bytes(b) => { t.drawn(b.len()); n += 1; if b.windows(4).any(|w| w == b"\x1b[6n") { t.write(b"\x1b[1;1R".to_vec()).unwrap() } all.extend(b) }
            News::End(_) => break,
        }
    }
    assert!(String::from_utf8_lossy(&all).contains("last one"));
    assert!(n < 600, "{n} pieces");
}
