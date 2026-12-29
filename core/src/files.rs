//! Folder listing, reading and saving. A file keeps its encoding, byte order mark and line endings.
use crate::Result;
use encoding_rs::{EUC_KR, Encoding, UTF_16BE, UTF_16LE};
use regex::bytes::Regex;
use serde::{Deserialize, Serialize};
use similar::{Algorithm, DiffTag};
use std::{
    borrow::Cow,
    fs,
    hash::{DefaultHasher, Hasher},
    io::{self, ErrorKind, Read, Write},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex, atomic::{AtomicU32, Ordering}},
    time::{Duration, Instant},
};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry { pub name: String, pub path: String, pub dir: bool }

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Text {
    pub path: String,
    /// Always with \n; the original ending is in `eol`.
    pub text: String,
    /// "UTF-8" or "EUC-KR" (which here means CP949) or "UTF-16LE" / "UTF-16BE".
    pub encoding: String,
    pub bom: bool,
    /// "\n" or "\r\n": the one used most in the file. In a file with mixed endings `save` keeps the ending of every
    /// line that was there and gives this one to new lines; passing the other value converts the whole file.
    pub eol: String,
    /// Changes whenever the bytes on disk change; pass it back to `save`.
    pub stamp: String,
    /// Not empty when the file can only be looked at, with the reason (mixed line endings are no reason).
    pub read_only: String,
}

/// A name Windows takes for a file or folder; else the reason.
pub fn good_name(name: &str) -> Result<()> {
    let stem = name.split('.').next().unwrap_or_default().trim_end().to_uppercase();
    let device = matches!(&stem[..], "CON" | "PRN" | "AUX" | "NUL") || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.ends_with(|c: char| ('1'..='9').contains(&c)));
    if name.trim().is_empty() { return Err("이름을 입력하세요.".into()) }
    if name.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|']) || name.chars().any(|c| c < ' ') { return Err("이름에 \\ / : * ? \" < > | 는 쓸 수 없습니다.".into()) }
    if name.ends_with(['.', ' ']) || name.starts_with(' ') || device { return Err(format!("Windows에서 쓸 수 없는 이름입니다: {name}")) }
    Ok(())
}
/// Makes an empty file or a folder, with the folders above it; `name` may hold `a/b/c.txt`. Never replaces anything.
pub fn create(dir: &Path, name: &str, folder: bool, text: &str) -> Result<String> {
    let name = name.replace('/', "\\");
    let parts: Vec<&str> = name.split('\\').collect();
    for p in &parts { good_name(p)?; }
    let at = plain(dir).join(&name);
    if fs::symlink_metadata(&at).is_ok() { return Err(format!("이미 있는 이름입니다: {}", at.display())) }
    let up = at.parent().unwrap_or(dir);
    fs::create_dir_all(up).map_err(|e| explain(up, "폴더를 만들", &e))?;
    if folder { fs::create_dir(&at).map_err(|e| explain(&at, "폴더를 만들", &e))? } else { fs::File::create_new(&at).and_then(|mut f| f.write_all(text.as_bytes())).map_err(|e| explain(&at, "파일을 만들", &e))? }
    Ok(at.to_string_lossy().into_owned())
}
/// Renames or moves; never replaces anything. A change of case only is fine.
pub fn rename(from: &Path, to: &Path) -> Result<()> {
    if to.components().any(|c| matches!(c, std::path::Component::ParentDir | std::path::Component::CurDir)) { return Err("이름에 . 이나 .. 은 쓸 수 없습니다.".into()) }
    let (from, to) = (plain(from), plain(to));
    good_name(&to.file_name().map(|n| n.to_string_lossy()).unwrap_or_default())?;
    let same = from.to_string_lossy().to_lowercase() == to.to_string_lossy().to_lowercase();
    if !same && fs::symlink_metadata(&to).is_ok() { return Err(format!("이미 있는 이름입니다: {}", to.display())) }
    if !same && to.starts_with(&from) { return Err("폴더를 자기 안으로 옮길 수 없습니다.".into()) }
    if let Some(up) = to.parent() { fs::create_dir_all(up).map_err(|e| explain(up, "폴더를 만들", &e))? }
    // A program that only looks around in the folder (git, a virus scanner) lets go of it soon.
    let mut tries = 0;
    loop {
        match fs::rename(&from, &to) {
            Err(e) if tries < 20 && matches!(e.raw_os_error(), Some(5 | 32)) => { tries += 1; std::thread::sleep(std::time::Duration::from_millis(100)); }
            r => return r.map_err(|e| explain(&from, "이름을 바꾸", &e)),
        }
    }
}
/// Into the recycle bin.
pub fn remove(path: &Path) -> Result<()> {
    let path = plain(path);
    if fs::symlink_metadata(&path).is_err() { return Err(format!("이미 없는 파일입니다: {}", path.display())) }
    trash::delete(&path).map_err(|e| format!("휴지통으로 옮기지 못했습니다: {}\n다른 프로그램이 사용 중인지 확인하세요. ({e})", path.display()))
}

