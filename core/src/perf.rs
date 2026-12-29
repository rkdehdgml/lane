//! What Lane and the programs it started use. Other programs of the computer are never looked at beyond their number and their parent.
use crate::{Result, java, wire::NO_WINDOW};
use regex::Regex;
use serde::Serialize;
use std::{collections::HashMap, os::windows::process::CommandExt, process::{Command, Stdio}, time::{Duration, Instant}};
use windows_sys::{
    Wdk::System::Threading::NtQueryInformationProcess,
    Win32::{
        Foundation::{CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE, UNICODE_STRING},
        System::{
            Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS},
            ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX2},
            SystemInformation::{GetSystemTimeAsFileTime, GlobalMemoryStatusEx, MEMORYSTATUSEX},
            Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
        },
    },
};

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Process {
    pub pid: u32, pub parent: u32, pub name: String,
    /// lane | screen | java | db | server | test | lang | git | terminal | other: by how it was started. The command itself is not told, as it may hold a password.
    pub part: String,
    /// Bytes that only this process holds, as in the task manager.
    pub memory: u64,
}
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Heap { pub used: u64, pub size: u64 }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report { pub processes: Vec<Process>, pub total: u64, /** of the Java analysis; None while it does not run or does not answer */ pub heap: Option<Heap>, /** why there is no heap although Java runs, or "" */ pub heap_note: String, /** of the computer */ pub ram: u64, pub free: u64 }

/// A handle that is given back.
struct Held(HANDLE);
impl Drop for Held { fn drop(&mut self) { unsafe { CloseHandle(self.0); } } }
fn open(pid: u32) -> Option<Held> { let h = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) }; (!h.is_null()).then_some(Held(h)) }
const fn ticks(t: FILETIME) -> u64 { ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64 }
/// When a process began, in steps of 100 ns.
fn born(p: &Held) -> Option<u64> {
    let (mut a, mut b, mut c, mut d) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    // SAFETY: the handle is open and the four places live during the call.
    (unsafe { GetProcessTimes(p.0, &mut a, &mut b, &mut c, &mut d) } != 0).then(|| ticks(a))
}
fn memory(p: &Held) -> u64 {
    // SAFETY: a structure of numbers; its size is told.
    unsafe {
        let mut m: PROCESS_MEMORY_COUNTERS_EX2 = std::mem::zeroed();
        m.cb = size_of_val(&m) as u32;
        if GetProcessMemoryInfo(p.0, (&raw mut m).cast(), m.cb) != 0 {
            // Windows fills the private part a little later than a process begins; till then the smaller of the two sizes above it.
            return if m.PrivateWorkingSetSize > 0 { m.PrivateWorkingSetSize } else { m.WorkingSetSize.min(m.PrivateUsage) } as u64
        }
        // Before Windows 10 22H2 the longer structure is unknown.
        m.cb = 80;
        if GetProcessMemoryInfo(p.0, (&raw mut m).cast(), m.cb) != 0 { m.PrivateUsage as u64 } else { 0 }
    }
}
/// The command line, only to tell what a process is for.
fn command(p: &Held) -> String {
    const COMMAND_LINE: i32 = 60;
    let mut room = vec![0u64; 8192];
    let mut need = 0;
    // SAFETY: the buffer is aligned and its size is told; the string lies inside it and is only read when the call went well.
    unsafe {
        if NtQueryInformationProcess(p.0, COMMAND_LINE, room.as_mut_ptr().cast(), (room.len() * 8) as u32, &mut need) < 0 { return String::new() }
        let s = &*room.as_ptr().cast::<UNICODE_STRING>();
        if s.Buffer.is_null() { return String::new() }
        String::from_utf16_lossy(std::slice::from_raw_parts(s.Buffer, s.Length as usize / 2))
    }
}
fn part(name: &str, line: &str) -> &'static str {
    let (name, line) = (name.to_lowercase(), line.to_lowercase());
    let has = |all: &[&str]| all.iter().any(|w| line.contains(w));
    if name.starts_with("msedgewebview2") { "screen" }
    else if name.starts_with("java") {
        if has(&["equinox.launcher_"]) { "java" } else if has(&["lane.db"]) { "db" } else if has(&["lane.junit"]) { "test" } else if has(&["catalina"]) { "server" } else { "other" }
    }
    else if name == "git.exe" || name == "svn.exe" { "git" }
    else if has(&["langserver", "language-server", "languageserver", "pylsp", "clangd", "gopls", "rust-analyzer", "csharp-ls", "intelephense", "phpactor", "ruby-lsp", "solargraph", "sourcekit-lsp", "terraform-ls", "metals", "kotlin-lsp", "elixir-ls", "svelteserver"]) || name == "zls.exe" { "lang" }
    else if ["cmd.exe", "powershell.exe", "pwsh.exe", "conhost.exe", "openconsole.exe", "bash.exe", "wsl.exe"].contains(&name.as_str()) { "terminal" }
    else { "other" }
}

