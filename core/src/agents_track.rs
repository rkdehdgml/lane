//! What a session changed in a file, apart from what others changed in it meanwhile.
use super::text_of;
use crate::git::Sides;
use similar::{Algorithm, DiffOp, capture_diff_slices};
use std::{collections::HashMap, path::Path};

/// `base`: how the file would look without the session. `last`: how it was when looked at last. `busy`: a tool may be writing now.
struct Seen { path: String, base: String, last: String, busy: bool, wrote: bool }
#[derive(Default)]
pub(super) struct Track { all: HashMap<(String, String), Seen> }

/// The changes from `last` to `now` were made by others, so they belong into `base` too. Where both changed the same lines, the later ones win.
pub(super) fn rebase(base: &str, last: &str, now: &str) -> String {
    if last == now { return base.into() }
    let (b, l, n): (Vec<&str>, Vec<&str>, Vec<&str>) = (base.split_inclusive('\n').collect(), last.split_inclusive('\n').collect(), now.split_inclusive('\n').collect());
    let steps = |to: &[&str]| capture_diff_slices(Algorithm::Myers, &l, to).into_iter().filter(|o| !matches!(o, DiffOp::Equal { .. })).map(|o| (o.old_range(), o.new_range())).collect::<Vec<_>>();
    let (theirs, own) = (steps(&n), steps(&b));
    let mut all: Vec<_> = theirs.iter().map(|(at, to)| (at.clone(), &n[to.clone()])).collect();
    all.extend(own.iter().filter(|(at, _)| !theirs.iter().any(|(o, _)| at.start <= o.end && o.start <= at.end)).map(|(at, to)| (at.clone(), &b[to.clone()])));
    all.sort_by_key(|(at, _)| (at.start, at.end));
    let (mut out, mut i) = (String::with_capacity(now.len()), 0);
    for (at, lines) in all { l[i..at.start].iter().chain(lines).for_each(|s| out.push_str(s)); i = at.end }
    l[i..].iter().for_each(|s| out.push_str(s));
    out
}

fn key(session: &str, path: &str) -> (String, String) { (session.into(), path.replace('/', "\\").to_lowercase()) }
impl Track {
    pub fn before(&mut self, session: &str, path: &str) {
        let now = text_of(Path::new(path));
        // Something is there that cannot be compared.
        if now.is_none() && Path::new(path).exists() { self.all.remove(&key(session, path)); return }
        let now = now.unwrap_or_default();
        let s = self.all.entry(key(session, path)).or_insert_with(|| Seen { path: path.into(), base: now.clone(), last: now.clone(), busy: false, wrote: false });
        s.base = rebase(&s.base, &s.last, &now);
        s.last = now;
        s.busy = true;
    }
    pub fn after(&mut self, session: &str, path: &str) {
        let Some(s) = self.all.get_mut(&key(session, path)) else { return };
        if let Some(now) = text_of(Path::new(path)) { s.last = now }
        s.busy = false;
        s.wrote = true;
    }
    pub fn quiet(&mut self, session: &str) { for ((o, _), s) in &mut self.all { if o == session { s.busy = false } } }
    pub fn sides(&mut self, session: &str, path: &str) -> Option<Sides> {
        let s = self.all.get_mut(&key(session, path)).filter(|s| s.wrote)?;
        let now = text_of(Path::new(path)).unwrap_or_default();
        if !s.busy { s.base = rebase(&s.base, &s.last, &now); s.last = now.clone() }
        (s.base != now).then(|| Sides { old: s.base.clone(), new: now, note: String::new() })
    }
    /// `base` is what counts as the file without the session from now on.
    pub fn settle(&mut self, session: &str, path: &str, base: &str) { if let Some(s) = self.all.get_mut(&key(session, path)) { s.base = base.into() } }
    pub fn files(&self, session: &str) -> Vec<String> { let mut f: Vec<_> = self.all.iter().filter(|((o, _), s)| o == session && s.wrote).map(|(_, s)| s.path.clone()).collect(); f.sort(); f }
    pub fn forget(&mut self, session: &str) { self.all.retain(|(o, _), _| o != session) }
}