/// Larger files are not opened or searched: the editor would need many times that much memory.
pub const MAX_SIZE: u64 = 50 * 1024 * 1024;

/// Direct children, folders first, then by name without regard to case. Hides .git, .svn, node_modules and target only when `all` is false.
pub fn list(dir: &Path, all: bool) -> Result<Vec<Entry>> {
    let dir = plain(dir);
    let mut found = Vec::new();
    for e in fs::read_dir(&dir).map_err(|e| explain(&dir, "폴더를 열", &e))? {
        // An entry that vanishes or cannot be looked at must not hide the others.
        let Ok(e) = e else { continue };
        let name = e.file_name().to_string_lossy().into_owned();
        if !all && matches!(name.as_str(), ".git" | ".svn" | "node_modules" | "target") { continue }
        let path = e.path();
        let dir = e.file_type().is_ok_and(|t| if t.is_symlink() { path.is_dir() } else { t.is_dir() });
        found.push((!dir, name.to_lowercase(), Entry { name, path: path.to_string_lossy().into_owned(), dir }));
    }
    found.sort_by(|a, b| (a.0, &a.1, &a.2.name).cmp(&(b.0, &b.1, &b.2.name)));
    Ok(found.into_iter().map(|f| f.2).collect())
}

/// Endings that Windows would run rather than show.
pub fn runs(ext: &str) -> bool { ["exe", "com", "bat", "cmd", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "msi", "msp", "msc", "scr", "pif", "cpl", "reg", "lnk", "url", "jar", "application", "appref-ms", "scf", "inf", "chm", "sh", "py", "pyw"].contains(&ext) }
/// A file as it is.
pub fn bytes(path: &Path) -> Result<Vec<u8>> { let path = plain(path); load(&path).map(|l| l.0) }

pub fn read(path: &Path) -> Result<Text> {
    let path = plain(path);
    let (bytes, locked) = load(&path)?;
    let d = decode(&bytes).ok_or_else(|| binary(&path))?;
    let read_only = match damage(&d, &bytes) {
        Some(why) => why,
        None if locked => "읽기 전용 속성이 있는 파일입니다. 고치려면 파일 속성에서 '읽기 전용'을 해제한 뒤 다시 여세요.".into(),
        None => String::new(),
    };
    Ok(Text { path: path.to_string_lossy().into_owned(), eol: Ends::of(&d.text).main().into(), encoding: d.encoding.into(), bom: d.bom, stamp: stamp(&bytes), read_only, text: unify(&d.text).into_owned() })
}

