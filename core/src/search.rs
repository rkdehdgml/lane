//! Finding files by name and text in files, over all processor cores.
use crate::{Result, files::{MAX_SIZE, decode, plain}};
use ignore::{WalkBuilder, WalkState};
use rayon::prelude::*;
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Mutex, atomic::{AtomicBool, Ordering::Relaxed}},
};

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
/// `folder` is relative to the root of the search, "" for the root itself.
pub struct FileHit { pub name: String, pub path: String, pub folder: String }

#[derive(Serialize, Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Query { pub text: String, pub case: bool, pub word: bool, pub regex: bool, /** "*.java, *.xml"; empty = all */ pub files: String }

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
/// `line` from 1. `from` and `to` are UTF-16 offsets into `text` (the line, cut to 400 characters around the hit).
pub struct TextHit { pub path: String, pub line: u32, pub text: String, pub from: u32, pub to: u32 }

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TextHits { pub hits: Vec<TextHit>, /** files with a hit in `hits` */ pub files: u32, /** true when stopped at `max` */ pub more: bool }

/// Best matches first: exact, prefix, camel case (MbrMng -> EgovMberManageController), substring, letters in order from the start of a word (mbrmng).
/// An empty text finds nothing. When `stop` is set, returns what was found until then.
pub fn files(root: &Path, text: &str, max: usize, stop: &AtomicBool) -> Result<Vec<FileHit>> {
    let root = folder(root)?;
    let text = text.trim();
    if text.is_empty() || max == 0 { return Ok(vec![]) }
    let (lower, typed) = (text.to_lowercase(), text.chars().collect::<Vec<_>>());
    let camel = typed.iter().any(|c| c.is_uppercase());
    let mut found = walk(&root, stop, |path| {
        let name = path.file_name()?.to_string_lossy().into_owned();
        let low = name.to_lowercase();
        let rank = if low == lower || low.rsplit_once('.').is_some_and(|(stem, _)| stem == lower) { 0 }
            else if low.starts_with(&lower) { 1 }
            else if camel && camel_match(&name, &typed) { 2 }
            else if low.contains(&lower) { 3 }
            else if !camel && typed.len() > 2 && loose(&name, &typed) { 4 }
            else { return None };
        // Of equally good names the shorter one is nearer to what was typed.
        Some(((rank, low.chars().count(), low, path.to_string_lossy().into_owned()), name))
    });
    found.sort_unstable();
    found.truncate(max);
    Ok(found.into_iter().map(|((.., path), name)| {
        let folder = Path::new(&path).parent().and_then(|p| p.strip_prefix(&root).ok()).unwrap_or(Path::new("")).to_string_lossy().into_owned();
        FileHit { name, path, folder }
    }).collect())
}

/// An empty text finds nothing. Matches never span lines, and empty matches of a regex (`a*`) do not count.
/// When `stop` is set, returns what was found until then with `more` true.
pub fn text(root: &Path, q: &Query, max: usize, stop: &AtomicBool) -> Result<TextHits> {
    let root = folder(root)?;
    let mut out = TextHits { hits: vec![], files: 0, more: false };
    if q.text.is_empty() || max == 0 { return Ok(out) }
    let (re, names) = (pattern(q)?, name_filter(&q.files)?);
    let mut paths = walk(&root, stop, |path| {
        let rel = path.strip_prefix(&root).unwrap_or(path).to_string_lossy().replace('\\', "/");
        (!is_binary_name(path) && names.as_ref().is_none_or(|n| n.is_match(&rel))).then(|| (path.to_string_lossy().into_owned(), path.to_path_buf()))
    });
    paths.sort_unstable();
    // Big files one at a time, or every core could hold 50 MB at once.
    let big = Mutex::new(());
    // In blocks, so that the search ends soon after `max` and still keeps the first hits in order.
    for block in paths.chunks(128) {
        let room = max - out.hits.len();
        let found: Vec<_> = block.par_iter().map(|(name, path)| in_file(name, path, &re, room + 1, &big, stop)).collect();
        for mut hits in found {
            let room = max - out.hits.len();
            if hits.len() > room { out.more = true; hits.truncate(room) }
            out.files += u32::from(!hits.is_empty());
            out.hits.append(&mut hits);
            if out.more { return Ok(out) }
        }
        if stop.load(Relaxed) { break }
    }
    out.more = stop.load(Relaxed);
    Ok(out)
}