/// Lane itself and everything below it.
pub fn processes() -> Vec<Process> {
    let me = std::process::id();
    let mut all: HashMap<u32, Vec<(u32, String)>> = HashMap::new();
    let mut found = vec![(me, 0, "lane.exe".to_string())];
    // SAFETY: the snapshot is closed by `Held`; the entry says its own size.
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap != INVALID_HANDLE_VALUE {
            let snap = Held(snap);
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = size_of_val(&e) as u32;
            let mut more = Process32FirstW(snap.0, &mut e) != 0;
            while more {
                let end = e.szExeFile.iter().position(|c| *c == 0).unwrap_or(e.szExeFile.len());
                let name = String::from_utf16_lossy(&e.szExeFile[..end]);
                if e.th32ProcessID == me { found[0] = (me, e.th32ParentProcessID, name) } else { all.entry(e.th32ParentProcessID).or_default().push((e.th32ProcessID, name)) }
                more = Process32NextW(snap.0, &mut e) != 0;
            }
        }
    }
    let (mut out, mut births, mut i) = (vec![], HashMap::new(), 0);
    while i < found.len() {
        let (pid, parent, name) = found[i].clone();
        i += 1;
        let Some(p) = open(pid) else { continue };
        let at = born(&p).unwrap_or(0);
        // Numbers are used again: a child cannot be older than its parent.
        if births.get(&parent).is_some_and(|b| at < *b) { continue }
        births.insert(pid, at);
        out.push(Process { pid, parent, part: if pid == me { "lane".into() } else { part(&name, &command(&p)).into() }, name, memory: memory(&p) });
        found.extend(all.remove(&pid).into_iter().flatten().map(|(c, n)| (c, pid, n)));
    }
    // What a server or a terminal starts belongs to it.
    for i in 1..out.len() {
        if out[i].part == "other" && let Some(up) = out.iter().find(|p| p.pid == out[i].parent).map(|p| p.part.clone()) && up != "lane" { out[i].part = up }
    }
    out
}

/// Milliseconds since this process began.
pub fn since_start() -> u32 {
    // SAFETY: the call only fills the given place.
    let now = unsafe { let mut t = FILETIME::default(); GetSystemTimeAsFileTime(&mut t); ticks(t) };
    open(std::process::id()).and_then(|p| born(&p)).map_or(0, |b| (now.saturating_sub(b) / 10_000).min(u32::MAX as u64) as u32)
}
/// Memory of the computer: all of it, and what is free now.
pub fn ram() -> (u64, u64) {
    // SAFETY: a structure of numbers that says its own size.
    unsafe { let mut m: MEMORYSTATUSEX = std::mem::zeroed(); m.dwLength = size_of_val(&m) as u32; if GlobalMemoryStatusEx(&mut m) == 0 { (0, 0) } else { (m.ullTotalPhys, m.ullAvailPhys) } }
}

/// Reads what `jcmd <pid> GC.heap_info` says, for every collector.
pub fn heap_of(text: &str) -> Option<Heap> {
    let re = Regex::new(r"(?:total|committed) (\d+)([KMG]), used (\d+)([KMG])").unwrap();
    let bytes = |n: &str, u: &str| n.parse::<u64>().unwrap_or(0) << match u { "K" => 10, "M" => 20, _ => 30 };
    let all: Vec<_> = text.lines().filter(|l| !l.trim_start().starts_with("Metaspace") && !l.trim_start().starts_with("class space")).filter_map(|l| re.captures(l)).collect();
    (!all.is_empty()).then(|| all.iter().fold(Heap { used: 0, size: 0 }, |h, c| Heap { used: h.used + bytes(&c[3], &c[4]), size: h.size + bytes(&c[1], &c[2]) }))
}
/// Asks a Java program that Lane started for its heap.
pub fn heap(pid: u32) -> Result<Heap> {
    if !processes().iter().any(|p| p.pid == pid && p.name.to_lowercase().starts_with("java")) { return Err("Lane이 켠 Java 프로그램이 아닙니다.".into()) }
    let mut c = Command::new(java::runtime()?.join("jre/bin/jcmd.exe")).args([&pid.to_string(), "GC.heap_info"]).env_remove("JAVA_TOOL_OPTIONS").env_remove("_JAVA_OPTIONS")
        .creation_flags(NO_WINDOW).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| format!("힙을 물어보는 프로그램을 시작하지 못했습니다. ({e})"))?;
    // The answer is a few lines, so it fits the pipe while nobody reads.
    let end = Instant::now() + Duration::from_secs(10);
    while matches!(c.try_wait(), Ok(None)) { if Instant::now() > end { let _ = c.kill(); let _ = c.wait(); return Err("Java 분석이 바빠 힙을 답하지 않았습니다. 잠시 뒤 다시 재세요.".into()) } std::thread::sleep(Duration::from_millis(30)) }
    let o = c.wait_with_output().map_err(|e| e.to_string())?;
    heap_of(&String::from_utf8_lossy(&o.stdout)).ok_or_else(|| "Java 분석이 힙을 알려 주지 않았습니다.".into())
}

pub fn measure() -> Report {
    let processes = processes();
    let (heap, heap_note) = match processes.iter().find(|p| p.part == "java" && p.name.to_lowercase().starts_with("java")).map(|p| heap(p.pid)) { Some(Ok(h)) => (Some(h), String::new()), Some(Err(e)) => (None, e), None => (None, String::new()) };
    // Java that has just begun grows while it is asked, so the memory is read after the answer and fits to the heap.
    let processes = if heap.is_some() { self::processes() } else { processes };
    let (ram, free) = ram();
    Report { total: processes.iter().map(|p| p.memory).sum(), processes, heap, heap_note, ram, free }
}