/// Writes to a temporary file beside it and swaps. Refuses when the file changed since `stamp`, and when a character does not exist in the encoding (names it). Returns the new stamp.
pub fn save(file: &Text) -> Result<String> {
    // One at a time, so that two saves of one file cannot both pass the check of the stamp.
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());

    if !file.read_only.is_empty() { return Err(format!("저장할 수 없습니다. {}", file.read_only)) }
    let mut path = plain(Path::new(&file.path));
    // Replacing a link would turn it into a file of its own; write to what it points at.
    if fs::symlink_metadata(&path).is_ok_and(|m| m.is_symlink()) { path = plain(&fs::canonicalize(&path).map_err(|e| explain(&path, "저장", &e))?) }
    let changed = || format!("다른 프로그램이 이 파일을 바꾸어 저장하지 않았습니다: {}\n고친 내용을 복사해 둔 뒤 파일을 다시 열어 반영하세요.", path.display());

    let (old, locked) = load(&path).map_err(|e| if path.exists() { e } else { format!("파일이 지워졌거나 옮겨져 저장하지 못했습니다: {}\n고친 내용을 복사해 둔 뒤 파일이 있는 곳을 확인하세요.", path.display()) })?;
    if stamp(&old) != file.stamp { return Err(changed()) }
    if locked { return Err(format!("읽기 전용 파일이라 저장하지 못했습니다: {}\n파일 속성에서 '읽기 전용'을 해제한 뒤 다시 저장하세요.", path.display())) }
    let was = decode(&old).ok_or_else(|| binary(&path))?;
    if let Some(why) = damage(&was, &old) { return Err(format!("저장할 수 없습니다. {why}")) }

    let new = encode(&with_ends(&unify(&file.text), &was.text, &file.eol), &file.encoding, file.bom)?;
    if new == old { return Ok(file.stamp.clone()) }

    let tmp = Temp::write(&path, &new).map_err(|e| explain(&path, "저장", &e))?;
    // Writing takes a moment on a slow disk; look again right before the swap.
    if fs::read(&path).map_err(|e| explain(&path, "저장", &e))? != old { return Err(changed()) }
    tmp.replace(&path).map_err(|e| explain(&path, "저장", &e))?;
    Ok(stamp(&new))
}

/// The text of a file with its line endings as they are.
pub struct Decoded<'a> { pub text: Cow<'a, str>, pub encoding: &'static str, pub bom: bool, /** some bytes were not valid and became U+FFFD */ pub lossy: bool }

/// Byte order mark, then valid UTF-8, then CP949. None for a binary file. Borrows when the bytes are UTF-8 already.
pub fn decode(bytes: &[u8]) -> Option<Decoded<'_>> {
    let some = |(text, lossy), encoding, bom| Some(Decoded { text, encoding, bom, lossy });
    if let Some((enc, skip)) = Encoding::for_bom(bytes) {
        let d = some(enc.decode_without_bom_handling(&bytes[skip..]), enc.name(), true)?;
        return (!d.text.contains('\0')).then_some(d);
    }
    if memchr::memchr(0, bytes).is_some() { return None }
    let korean = || EUC_KR.decode_without_bom_handling(bytes);
    let Ok(utf8) = std::str::from_utf8(bytes) else {
        let (utf8, kr) = (String::from_utf8_lossy(bytes), korean());
        // Neither fits: show the reading with less damage; the declaration decides a draw.
        let bad = |s: &str| s.matches('\u{FFFD}').count();
        let use_utf8 = kr.1 && (bad(&utf8), declared_korean(bytes)) < (bad(&kr.0), true);
        return if use_utf8 { some((utf8, true), "UTF-8", false) } else { some(kr, "EUC-KR", false) };
    };
    // English letters only are the same in both; the declaration decides for the first Korean letter that is typed.
    if utf8.is_ascii() && declared_korean(bytes) { return some((Cow::Borrowed(utf8), false), "EUC-KR", false) }
    // A few CP949 letters can look like valid UTF-8, though never like UTF-8 Hangul. Only then the declaration counts.
    if !utf8.is_ascii() && declared_korean(bytes) && !utf8.chars().any(|c| ('가'..='힣').contains(&c)) {
        let kr = korean();
        if !kr.1 { return some(kr, "EUC-KR", false) }
    }
    some((Cow::Borrowed(utf8), false), "UTF-8", false)
}

