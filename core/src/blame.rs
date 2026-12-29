//! What Git knows of one file: its text at the last commit, and who changed which line last.
use crate::{Result, files, git};
use serde::Serialize;
use std::{collections::HashMap, path::Path};

/// Lines that one commit left behind.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Piece { /** from 1 */ pub line: u32, pub count: u32, /** "" where nothing is committed yet */ pub author: String, /** seconds since 1970 */ pub time: i64, /** the author is whoever commits here */ pub mine: bool }
#[derive(Serialize, Debug, Clone, PartialEq, Default)]
pub struct Past { /** the text at the last commit; none for a file Git does not know */ pub base: Option<String>, pub pieces: Vec<Piece> }

/// Empty for a file outside of any repository.
pub fn past(path: &Path) -> Result<Past> {
    let path = files::plain(path);
    let Some(dir) = path.parent() else { return Ok(Past::default()) };
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else { return Ok(Past::default()) };
    if git::top(dir)?.is_none() { return Ok(Past::default()) }
    let own = format!("HEAD:./{name}");
    let was = git::git(dir, &["show", &own], None)?;
    // A new file, or a repository without a commit.
    if !was.ok { return Ok(Past::default()) }
    let git::Side::Text(base) = git::side(Some(was.out)) else { return Ok(Past::default()) };
    let me = git::git(dir, &["config", "user.email"], None).map(|o| String::from_utf8_lossy(&o.out).trim().to_lowercase()).unwrap_or_default();
    let said = git::git(dir, &["blame", "--porcelain", "--", name], None)?;
    Ok(Past { base: Some(base), pieces: if said.ok { pieces(&String::from_utf8_lossy(&said.out), &me) } else { Vec::new() } })
}
/// Reads `git blame --porcelain`: a commit tells its author only the first time it comes.
pub fn pieces(said: &str, me: &str) -> Vec<Piece> {
    let mut known: HashMap<&str, (String, i64, bool)> = HashMap::new();
    let (mut out, mut id): (Vec<(&str, u32)>, &str) = (Vec::new(), "");
    for l in said.lines() {
        if l.starts_with('\t') { continue }
        let mut w = l.splitn(2, ' ');
        let (first, rest) = (w.next().unwrap_or(""), w.next().unwrap_or(""));
        if first.len() >= 40 && first.bytes().all(|b| b.is_ascii_hexdigit()) {
            id = first;
            if let Some(n) = rest.split(' ').nth(1).and_then(|n| n.parse().ok()) { out.push((id, n)) }
            continue
        }
        let k = known.entry(id).or_default();
        match first {
            "author" => k.0 = rest.to_string(),
            "author-mail" => k.2 = !me.is_empty() && rest.trim_matches(['<', '>']).to_lowercase() == me,
            "author-time" => k.1 = rest.parse().unwrap_or(0),
            _ => {}
        }
    }
    let mut all: Vec<(&str, Piece)> = Vec::new();
    for (id, line) in out {
        if let Some((last, p)) = all.last_mut() && *last == id && p.line + p.count == line { p.count += 1; continue }
        let k = known.get(id).cloned().unwrap_or_default();
        let open = id.bytes().all(|b| b == b'0');
        all.push((id, Piece { line, count: 1, author: if open { String::new() } else { k.0 }, time: k.1, mine: open || k.2 }));
    }
    all.into_iter().map(|a| a.1).collect()
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn who_changed_what() {
        let (a, b, z) = ("a".repeat(40), "b".repeat(40), "0".repeat(40));
        let said = format!("{a} 1 1 2\nauthor 김\nauthor-mail <Me@x>\nauthor-time 100\nfilename f\n\tone\n{a} 2 2\n\ttwo\n{b} 1 3 1\nauthor Lee\nauthor-mail <l@x>\nauthor-time 200\n\tauthor no\n{a} 3 4 1\n\tthree\n{z} 5 5 1\nauthor Not Committed Yet\nauthor-mail <not.committed.yet>\n\tnew\n");
        let p = pieces(&said, "me@x");
        assert_eq!(p.iter().map(|p| (p.line, p.count, p.author.as_str(), p.time, p.mine)).collect::<Vec<_>>(), [(1, 2, "김", 100, true), (3, 1, "Lee", 200, false), (4, 1, "김", 100, true), (5, 1, "", 0, true)]);
    }
}
