//! Programs and sockets that talk in messages with a `Content-Length` header (language server, debugger).
//! Every program started here ends with Lane, even when Lane is killed.
use crate::Result;
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::TcpStream,
    os::windows::{io::AsRawHandle, process::CommandExt},
    process::{Child, Command, Stdio},
    sync::{Arc, Condvar, LazyLock, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
use windows_sys::Win32::{Foundation::{CloseHandle, HANDLE}, System::JobObjects::{AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation, SetInformationJobObject}};

pub const NO_WINDOW: u32 = 0x0800_0000;

/// A group of processes that ends when it is dropped.
pub struct Job(usize);
impl Job {
    pub fn new() -> Self {
        // SAFETY: plain calls; `info` lives during the second one and its size is given.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if !job.is_null() {
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(job, JobObjectExtendedLimitInformation, (&raw const info).cast(), size_of_val(&info) as u32);
            }
            Self(job as usize)
        }
    }
    /// The process and all it will start belong to the group from now on.
    pub fn add(&self, process: HANDLE) { if self.0 != 0 { unsafe { AssignProcessToJobObject(self.0 as HANDLE, process); } } }
}
impl Default for Job { fn default() -> Self { Self::new() } }
impl Drop for Job { fn drop(&mut self) { if self.0 != 0 { unsafe { CloseHandle(self.0 as HANDLE); } } } }

/// Never dropped: Windows closes it together with this process, however that ends.
static ALL: LazyLock<Job> = LazyLock::new(Job::new);
/// Ties a process, and all it will start, to the life of Lane.
pub fn tie(process: HANDLE) { ALL.add(process) }

pub enum News { Message(String), /** The other side is gone; what it said last on its error output. */ End(String) }
type Hear = Box<dyn Fn(News) + Send>;
const MAX: usize = 256 * 1024 * 1024;

fn messages(from: impl Read, hear: &Hear) {
    let mut from = BufReader::new(from);
    loop {
        let mut size = None;
        loop {
            let mut line = Vec::new();
            // A header line is short; anything else is not this protocol.
            match (&mut from).take(8192).read_until(b'\n', &mut line) { Ok(n) if n > 0 && line.ends_with(b"\n") => {} _ => return }
            let line = String::from_utf8_lossy(&line);
            let line = line.trim();
            if line.is_empty() { if size.is_some() { break } else { continue } }
            if let Some((k, v)) = line.split_once(':') && k.eq_ignore_ascii_case("content-length") { size = v.trim().parse::<usize>().ok().filter(|n| *n <= MAX) }
        }
        let mut body = vec![0; size.unwrap_or(0)];
        if from.read_exact(&mut body).is_err() { return }
        hear(News::Message(String::from_utf8_lossy(&body).into_owned()));
    }
}

/// A program started with this in its environment, in seconds, is not killed when its connection is dropped: its input ends, and it has so long to put things in order.
pub const GRACE: &str = "LANE_GRACE";
/// How many are putting things in order now.
static ENDING: (Mutex<usize>, Condvar) = (Mutex::new(0), Condvar::new());
/// Waits until all of them are through. Each has its own limit, so this has one too. Call it before Lane itself ends, which ends them all.
pub fn settle() {
    let mut n = ENDING.0.lock().unwrap_or_else(|e| e.into_inner());
    while *n > 0 { n = ENDING.1.wait(n).unwrap_or_else(|e| e.into_inner()) }
}