/// XML `encoding=`, JSP `pageEncoding=` or `charset=` at the start of a markup file.
fn declared_korean(bytes: &[u8]) -> bool {
    static DECLARED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?i-u)(?:encoding|charset)\s*=\s*["']?\s*([\w-]+)"#).unwrap());
    let head = &bytes[..bytes.len().min(2048)];
    if head.trim_ascii_start().first() != Some(&b'<') { return false }
    DECLARED.captures(head).is_some_and(|c| c[1].ends_with(b"949") || c[1].eq_ignore_ascii_case(b"euckr") || Encoding::for_label(&c[1]) == Some(EUC_KR))
}

/// Why saving would change bytes nobody edited, if it would.
fn damage(d: &Decoded, bytes: &[u8]) -> Option<String> {
    let line = if d.lossy {
        d.text.find('\u{FFFD}').map_or(1, |i| line_at(&d.text, i))
    } else if d.encoding == "UTF-8" || encode(&d.text, d.encoding, d.bom).is_ok_and(|b| b == bytes) {
        return None;
    } else { 1 };
    Some(format!("{line}번째 줄부터 {} 인코딩으로 읽을 수 없는 글자가 있습니다. 저장하면 원본이 깨지므로 보기만 할 수 있습니다. 원래 인코딩을 확인해 UTF-8로 변환한 뒤 다시 여세요.", d.encoding))
}

fn encode(text: &str, encoding: &str, bom: bool) -> Result<Vec<u8>> {
    let utf16 = |to: fn(u16) -> [u8; 2]| std::iter::once(0xFEFF).chain(text.encode_utf16()).flat_map(to).collect();
    Ok(match encoding {
        "UTF-8" => [if bom { &b"\xEF\xBB\xBF"[..] } else { b"" }, text.as_bytes()].concat(),
        // Always with the mark: without it the file could not be recognized again.
        e if e == UTF_16LE.name() => utf16(u16::to_le_bytes),
        e if e == UTF_16BE.name() => utf16(u16::to_be_bytes),
        "EUC-KR" => {
            let (bytes, _, bad) = EUC_KR.encode(text);
            if bad {
                let mut one = [0; 4];
                let (i, c) = text.char_indices().find(|(_, c)| EUC_KR.encode(c.encode_utf8(&mut one)).2).unwrap_or((0, '?'));
                return Err(format!("{}번째 줄의 '{c}'(U+{:04X}) 글자는 이 파일의 인코딩 EUC-KR(CP949)에 없어 저장하지 못했습니다.\n그 글자를 지우거나 다른 글자로 바꾼 뒤 다시 저장하세요.", line_at(text, i), c as u32));
            }
            bytes.into_owned()
        }
        other => return Err(format!("알 수 없는 인코딩({other})이라 저장하지 못했습니다. 파일을 다시 연 뒤 저장하세요.")),
    })
}

/// Line number (from 1) of a byte offset, with \r\n, \n and a lone \r each ending a line, as in the editor.
fn line_at(text: &str, at: usize) -> usize { unify(&text[..at]).matches('\n').count() + 1 }

fn unify(s: &str) -> Cow<'_, str> { if s.contains('\r') { s.replace("\r\n", "\n").replace('\r', "\n").into() } else { s.into() } }

struct Ends { crlf: usize, lf: usize, cr: usize }
impl Ends {
    fn of(s: &str) -> Self {
        let crlf = s.matches("\r\n").count();
        Self { crlf, lf: s.matches('\n').count() - crlf, cr: s.matches('\r').count() - crlf }
    }
    fn main(&self) -> &'static str {
        // A file of one line says nothing; follow the system then.
        if self.crlf + self.lf == 0 { return if cfg!(windows) { "\r\n" } else { "\n" } }
        if self.crlf >= self.lf { "\r\n" } else { "\n" }
    }
}

/// Splits off the ending of each line; the last line has none.
fn lines(s: &str) -> (Vec<&str>, Vec<&str>) {
    let (mut text, mut ends, mut from) = (vec![], vec![], 0);
    for i in memchr::memchr2_iter(b'\n', b'\r', s.as_bytes()) {
        if i < from { continue }
        let end = if s[i..].starts_with("\r\n") { 2 } else { 1 };
        text.push(&s[from..i]);
        ends.push(&s[i..i + end]);
        from = i + end;
    }
    text.push(&s[from..]);
    (text, ends)
}