fn folder(root: &Path) -> Result<PathBuf> {
    let root = plain(root);
    if root.is_dir() { Ok(root) } else { Err(format!("검색할 폴더가 없습니다: {}\n폴더가 옮겨지거나 지워지지 않았는지 확인한 뒤 다시 여세요.", root.display())) }
}

/// What `pick` returns for every file below `root`, in no order.
fn walk<T: Send>(root: &Path, stop: &AtomicBool, pick: impl Fn(&Path) -> Option<T> + Sync) -> Vec<T> {
    let found = Mutex::new(vec![]);
    let top = root.to_path_buf();
    // No ignore files: whoever maintains the project also looks for files that are not under version control.
    WalkBuilder::new(root).standard_filters(false).filter_entry(move |e| {
        if e.depth() == 0 || !e.file_type().is_some_and(|t| t.is_dir()) { return true }
        match e.file_name().to_str() {
            Some(".git" | ".svn" | "node_modules") => false,
            // Build output, but inside a source folder it is an ordinary package name.
            Some("target" | "bin") => e.path().strip_prefix(&top).is_ok_and(|p| p.iter().any(|d| d == "src")),
            _ => true,
        }
    }).build_parallel().run(|| Box::new(|e| {
        if stop.load(Relaxed) { return WalkState::Quit }
        // A folder that cannot be read is left out; the rest is still worth finding.
        if let Ok(e) = e && e.file_type().is_some_and(|t| t.is_file()) && let Some(t) = pick(e.path()) {
            found.lock().unwrap_or_else(|p| p.into_inner()).push(t);
        }
        WalkState::Continue
    }));
    found.into_inner().unwrap_or_else(|p| p.into_inner())
}

/// All letters in this order, with gaps, the first one at the start of a word.
fn loose(name: &str, typed: &[char]) -> bool {
    let name: Vec<char> = name.chars().collect();
    let same = |a: char, b: char| a == b || a.to_lowercase().eq(b.to_lowercase());
    (0..name.len()).any(|i| {
        let start = i == 0 || name[i].is_uppercase() || !name[i - 1].is_alphanumeric();
        let mut rest = name[i..].iter();
        start && same(name[i], typed[0]) && typed.iter().all(|&c| rest.any(|&n| same(n, c)))
    })
}

/// Every capital typed (and the first letter) starts a word of the name; the letters after it follow in the same word, with gaps allowed.
fn camel_match(name: &str, typed: &[char]) -> bool {
    let name: Vec<char> = name.chars().collect();
    let starts = |i: usize| name[i].is_uppercase() || i == 0 || (name[i].is_alphanumeric() && !name[i - 1].is_alphanumeric());
    let same = |a: char, b: char| a == b || a.to_lowercase().eq(b.to_lowercase());
    // All places where the last typed letter can stand, so that no wrong first choice hides a match.
    let mut at: Vec<usize> = (0..name.len()).filter(|&i| starts(i) && same(name[i], typed[0])).collect();
    for &c in &typed[1..] {
        let Some(&first) = at.first() else { return false };
        at = if c.is_uppercase() {
            (first + 1..name.len()).filter(|&i| starts(i) && same(name[i], c)).collect()
        } else {
            let mut open = false;
            let mut next = vec![];
            for (i, &n) in name.iter().enumerate().skip(first) {
                if starts(i) { open = false }
                if open && same(n, c) { next.push(i) }
                if at.binary_search(&i).is_ok() { open = true }
            }
            next
        };
    }
    !at.is_empty()
}

fn pattern(q: &Query) -> Result<Regex> {
    let build = |p: &str| RegexBuilder::new(p).case_insensitive(!q.case).build().map_err(|e| {
        let e = e.to_string();
        let hint = if e.contains("look-around") || e.contains("backreferences") { "앞뒤 탐색 (?=, (?!, (?<= 과 역참조 \\1 은 쓸 수 없습니다. 빼고 다시 검색하세요." }
            else if e.contains("size limit") { "반복 횟수가 너무 큽니다. {숫자}를 줄여 다시 검색하세요." }
            else { "괄호 ( ) [ ] { }의 짝과 \\ * + ? 의 위치를 확인하세요. 글자 그대로 찾으려면 정규식 옵션을 끄세요." };
        format!("정규식이 올바르지 않습니다: {}\n{hint}", q.text)
    });
    let p = if q.regex { q.text.clone() } else { regex::escape(&q.text) };
    let re = build(&p)?;
    // Half boundaries, so that text which begins or ends with a sign, such as #{id}, is found as well.
    if q.word { build(&format!(r"\b{{start-half}}(?:{p})\b{{end-half}}")) } else { Ok(re) }
}