/// The open connection. Dropping it ends the program.
pub struct Wire { to: mpsc::Sender<Option<String>>, child: Option<Arc<Mutex<Child>>>, socket: Option<TcpStream>, grace: Duration }
impl Wire {
    fn writer(mut to: impl Write + Send + 'static) -> mpsc::Sender<Option<String>> {
        let (tx, rx) = mpsc::channel::<Option<String>>();
        // On its own thread, so that a busy server never holds up the window.
        thread::spawn(move || { while let Ok(Some(m)) = rx.recv() { if write!(to, "Content-Length: {}\r\n\r\n{m}", m.len()).and_then(|()| to.flush()).is_err() { return } } });
        tx
    }
    pub fn start(mut c: Command, hear: Hear) -> Result<Self> {
        let name = c.get_program().to_string_lossy().into_owned();
        let grace = Duration::from_secs(c.get_envs().find(|(k, _)| *k == GRACE).and_then(|(_, v)| v?.to_str()?.parse().ok()).unwrap_or(0));
        // The one before may still hold the files that this one wants.
        if !grace.is_zero() { settle() }
        let mut p = c.creation_flags(NO_WINDOW).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("프로그램을 시작하지 못했습니다: {name}\n{e}"))?;
        tie(p.as_raw_handle());
        let (to, out, err) = (p.stdin.take().unwrap(), p.stdout.take().unwrap(), p.stderr.take().unwrap());
        let last = thread::spawn(move || {
            let mut tail: Vec<String> = vec![];
            for l in BufReader::new(err).split(b'\n').map_while(|l| l.ok()) { if tail.len() == 20 { tail.remove(0); } tail.push(String::from_utf8_lossy(&l).trim_end().to_string()) }
            tail.join("\n")
        });
        let child = Arc::new(Mutex::new(p));
        let mine = child.clone();
        thread::spawn(move || {
            messages(out, &hear);
            // Its output is closed: it ends by itself, or is of no use any more.
            for _ in 0..50 { if matches!(mine.lock().unwrap_or_else(|e| e.into_inner()).try_wait(), Ok(Some(_))) { break } thread::sleep(Duration::from_millis(40)) }
            let _ = mine.lock().unwrap_or_else(|e| e.into_inner()).kill();
            hear(News::End(last.join().unwrap_or_default()));
        });
        Ok(Self { to: Self::writer(to), child: Some(child), socket: None, grace })
    }
    pub fn connect(port: u16, hear: Hear) -> Result<Self> {
        let s = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_secs(5)).map_err(|e| format!("{port}번 포트에 연결하지 못했습니다. ({e})"))?;
        let _ = s.set_nodelay(true);
        let copy = |s: &TcpStream| s.try_clone().map_err(|e| e.to_string());
        let (from, to) = (copy(&s)?, copy(&s)?);
        thread::spawn(move || { messages(from, &hear); hear(News::End(String::new())) });
        Ok(Self { to: Self::writer(to), child: None, socket: Some(s), grace: Duration::ZERO })
    }
    pub fn send(&self, message: String) -> Result<()> { self.to.send(Some(message)).map_err(|_| "연결이 끊겼습니다.".into()) }
    pub fn pid(&self) -> Option<u32> { self.child.as_ref().map(|c| c.lock().unwrap_or_else(|e| e.into_inner()).id()) }
}
impl Drop for Wire {
    fn drop(&mut self) {
        let _ = self.to.send(None);
        if let Some(s) = &self.socket { let _ = s.shutdown(std::net::Shutdown::Both); }
        if !self.grace.is_zero() && let Some(c) = self.child.take() {
            *ENDING.0.lock().unwrap_or_else(|e| e.into_inner()) += 1;
            let end = Instant::now() + self.grace;
            // Not here: whoever drops it may be the thread of the window.
            thread::spawn(move || {
                while Instant::now() < end && matches!(c.lock().unwrap_or_else(|e| e.into_inner()).try_wait(), Ok(None)) { thread::sleep(Duration::from_millis(20)) }
                { let mut c = c.lock().unwrap_or_else(|e| e.into_inner()); let _ = c.kill(); let _ = c.wait(); }
                *ENDING.0.lock().unwrap_or_else(|e| e.into_inner()) -= 1;
                ENDING.1.notify_all();
            });
        }
        if let Some(c) = &self.child { let _ = c.lock().unwrap_or_else(|e| e.into_inner()).kill(); }
    }
}