/// `new` (only \n) with the endings of `old`: a line that was there keeps its own, so that a file with mixed endings shows no false changes.
fn with_ends(new: &str, old: &str, eol: &str) -> String {
    let eol = if eol == "\r\n" { "\r\n" } else { "\n" };
    let had = Ends::of(old);
    if eol != had.main() || had.cr + had.lf.min(had.crlf) == 0 { return if eol == "\n" { new.into() } else { new.replace('\n', eol) } }
    let fresh = if had.cr > had.crlf + had.lf { "\r" } else { eol };

    let ((old, old_ends), new) = (lines(old), new.split('\n').collect::<Vec<_>>());
    let mut ends = vec![fresh; new.len()];
    // The deadline only makes the comparison coarser for two very different texts, never wrong.
    for op in similar::capture_diff_slices_deadline(Algorithm::Myers, &old, &new, Some(Instant::now() + Duration::from_secs(1))) {
        // A replaced line also keeps the ending of the line it replaces.
        if matches!(op.tag(), DiffTag::Equal | DiffTag::Replace) {
            for (o, n) in op.old_range().zip(op.new_range()) { if let Some(e) = old_ends.get(o) { ends[n] = e } }
        }
    }
    *ends.last_mut().unwrap() = "";
    new.into_iter().zip(ends).flat_map(|(l, e)| [l, e]).collect()
}

/// All bytes, and whether the read-only attribute is set.
fn load(path: &Path) -> Result<(Vec<u8>, bool)> {
    let fail = |e: io::Error| explain(path, "파일을 열", &e);
    let meta = fs::metadata(path).map_err(fail)?;
    if meta.is_dir() { return Err(format!("파일이 아니라 폴더입니다: {}\n폴더 안의 파일을 고르세요.", path.display())) }
    let big = || format!("50MB가 넘는 파일은 열 수 없습니다: {}\n대용량 파일을 지원하는 다른 편집기로 여세요.", path.display());
    if meta.len() > MAX_SIZE { return Err(big()) }
    let mut bytes = Vec::with_capacity(meta.len() as usize + 1);
    // The file may be growing (a log); the limit holds all the same.
    fs::File::open(path).map_err(fail)?.take(MAX_SIZE + 1).read_to_end(&mut bytes).map_err(fail)?;
    if bytes.len() as u64 > MAX_SIZE { return Err(big()) }
    Ok((bytes, meta.permissions().readonly()))
}

fn stamp(bytes: &[u8]) -> String {
    let mut h = DefaultHasher::new();
    h.write(bytes);
    format!("{:x}-{:016x}", bytes.len(), h.finish())
}

fn binary(path: &Path) -> String { format!("텍스트가 아닌 파일이라 열 수 없습니다: {}\n이 형식을 지원하는 프로그램으로 여세요.", path.display()) }

