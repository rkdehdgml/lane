//! Terminals: a program in a console of its own, without a console window.
use crate::{Result, files, wire::{Job, tie}};
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::{collections::HashMap, io::{Read, Write}, path::{Path, PathBuf}, sync::{Arc, Condvar, Mutex, MutexGuard, mpsc}, thread, time::{Duration, Instant}};

pub enum News { Bytes(Vec<u8>), End(u32) }
#[derive(Default)]
struct Now {
    /// Bytes that were read but not drawn yet. Above the limit the program has to wait, so a flood of output never fills the memory.
    open: usize,
    /// read and not told yet
    next: Vec<u8>,
    telling: bool, /** the program waits for the window */ full: bool, /** nothing more will come */ over: bool, /** nobody listens any more */ closed: bool, last: Option<Instant>,
}
#[derive(Default)]
struct Flow { now: Mutex<Now>, moved: Condvar }
const LIMIT: usize = 2 * 1024 * 1024;
/// Every telling costs the window a call. A program that writes line by line is told in pieces as large as what came meanwhile.
const PAUSE: Duration = Duration::from_millis(15);
/// So long nothing came: the program that ended has said everything.
const QUIET: Duration = Duration::from_millis(200);

pub struct Term { master: Option<Box<dyn MasterPty + Send>>, to: mpsc::Sender<Vec<u8>>, flow: Arc<Flow>, job: Option<Job>, pid: u32 }
fn hold<T>(m: &Mutex<T>) -> MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
fn size(cols: u16, rows: u16) -> PtySize { PtySize { rows: rows.clamp(2, 500), cols: cols.clamp(10, 1000), pixel_width: 0, pixel_height: 0 } }

/// PowerShell as it comes with Windows, or the newer one when it is there.
pub fn shell() -> Vec<String> {
    let new = std::env::var_os("ProgramFiles").map(|p| PathBuf::from(p).join("PowerShell/7/pwsh.exe")).filter(|p| p.is_file());
    vec![new.map_or("powershell.exe".into(), |p| p.to_string_lossy().into_owned()), "-NoLogo".into()]
}

impl Term {
    /// `command` is a program and its arguments, taken as they are.
    pub fn start(command: &[String], dir: &Path, env: &HashMap<String, String>, cols: u16, rows: u16, hear: Box<dyn Fn(News) + Send>) -> Result<Self> {
        let (program, args) = command.split_first().ok_or("실행할 명령이 없습니다.")?;
        let dir = files::plain(dir);
        if !dir.is_dir() { return Err(format!("폴더를 찾을 수 없습니다: {}", dir.display())) }
        let pty = native_pty_system().openpty(size(cols, rows)).map_err(|e| format!("터미널을 만들지 못했습니다. ({e})"))?;
        let mut c = CommandBuilder::new(program);
        c.args(args);
        c.cwd(&dir);
        for (k, v) in env { c.env(k, v) }
        let mut child = pty.slave.spawn_command(c).map_err(|e| format!("명령을 실행하지 못했습니다: {program}\n{e}"))?;
        drop(pty.slave);
        let job = Job::new();
        if let Some(h) = child.as_raw_handle() { tie(h.cast()); job.add(h.cast()) }
        let pid = child.process_id().unwrap_or(0);
        let mut from = pty.master.try_clone_reader().map_err(|e| e.to_string())?;
        let mut into = pty.master.take_writer().map_err(|e| e.to_string())?;
        let (to, typed) = mpsc::channel::<Vec<u8>>();
        thread::spawn(move || while let Ok(b) = typed.recv() { if into.write_all(&b).and_then(|()| into.flush()).is_err() { return } });
        let flow = Arc::new(Flow::default());
        let hear = Arc::new(Mutex::new(hear));
        let f = flow.clone();
        thread::spawn(move || {
            let mut buf = vec![0; 64 * 1024];
            while let Ok(n) = from.read(&mut buf) {
                if n == 0 { break }
                let mut o = hold(&f.now);
                while o.open > LIMIT && !o.closed { o.full = true; o = f.moved.wait(o).unwrap_or_else(|e| e.into_inner()) }
                o.full = false;
                if o.closed { continue } // read on, or the console could never end
                o.open += n;
                o.next.extend_from_slice(&buf[..n]);
                o.last = Some(Instant::now());
                f.moved.notify_all();
            }
            hold(&f.now).over = true;
            f.moved.notify_all();
        });
        let (f, h) = (flow.clone(), hear.clone());
        thread::spawn(move || loop {
            let bytes = {
                let mut o = hold(&f.now);
                o.telling = false;
                while o.next.is_empty() && !o.over && !o.closed { o = f.moved.wait(o).unwrap_or_else(|e| e.into_inner()) }
                if o.closed || o.next.is_empty() { return }
                o.telling = true;
                std::mem::take(&mut o.next)
            };
            hold(&h)(News::Bytes(bytes));
            hold(&f.now).telling = false;
            // The first piece goes out at once, so that typing feels direct; what follows gathers.
            thread::sleep(PAUSE);
        });
        let f = flow.clone();
        thread::spawn(move || {
            let code = child.wait().map_or(1, |s| s.exit_code());
            // The console keeps its output open after the program; its last lines come first. A child that goes on writing does not hold up the end.
            let ended = Instant::now();
            loop {
                {
                    let o = hold(&f.now);
                    let told = o.next.is_empty() && !o.telling && !o.full;
                    if o.closed || told && (o.over || ended.elapsed() >= QUIET && o.last.is_none_or(|l| l.elapsed() >= QUIET)) || ended.elapsed() >= Duration::from_secs(if o.full { 60 } else { 3 }) { break }
                }
                thread::sleep(Duration::from_millis(20));
            }
            hold(&hear)(News::End(code));
        });
        Ok(Self { master: Some(pty.master), to, flow, job: Some(job), pid })
    }
    pub fn write(&self, bytes: Vec<u8>) -> Result<()> { self.to.send(bytes).map_err(|_| "끝난 터미널입니다.".into()) }
    pub fn drawn(&self, n: usize) { let mut o = hold(&self.flow.now); o.open = o.open.saturating_sub(n); self.flow.moved.notify_all(); }
    pub fn resize(&self, cols: u16, rows: u16) -> Result<()> { self.master.as_ref().map_or(Ok(()), |m| m.resize(size(cols, rows)).map_err(|e| e.to_string())) }
    pub fn pid(&self) -> u32 { self.pid }
}
impl Drop for Term {
    fn drop(&mut self) {
        hold(&self.flow.now).closed = true;
        self.flow.moved.notify_all();
        self.job.take(); // ends the program and all it started
        // Closing a console waits until its output is read; never on the thread of the window.
        let m = self.master.take();
        thread::spawn(move || drop(m));
    }
}