/// "*.java, *.xml" as one expression for the path relative to the root (with /); None = all files.
fn name_filter(files: &str) -> Result<Option<Regex>> {
    let globs: Vec<String> = files.split([',', ';']).map(str::trim).filter(|g| !g.is_empty()).map(|g| {
        let g = regex::escape(&g.replace('\\', "/")).replace(r"\*\*", ".*").replace(r"\*", "[^/]*").replace(r"\?", "[^/]");
        // ".java" is meant as "*.java".
        if g.starts_with(r"\.") { format!("[^/]*{g}") } else { g }
    }).collect();
    if globs.is_empty() { return Ok(None) }
    RegexBuilder::new(&format!("(?:^|/)(?:{})$", globs.join("|"))).case_insensitive(true).build().map(Some)
        .map_err(|_| format!("파일 이름 조건이 너무 깁니다: {files}\n*.java, *.xml 처럼 짧게 적으세요."))
}

/// Saves reading files that are never text.
fn is_binary_name(path: &Path) -> bool {
    const EXT: &[&str] = &["7z", "avi", "bmp", "class", "db", "dll", "doc", "docx", "ear", "eot", "exe", "gif", "gz", "hwp", "hwpx", "ico", "jar", "jpeg", "jpg", "mp3", "mp4", "otf", "pdf", "png", "ppt", "pptx", "so", "tar", "tgz", "ttf", "war", "webp", "woff", "woff2", "xls", "xlsx", "zip"];
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| EXT.contains(&e.to_ascii_lowercase().as_str()))
}

/// The first `max` hits of one file. Unreadable, binary and over-long files have none.
fn in_file(name: &str, path: &Path, re: &Regex, max: usize, big: &Mutex<()>, stop: &AtomicBool) -> Vec<TextHit> {
    let mut hits = vec![];
    if stop.load(Relaxed) { return hits }
    let Ok(f) = fs::File::open(path) else { return hits };
    let size = f.metadata().map_or(0, |m| m.len());
    if size > MAX_SIZE { return hits }
    let _one = (size > 4 << 20).then(|| big.lock().unwrap_or_else(|p| p.into_inner()));
    if stop.load(Relaxed) { return hits }
    let mut bytes = Vec::with_capacity(size as usize + 1);
    if f.take(MAX_SIZE).read_to_end(&mut bytes).is_err() { return hits }
    let Some(d) = decode(&bytes) else { return hits };

    let (mut rest, mut line) = (&*d.text, 0);
    loop {
        line += 1;
        // The same line ends as in the editor: \r\n, \n and a lone \r.
        let end = memchr::memchr2(b'\n', b'\r', rest.as_bytes());
        let row = &rest[..end.unwrap_or(rest.len())];
        for m in re.find_iter(row) {
            if stop.load(Relaxed) { return hits }
            if m.is_empty() { continue }
            hits.push(cut(name, line, row, m.start(), m.end()));
            if hits.len() == max { return hits }
        }
        let Some(end) = end else { return hits };
        if stop.load(Relaxed) { return hits }
        rest = &rest[end + if rest[end..].starts_with("\r\n") { 2 } else { 1 }..];
    }
}

/// At most 400 characters of the line, with some of what stands before the hit.
fn cut(path: &str, line: u32, row: &str, from: usize, to: usize) -> TextHit {
    const WIDTH: usize = 400;
    // Byte offset `n` characters before / after `i`; looks only at that part, because a minified line can have megabytes.
    let back = |i: usize, n: usize| if n == 0 { i } else { row[..i].char_indices().rev().take(n).last().map_or(i, |c| c.0) };
    let ahead = |i: usize, n: usize| row[i..].char_indices().nth(n).map_or(row.len(), |c| i + c.0);
    let (start, end) = if row.len() <= WIDTH { (0, row.len()) } else {
        // Near the end of the line the free room goes to the front.
        let after = row[from..].chars().take(WIDTH).count();
        let start = back(from, (WIDTH - after).max(100));
        (start, ahead(start, WIDTH))
    };
    let units = |s: &str| s.encode_utf16().count() as u32;
    let first = units(&row[start..from]);
    TextHit { path: path.into(), line, text: row[start..end].into(), from: first, to: first + units(&row[from..to.min(end)]) }
}