/// An ordinary Windows path: no \\?\ in front, only backslashes. "C:" means the root, not the current folder of that drive.
pub fn plain(path: &Path) -> PathBuf {
    if !cfg!(windows) { return path.into() }
    // A name that is not valid Unicode cannot be rewritten as text; leave it.
    let Some(s) = path.to_str() else { return path.into() };
    let s = s.replace('/', "\\");
    let s = match s.strip_prefix(r"\\?\UNC\") { Some(r) => format!(r"\\{r}"), None => s.strip_prefix(r"\\?\").filter(|r| r.as_bytes().get(1) == Some(&b':')).unwrap_or(&s).to_string() };
    if s.len() == 2 && s.ends_with(':') { (s + "\\").into() } else { s.into() }
}

/// "{what}지 못했습니다" and what to do about it.
fn explain(path: &Path, what: &str, e: &io::Error) -> String {
    let what = if what == "저장" { "저장하" } else { what };
    let hint = match (e.kind(), e.raw_os_error()) {
        // Sharing and lock violations on Windows
        (_, Some(32 | 33)) if cfg!(windows) => "다른 프로그램이 사용 중입니다. 그 프로그램을 닫고 다시 시도하세요.".into(),
        (ErrorKind::NotFound, _) => "없는 경로입니다. 옮겨지거나 지워지지 않았는지 확인하세요.".into(),
        (ErrorKind::PermissionDenied, _) => "권한이 없거나 다른 프로그램이 사용 중입니다. 사용 중인 프로그램을 닫거나 파일과 폴더의 권한을 확인한 뒤 다시 시도하세요.".into(),
        (ErrorKind::NotADirectory, _) => "폴더가 아닙니다. 폴더를 고르세요.".into(),
        (ErrorKind::StorageFull, _) => "디스크 공간이 부족합니다. 공간을 비운 뒤 다시 시도하세요.".into(),
        _ => format!("디스크나 네트워크 연결을 확인한 뒤 다시 시도하세요. ({e})"),
    };
    format!("{what}지 못했습니다: {}\n{hint}", path.display())
}

/// A finished copy beside the file; removed unless it takes the file's place.
struct Temp(PathBuf);
impl Temp {
    fn write(target: &Path, bytes: &[u8]) -> io::Result<Self> {
        static COUNT: AtomicU32 = AtomicU32::new(0);
        // A short name of its own: the name of the file may already have the greatest length.
        let tmp = target.with_file_name(format!(".lane-{}-{}.tmp", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed)));
        let mut f = fs::File::create_new(&tmp)?;
        let tmp = Self(tmp);
        // On an error `f` must be closed before `tmp` is removed; locals drop in reverse order, so close it by hand.
        let done = f.write_all(bytes).and_then(|()| f.sync_all());
        drop(f);
        done.map(|()| tmp)
    }
    fn replace(self, target: &Path) -> io::Result<()> {
        let mut tries = 0;
        loop {
            match swap(&self.0, target) {
                // Virus scanners hold a new file for a moment.
                Err(e) if tries < 10 && (e.kind() == ErrorKind::PermissionDenied || matches!(e.raw_os_error(), Some(32 | 33 | 1175))) => { tries += 1; std::thread::sleep(Duration::from_millis(30)) }
                r => return r,
            }
        }
    }
}
/// Unlike a rename, this keeps the access rights, attributes, creation time and alternate streams of the old file.
fn swap(new: &Path, target: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" { fn ReplaceFileW(old: *const u16, new: *const u16, backup: *const u16, flags: u32, a: *const u8, b: *const u8) -> i32; }
    // With the \\?\ prefix, because the plain form ends at 260 characters.
    let wide = |p: &Path| -> io::Result<Vec<u16>> {
        let p: Vec<u16> = std::path::absolute(p)?.as_os_str().encode_wide().collect();
        let is = |s: &str| p.starts_with(&s.encode_utf16().collect::<Vec<_>>());
        let (prefix, cut) = if is(r"\\?\") { ("", 0) } else if is(r"\\") { (r"\\?\UNC\", 2) } else { (r"\\?\", 0) };
        Ok(prefix.encode_utf16().chain(p[cut..].iter().copied()).chain([0]).collect())
    };
    let (t, n) = (wide(target)?, wide(new)?);
    // SAFETY: both names end with a zero and live until the call returns; the other pointers may be null.
    if unsafe { ReplaceFileW(t.as_ptr(), n.as_ptr(), std::ptr::null(), 0, std::ptr::null(), std::ptr::null()) } != 0 { return Ok(()) }
    match io::Error::last_os_error() {
        // Not every network drive knows this call.
        e if matches!(e.raw_os_error(), Some(1 | 50 | 120)) => fs::rename(new, target),
        e => Err(e),
    }
}
impl Drop for Temp {
    // After a successful swap there is nothing left to remove.
    fn drop(&mut self) { let _ = fs::remove_file(&self.0); }
}
