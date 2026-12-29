//! The way of a request: URL -> controller -> service -> mapper (SQL) -> JSP, read from the sources of a Spring MVC / eGovFrame project.
//!
//! `scan` reduces every file to a few facts, `link` joins them into a call graph, `endpoints` and `steps` only look things up.
//! A step that cannot be told from the sources is left out, never guessed.
use crate::Result;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Step { /** url | controller | service | mapper | sql | table | view */ pub kind: String, pub label: String, pub path: String, /** from 1; 0 = only the file is known */ pub line: u32 }

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Endpoint { pub url: String, /** GET, POST or "" for any */ pub method: String, pub label: String, pub path: String, pub line: u32 }

/// Every request mapping of the project, ordered by URL.
///
/// A handler with several URLs or HTTP methods gives one entry for each pair. A URL that is put together from something the
/// sources do not tell is left out. `line` is the line of the method name. Sources below `src/test` do not count.
pub fn endpoints(root: &Path) -> Result<Vec<Endpoint>> { Ok(cache::project(root)?.links.endpoints.clone()) }

/// The steps of the request the given place (controller method, SQL statement or JSP) belongs to; empty when it belongs to none.
///
/// One request is told as one chain. Where the sources offer several, the choice is always the same:
/// - Of several requests that reach the place: the one with the fewest calls in between, then the one whose method name begins
///   most like the name at the place, then the first by URL. For a JSP, requests that end with it come before those
///   that only show it on the way (a login page, a failed check).
/// - Of several calls in a method: one that leads to an SQL statement, then the one whose name begins most like the method's
///   own, then the one that shares the longest part with it, then the one whose class is named most like the controller, then the first in the source.
/// - Of several views: the last in the source, as the ones before are usually guards. If that can only be a redirect, a forward or
///   a name without a page file, there is no view step. Of several values of one return, the last that is a page; none
///   when one of them cannot be read.
/// - Of several files with the same statement (one per database): the one for the database named by a `...DbType` property, then the
///   first by path. A place inside one of the other files keeps that file.
/// - Of several classes for an interface: the bean named at the field, then `@Primary`, the bean named like the field, and `<Interface>Impl`;
///   when none of these decides, the chain ends at the interface.
pub fn steps(root: &Path, path: &Path, line: u32) -> Result<Vec<Step>> {
    let p = cache::project(root)?;
    Ok(p.rel(path).map(|f| p.steps(&f, line)).unwrap_or_default())
}

/// The tables a statement reads or writes, in the order they appear. `xml`: the file it stands in, for its `<include>`s.
pub fn tables(statement: &str, xml: &str) -> Vec<String> {
    let mut text = statement.to_string();
    for _ in 0..4 {
        let Some(at) = text.find("<include") else { break };
        let Some(end) = text[at..].find('>').map(|e| at + e + 1) else { break };
        let id = attribute(&text[at..end], "refid").map(|r| r.rsplit('.').next().unwrap_or(r).to_string());
        let part = id.and_then(|id| xml.match_indices("<sql").find_map(|(i, _)| {
            let open = i + xml[i..].find('>')? + 1;
            (attribute(&xml[i..open], "id")? == id).then(|| xml[open..].split("</sql").next().unwrap_or("").to_string())
        })).unwrap_or_default();
        text.replace_range(at..end, &format!(" {part} "));
    }
    let mut words: Vec<String> = Vec::new();
    let mut c = text.char_indices().peekable();
    while let Some((i, ch)) = c.next() {
        let skip = |to: &str| text[i..].find(to).map_or(text.len(), |e| i + e + to.len());
        let end = match ch {
            '<' if text[i..].starts_with("<!--") => skip("-->"),
            '<' if text[i..].starts_with("<![CDATA[") => i + 9,
            ']' if text[i..].starts_with("]]>") => i + 3,
            // A tag starts with a letter; elsewhere this only compares.
            '<' if text[i + 1..].starts_with(|n: char| n == '/' || n.is_ascii_alphabetic()) => skip(">"),
            '-' if text[i..].starts_with("--") => skip("\n"),
            '/' if text[i..].starts_with("/*") => skip("*/"),
            '#' | '$' if text[i + 1..].starts_with('{') => { words.push("?".into()); skip("}") }
            '\'' => { words.push("?".into()); i + 1 + text[i + 1..].find('\'').map_or(text.len() - i - 1, |e| e + 1) }
            _ if ch.is_alphanumeric() || matches!(ch, '_' | '"' | '`' | '[') => {
                let e = text[i..].find(|n: char| !(n.is_alphanumeric() || matches!(n, '_' | '$' | '.' | '"' | '`' | '[' | ']'))).map_or(text.len(), |e| i + e);
                words.push(text[i..e].chars().filter(|n| !matches!(n, '"' | '`' | '[' | ']')).collect());
                e
            }
            '(' | ')' | ',' => { words.push(ch.into()); i + 1 }
            _ => i + ch.len_utf8(),
        };
        while c.peek().is_some_and(|n| n.0 < end) { c.next(); }
    }
    let up: Vec<String> = words.iter().map(|w| w.to_uppercase()).collect();
    let is = |i: usize, w: &str| up.get(i).is_some_and(|u| u == w);
    // Names given by WITH are no tables.
    let made: Vec<&String> = (0..up.len()).filter(|&i| is(i + 1, "AS") && is(i + 2, "(") && (i > 0 && (is(i - 1, "WITH") || is(i - 1, ",") || is(i - 1, "RECURSIVE")))).map(|i| &up[i]).collect();
    let (mut out, mut open): (Vec<String>, Vec<bool>) = (Vec::new(), vec![true]);
    let mut i = 0;
    while i < up.len() {
        match up[i].as_str() {
            "(" => open.push(false),
            ")" => { if open.len() > 1 { open.pop(); } }
            "SELECT" | "DELETE" => { if let Some(o) = open.last_mut() { *o = true } }
            w @ ("FROM" | "JOIN" | "INTO" | "UPDATE" | "USING") => {
                let no = w == "FROM" && open.last() == Some(&false) || w == "UPDATE" && i > 0 && (is(i - 1, "KEY") || is(i - 1, "FOR"));
                let mut at = i + 1;
                while !no {
                    let Some(n) = up.get(at) else { break };
                    if !n.starts_with(|c: char| c.is_alphabetic() || c == '_') || ["SELECT", "SET", "WHERE", "VALUES", "LATERAL"].contains(&n.as_str()) { break }
                    let name = words[at].rsplit('.').next().unwrap_or("").to_string();
                    if n != "DUAL" && !is(at + 1, "(") | (w == "INTO") && !made.contains(&n) && !out.iter().any(|o| o.eq_ignore_ascii_case(&name)) { out.push(name) }
                    if w != "FROM" { break }
                    // `FROM a x, b y`
                    at += 1;
                    if is(at, "AS") { at += 1 }
                    if !is(at, ",") { at += 1 }
                    if !is(at, ",") { break }
                    at += 1;
                }
            }
            _ => {}
        }
        i += 1;
    }
    out
}
fn attribute<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    let at = tag.match_indices(name).find(|(i, _)| tag[..*i].ends_with(char::is_whitespace) && tag[i + name.len()..].trim_start().starts_with('='))?.0;
    let rest = tag[at + name.len()..].trim_start().strip_prefix('=')?.trim_start();
    let q = rest.chars().next().filter(|q| matches!(q, '"' | '\''))?;
    rest[1..].split(q).next()
}

/// A mapper file: its namespace and the ids in it.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Mapper { pub ns: String, pub path: String, pub ids: Vec<(String, u32)> }
pub fn mappers(root: &Path) -> Result<Vec<Mapper>> {
    let p = cache::project(root)?;
    Ok(p.files.iter().filter_map(|(rel, f)| match &*f.1 {
        facts::Facts::Sql(q) => Some(Mapper { ns: q.ns.clone(), path: rel.split('/').fold(p.root.clone(), |p, s| p.join(s)).to_string_lossy().into_owned(), ids: q.stmts.iter().map(|s| (s.id.clone(), s.line)).collect() }),
        _ => None,
    }).collect())
}

/// What is kept of a file.
mod facts {
    /// A string made of literals and constants. Empty when the source holds something else there.
    pub type Expr = Vec<Part>;
    #[derive(Debug, Clone, PartialEq)]
    pub enum Part { Lit(String), Name(String) }

    #[derive(Debug)]
    pub enum Facts { Java(Java), Sql(Sql), Setup(Setup), Page, Nothing }

    #[derive(Debug, Default)]
    pub struct Java { pub pkg: String, /** `a.b.C` or `a.b.*` */ pub imports: Vec<String>, pub types: Vec<Type>, pub resolvers: Vec<(String, String)> }
    #[derive(Debug, Clone, Copy, Default, PartialEq)]
    pub enum Role { #[default] None, Service, Mapper, Other, /** a MapStruct mapper: copies objects, has no SQL */ Copier }
    #[derive(Debug, Default)]
    pub struct Type {
        /// `Outer.Inner` for a nested type.
        pub name: String,
        pub interface: bool, pub is_abstract: bool, pub controller: bool, pub rest: bool, pub primary: bool,
        pub role: Role, pub bean: Option<String>,
        /// Superclass and interfaces.
        pub supers: Vec<String>,
        pub fields: Vec<Field>, pub consts: Vec<(String, Expr)>, pub base: Option<Mapping>, pub methods: Vec<Method>,
    }
    #[derive(Debug)]
    pub struct Field { pub name: String, pub ty: String, pub bean: Option<String> }
    #[derive(Debug)]
    pub struct Mapping { pub urls: Vec<Expr>, pub verbs: Vec<String>, pub line: u32 }
    #[derive(Debug, Default)]
    pub struct Method {
        pub name: String, pub args: usize, pub varargs: bool,
        /// `start` counts annotations, `line` is the one with the name.
        pub start: u32, pub line: u32, pub end: u32,
        pub mapping: Option<Mapping>, pub calls: Vec<Call>,
        /// For each answer (a return, a ModelAndView) the view names it can have.
        pub views: Vec<Vec<Expr>>,
        /// Spring takes the view name from the URL.
        pub url_view: bool,
        /// Line of @Select and the like.
        pub sql: Option<u32>,
    }
    #[derive(Debug, PartialEq)]
    pub enum On { Own, Field(String), Of(String), Session }
    /// `args` is `ANY` for a method reference. `id` is the first argument when the call may run a statement.
    #[derive(Debug, PartialEq)]
    pub struct Call { pub on: On, pub name: String, pub args: usize, pub id: Expr }
    pub const ANY: usize = usize::MAX;

    #[derive(Debug)]
    pub struct Sql { pub ns: String, pub stmts: Vec<Stmt> }
    #[derive(Debug)]
    pub struct Stmt { pub id: String, pub line: u32, pub end: u32 }
    #[derive(Debug, Default)]
    pub struct Setup { /** prefix, suffix */ pub resolvers: Vec<(String, String)>, /** id, class */ pub beans: Vec<(String, String)>, pub dbs: Vec<String> }
}

/// A tolerant Java reader: works on tokens, so comments and strings never count as code, and takes any text without panicking.
mod java {
    use super::facts::*;
    use std::collections::{HashMap, HashSet};

    const IDENT: u8 = b'a';
    const STR: u8 = b'"';
    /// Numbers, characters and operators such as `==`: they only separate.
    const OTHER: u8 = 0;
    /// Nested types and conditional expressions are followed this deep, so odd input cannot use up the stack.
    const DEEP: usize = 24;

    #[derive(Clone, Copy)]
    struct Tok { kind: u8, from: u32, to: u32, line: u32 }
    struct Src<'a> { s: &'a str, t: Vec<Tok>, /** for an opening bracket the index of its end */ close: Vec<u32> }
    struct Anno<'a> { name: &'a str, line: u32, /** the arguments without brackets */ args: (usize, usize) }
    struct Param<'a> { ty: &'a str, name: &'a str, bean: Option<String> }

    fn tokens(s: &str) -> Vec<Tok> {
        let b = s.as_bytes();
        let at = |i: usize| b.get(i).copied().unwrap_or(0);
        let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_' || c == b'$' || c >= 0x80;
        let (mut i, mut line, mut out) = (0, 1u32, Vec::with_capacity(b.len() / 6));
        while i < b.len() {
            let (from, first, c) = (i, line, b[i]);
            let kind = match c {
                b'\n' => { line += 1; i += 1; continue }
                b' ' | b'\t' | b'\r' | 0x0c => { i += 1; continue }
                b'/' if at(i + 1) == b'/' => { i = memchr::memchr(b'\n', &b[i..]).map_or(b.len(), |n| i + n); continue }
                b'/' if at(i + 1) == b'*' => {
                    let end = memchr::memmem::find(&b[i + 2..], b"*/").map_or(b.len(), |n| i + n + 4);
                    line += memchr::memchr_iter(b'\n', &b[i..end]).count() as u32;
                    i = end;
                    continue
                }
                b'"' if at(i + 1) == b'"' && at(i + 2) == b'"' => {
                    i += 3;
                    while i < b.len() && !b[i..].starts_with(b"\"\"\"") { line += (b[i] == b'\n') as u32; i += if b[i] == b'\\' && at(i + 1) != b'\n' { 2 } else { 1 } }
                    i += 3;
                    STR
                }
                b'"' | b'\'' => {
                    i += 1;
                    while i < b.len() && b[i] != c && b[i] != b'\n' { i += if b[i] == b'\\' && at(i + 1) != b'\n' { 2 } else { 1 } }
                    i += (at(i) == c) as usize;
                    if c == b'"' { STR } else { OTHER }
                }
                b'0'..=b'9' => { while word(at(i)) || at(i) == b'.' { i += 1 } OTHER }
                _ if word(c) => { while word(at(i)) { i += 1 } IDENT }
                b'-' if at(i + 1) == b'>' => { i += 2; OTHER }
                b'=' | b'!' | b'<' | b'>' | b'+' | b'-' | b'*' | b'/' | b'%' | b'&' | b'|' | b'^' if at(i + 1) == b'=' => { i += 2; OTHER }
                _ => { i += 1; c }
            };
            i = i.min(b.len());
            out.push(Tok { kind, from: from as u32, to: i as u32, line: first });
        }
        out
    }

    /// Pairs brackets. In broken code an unclosed bracket ends where the bracket around it does, a stray closing one is ignored.
    fn pairs(t: &[Tok]) -> Vec<u32> {
        let mut close = vec![t.len() as u32; t.len()];
        let (mut open, mut count): (Vec<(u8, usize)>, [usize; 256]) = (Vec::new(), [0; 256]);
        for (i, k) in t.iter().enumerate() {
            let want = match k.kind { b')' => b'(', b'}' => b'{', b']' => b'[', b'(' | b'{' | b'[' => { open.push((k.kind, i)); count[k.kind as usize] += 1; continue } _ => continue };
            if count[want as usize] == 0 || want != b'{' && open.iter().rev().take_while(|o| o.0 != b'{').all(|o| o.0 != want) { continue }
            while let Some((kind, at)) = open.pop() {
                count[kind as usize] -= 1;
                close[at] = i as u32;
                if kind == want { break }
            }
        }
        close
    }

    fn keyword(s: &str) -> bool {
        matches!(s, "return" | "else" | "throw" | "new" | "case" | "instanceof" | "if" | "for" | "while" | "switch" | "catch" | "try" | "do" | "synchronized" | "this" | "super" | "assert" | "yield" | "finally" | "package" | "import")
    }
    fn runs_sql(name: &str) -> bool { ["select", "insert", "update", "delete", "list", "queryFor"].iter().any(|p| name.starts_with(p)) }
    fn beanlike(ty: &str) -> bool { ["Service", "Impl", "DAO", "Dao", "Mapper", "Repository"].iter().any(|e| ty.ends_with(e)) }
    fn sql_session(s: &str) -> bool { matches!(s, "getSqlSession" | "getSqlSessionTemplate" | "getSqlMapClientTemplate" | "getSqlMapClient" | "getBatchSqlSession") }

    /// The bean name Spring gives a class without a name of its own.
    fn bean_name(class: &str) -> String {
        let mut c = class.chars();
        match (c.next(), c.next()) {
            (Some(a), Some(b)) if a.is_uppercase() && b.is_uppercase() => class.to_string(),
            (Some(a), _) => a.to_lowercase().chain(class.chars().skip(1)).collect(),
            _ => String::new(),
        }
    }

    impl<'a> Src<'a> {
        fn new(s: &'a str) -> Self { let t = tokens(s); let close = pairs(&t); Src { s, t, close } }
        fn kind(&self, i: usize) -> u8 { self.t.get(i).map_or(b';', |t| t.kind) }
        fn line(&self, i: usize) -> u32 { self.t.get(i.min(self.t.len().saturating_sub(1))).map_or(1, |t| t.line) }
        fn text(&self, i: usize) -> &'a str { self.t.get(i).and_then(|t| self.s.get(t.from as usize..t.to as usize)).unwrap_or("") }
        /// The identifier at `i`, or "".
        fn id(&self, i: usize) -> &'a str { if self.kind(i) == IDENT { self.text(i) } else { "" } }
        fn end(&self, i: usize) -> usize { self.close.get(i).map_or(self.t.len(), |c| *c as usize) }

        fn string(&self, i: usize) -> String {
            let raw = self.text(i);
            let block = raw.starts_with("\"\"\"");
            let inner = if block { raw.trim_matches('"').trim() } else { raw.strip_prefix('"').map_or(raw, |r| r.strip_suffix('"').unwrap_or(r)) };
            if !inner.contains('\\') { return inner.to_string() }
            let (mut out, mut c) = (String::new(), inner.chars());
            while let Some(x) = c.next() {
                if x != '\\' { out.push(x); continue }
                match c.next() {
                    Some('n') => out.push('\n'), Some('t') => out.push('\t'), Some('r') => out.push('\r'),
                    Some('u') => { let hex: String = c.by_ref().skip_while(|x| *x == 'u').take(4).collect(); out.extend(u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32)) }
                    Some(x) => out.push(x), None => {}
                }
            }
            out
        }

        /// After type arguments such as `<String, List<X>>`; None when the `<` at `i` is a comparison.
        fn generic(&self, i: usize) -> Option<usize> {
            let mut depth = 0;
            for j in i..self.t.len().min(i + 200) {
                match self.kind(j) {
                    b'<' => depth += 1,
                    b'>' => { depth -= 1; if depth == 0 { return Some(j + 1) } }
                    IDENT | b'.' | b',' | b'?' | b'&' | b'[' | b']' | b'@' => {}
                    _ => return None,
                }
            }
            None
        }

        /// The parts of a list between commas. Commas inside brackets and type arguments do not count.
        fn split(&self, from: usize, to: usize) -> Vec<(usize, usize)> {
            let (mut out, mut start, mut i) = (Vec::new(), from, from);
            while i < to {
                match self.kind(i) {
                    b'(' | b'{' | b'[' => i = self.end(i).max(i),
                    b'<' if i > from && self.id(i - 1).starts_with(char::is_uppercase) => if let Some(e) = self.generic(i) { i = e.min(to); continue },
                    b',' => { if start < i { out.push((start, i)) } start = i + 1 }
                    _ => {}
                }
                i += 1;
            }
            if start < to { out.push((start, to)) }
            out
        }

        /// The string values an expression can have: several for `a ? "x" : "y"`, an empty one for what cannot be read.
        fn strings(&self, mut from: usize, mut to: usize, deep: usize) -> Vec<Expr> {
            while self.kind(from) == b'(' && from < to && self.end(from) + 1 == to { from += 1; to -= 1 }
            let (mut i, mut question) = (from, None);
            let mut open = 0;
            while i < to {
                match self.kind(i) {
                    b'(' | b'{' | b'[' => i = self.end(i).max(i),
                    b'?' => { if question.is_none() { question = Some(i) } open += 1 }
                    b':' if open > 0 => {
                        open -= 1;
                        if let (0, Some(q), true) = (open, question, deep < DEEP) { return [self.strings(q + 1, i, deep + 1), self.strings(i + 1, to, deep + 1)].concat() }
                    }
                    _ => {}
                }
                i += 1;
            }
            vec![self.string_sum(from, to).unwrap_or_default()]
        }

        fn string_sum(&self, from: usize, to: usize) -> Option<Expr> {
            let (mut out, mut i): (Expr, _) = (Vec::new(), from);
            while i < to {
                match self.kind(i) {
                    STR => match out.last_mut() { Some(Part::Lit(l)) => l.push_str(&self.string(i)), _ => out.push(Part::Lit(self.string(i))) },
                    IDENT => {
                        let mut name = self.text(i).to_string();
                        while i + 2 < to && self.kind(i + 1) == b'.' && self.kind(i + 2) == IDENT { name.push('.'); name.push_str(self.text(i + 2)); i += 2 }
                        out.push(Part::Name(name.trim_start_matches("this.").to_string()));
                    }
                    _ => return None,
                }
                i += 1;
                if i < to && (self.kind(i) != b'+' || i + 1 == to) { return None }
                i += 1;
            }
            Some(out)
        }

        /// The annotation whose `@` is at `i`, and the index after it.
        fn anno(&self, i: usize) -> (Anno<'a>, usize) {
            let mut j = i + 1;
            while self.kind(j + 1) == b'.' && self.kind(j + 2) == IDENT { j += 2 }
            let (name, line) = (self.id(j), self.line(i));
            if self.kind(j) == IDENT { j += 1 }
            if self.kind(j) == b'(' { let e = self.end(j); return (Anno { name, line, args: (j + 1, e) }, e + 1) }
            (Anno { name, line, args: (j, j) }, j)
        }
        /// The value given under one of the names; an annotation's only value without a name is `value`.
        fn arg(&self, a: &Anno, names: &[&str]) -> Option<(usize, usize)> {
            self.split(a.args.0, a.args.1).into_iter().find_map(|(f, t)| {
                let named = self.kind(f) == IDENT && self.kind(f + 1) == b'=';
                if named { names.contains(&self.text(f)).then_some((f + 2, t)) } else { names.contains(&"value").then_some((f, t)) }
            })
        }
        fn arg_string(&self, a: &Anno, names: &[&str]) -> Option<String> {
            let (f, t) = self.arg(a, names)?;
            (f + 1 == t && self.kind(f) == STR).then(|| self.string(f)).filter(|s| !s.is_empty())
        }
        fn elements(&self, (f, t): (usize, usize)) -> Vec<(usize, usize)> { if self.kind(f) == b'{' { self.split(f + 1, self.end(f).min(t)) } else { vec![(f, t)] } }

        fn mapping(&self, annos: &[Anno]) -> Option<Mapping> {
            annos.iter().find_map(|a| {
                let verb = match a.name { "RequestMapping" => "", "GetMapping" => "GET", "PostMapping" => "POST", "PutMapping" => "PUT", "DeleteMapping" => "DELETE", "PatchMapping" => "PATCH", _ => return None };
                // Both are aliases, so only one of them is ever given.
                let urls = self.arg(a, &["value", "path"]).map(|r| self.elements(r).into_iter().flat_map(|(f, t)| self.strings(f, t, 0)).collect()).unwrap_or_default();
                let mut verbs: Vec<String> = if verb.is_empty() { Vec::new() } else { vec![verb.to_string()] };
                if let (true, Some((f, t))) = (verb.is_empty(), self.arg(a, &["method"])) {
                    verbs.extend((f..t).map(|i| self.id(i)).filter(|v| matches!(*v, "GET" | "POST" | "PUT" | "DELETE" | "PATCH" | "HEAD" | "OPTIONS" | "TRACE")).map(str::to_string));
                }
                Some(Mapping { urls, verbs, line: a.line })
            })
        }

        /// The bean name asked for by @Resource(name), @Qualifier or @Named.
        fn wanted(&self, annos: &[Anno]) -> Option<String> {
            annos.iter().find_map(|a| match a.name { "Resource" => self.arg_string(a, &["name"]), "Qualifier" | "Named" => self.arg_string(a, &["value"]), _ => None })
        }

        fn params(&self, open: usize) -> (Vec<Param<'a>>, bool) {
            let (mut out, mut varargs) = (Vec::new(), false);
            for (f, t) in self.split(open + 1, self.end(open)) {
                let (mut annos, mut words, mut i) = (Vec::new(), Vec::new(), f);
                while i < t {
                    match self.kind(i) {
                        b'@' => { let (a, n) = self.anno(i); annos.push(a); i = n; continue }
                        b'<' => if let Some(e) = self.generic(i) { i = e; continue },
                        b'.' if self.kind(i + 1) == b'.' => varargs = true,
                        IDENT if self.text(i) != "final" => words.push(self.text(i)),
                        _ => {}
                    }
                    i += 1;
                }
                let n = words.len();
                out.push(Param { ty: if n > 1 { words[n - 2] } else { "" }, name: words.last().copied().unwrap_or(""), bean: self.wanted(&annos) });
            }
            (out, varargs)
        }

        fn types(&self, mut i: usize, end: usize, outer: &str, deep: usize, out: &mut Vec<Type>) {
            // Outside a type only other types are of interest; annotations before one belong to it.
            let (mut annos, mut is_abstract) = (Vec::new(), false);
            while i < end {
                if self.kind(i) == b'@' && self.id(i + 1) != "interface" { let (a, n) = self.anno(i); annos.push(a); i = n; continue }
                if self.is_type(i) { i = self.one_type(i, end, outer, &annos, is_abstract, deep, out); annos.clear(); is_abstract = false; continue }
                match self.kind(i) { b';' => { annos.clear(); is_abstract = false } b'{' => i = self.end(i).max(i), _ => is_abstract |= self.id(i) == "abstract" }
                i += 1;
            }
        }
        fn is_type(&self, i: usize) -> bool {
            let named = self.kind(i + 1) == IDENT;
            match self.id(i) { "class" | "interface" | "enum" => named, "record" => named && matches!(self.kind(i + 2), b'(' | b'<'), _ => false }
        }

        /// Reads the type whose keyword is at `i`; gives the index after it.
        #[allow(clippy::too_many_arguments)]
        fn one_type(&self, i: usize, end: usize, outer: &str, annos: &[Anno], is_abstract: bool, deep: usize, out: &mut Vec<Type>) -> usize {
            let simple = self.text(i + 1);
            let name = if outer.is_empty() { simple.to_string() } else { format!("{outer}.{simple}") };
            let has = |n: &str| annos.iter().any(|a| a.name == n);
            let mut t = Type { interface: self.text(i) == "interface", is_abstract, rest: has("RestController") || has("ResponseBody"), controller: has("Controller") || has("RestController"), primary: has("Primary"), base: self.mapping(annos), ..Type::default() };
            for a in annos {
                let role = match a.name { "Service" => Role::Service, "Repository" | "Mapper" => Role::Mapper, "Component" | "Named" | "Controller" | "RestController" => Role::Other, _ => continue };
                t.role = role;
                t.bean = Some(self.arg_string(a, &["value"]).unwrap_or_else(|| bean_name(simple)));
            }
            let (mut j, mut supers) = (i + 2, false);
            while j < end && self.kind(j) != b'{' && self.kind(j) != b';' {
                match self.kind(j) {
                    b'<' => if let Some(e) = self.generic(j) { j = e; continue },
                    b'(' => j = self.end(j),
                    IDENT => match self.text(j) {
                        "extends" | "implements" => supers = true,
                        "permits" => supers = false,
                        w if supers => if self.kind(j - 1) == b'.' { if let Some(l) = t.supers.last_mut() { l.push('.'); l.push_str(w) } } else { t.supers.push(w.to_string()) },
                        _ => {}
                    },
                    _ => {}
                }
                j += 1;
            }
            t.name = name;
            if j >= end || self.kind(j) != b'{' || deep >= DEEP { if j < end && self.kind(j) == b'{' { j = self.end(j) } return j + 1 }
            let close = self.end(j).min(end);
            let mut from = j + 1;
            if self.text(i) == "enum" {
                // The constants look like methods without a type; members come after the first `;`.
                while from < close && self.kind(from) != b';' { if matches!(self.kind(from), b'(' | b'{' | b'[') { from = self.end(from).max(from) } from += 1 }
            }
            let slot = out.len();
            out.push(Type::default());
            self.members(from, close, &mut t, simple, deep, out);
            Self::slim(&mut t);
            out[slot] = t;
            close + 1
        }

        fn members(&self, mut i: usize, end: usize, t: &mut Type, simple: &str, deep: usize, out: &mut Vec<Type>) {
            let mut wanted: Vec<(String, String, String)> = Vec::new();
            while i < end {
                let first = i;
                let (mut annos, mut words, mut is_abstract, mut is_final) = (Vec::new(), Vec::<usize>::new(), false, t.interface);
                while i < end {
                    match self.kind(i) {
                        b'@' if self.id(i + 1) != "interface" => { let (a, n) = self.anno(i); annos.push(a); i = n; continue }
                        _ if self.is_type(i) => { i = self.one_type(i, end, &t.name, &annos, is_abstract, deep + 1, out); break }
                        IDENT => match self.text(i) {
                            "abstract" => is_abstract = true,
                            "final" => is_final = true,
                            "public" | "private" | "protected" | "static" | "default" | "synchronized" | "native" | "transient" | "volatile" | "strictfp" => {}
                            // Only the last part of a dotted type name counts.
                            _ => { if i > first && self.kind(i - 1) == b'.' { words.pop(); } words.push(i) }
                        },
                        b'<' => if let Some(e) = self.generic(i) { i = e; continue },
                        b'(' => {
                            if let Some(&n) = words.last() { i = self.method(t, simple, &annos, &words, n, i, end, &mut wanted) } else { i = self.end(i) + 1 }
                            break
                        }
                        b'=' | b',' | b';' => {
                            let more = self.field(t, &annos, &mut words, &mut i, end, is_final);
                            if more { i += 1; continue }
                            i += 1;
                            break
                        }
                        b'{' => { i = self.end(i) + 1; break }
                        b'}' => { i += 1; break }
                        _ => {}
                    }
                    i += 1;
                }
                i = i.max(first + 1);
            }
            // Names given at constructor and setter parameters belong to the field of the same type.
            for (ty, name, bean) in wanted {
                let same: Vec<usize> = (0..t.fields.len()).filter(|f| t.fields[*f].ty == ty).collect();
                let at = same.iter().copied().find(|f| t.fields[*f].name == name).or(if same.len() == 1 { Some(same[0]) } else { None });
                if let Some(f) = at { t.fields[f].bean.get_or_insert(bean); }
            }
        }

        /// Takes one declared name; true when another one follows after the comma at `i`.
        fn field(&self, t: &mut Type, annos: &[Anno], words: &mut Vec<usize>, i: &mut usize, end: usize, is_final: bool) -> bool {
            let &[ty, .., n] = &words[..] else { return false };
            let (ty, name) = (self.text(ty), self.text(n));
            let from = *i + 1;
            if self.kind(*i) == b'=' {
                *i += 1;
                while *i < end && self.kind(*i) != b';' {
                    if matches!(self.kind(*i), b'(' | b'{' | b'[') { *i = self.end(*i).max(*i) }
                    if self.kind(*i) == b',' && self.kind(*i + 1) == IDENT && matches!(self.kind(*i + 2), b'=' | b',' | b';') { break }
                    *i += 1;
                }
                if is_final && ty == "String" && let Some(e) = self.string_sum(from, (*i).min(end)).filter(|e| !e.is_empty()) { t.consts.push((name.to_string(), e)) }
            }
            // Fields of types from the JDK are never followed.
            if !matches!(ty, "String" | "int" | "long" | "boolean" | "double" | "Integer" | "Long" | "Boolean" | "List" | "Map" | "Logger") {
                t.fields.push(Field { name: name.to_string(), ty: ty.to_string(), bean: self.wanted(annos) });
            }
            words.pop();
            *i < end && self.kind(*i) == b','
        }

        /// Reads the method with its name at `n` and its parameters at `open`; gives the index after it.
        #[allow(clippy::too_many_arguments)]
        fn method(&self, t: &mut Type, simple: &str, annos: &[Anno], words: &[usize], n: usize, open: usize, end: usize, wanted: &mut Vec<(String, String, String)>) -> usize {
            let (params, varargs) = self.params(open);
            let mut i = self.end(open) + 1;
            while i < end && !matches!(self.kind(i), b'{' | b';' | b'}') {
                // `throws` and the default value of an annotation may come before the end; anything else is half-typed code.
                if !matches!(self.kind(i), IDENT | b'.' | b',' | b'[' | b']' | STR | OTHER | b'-') { return self.end(open) + 1 }
                i += 1;
            }
            if i >= end || self.kind(i) == b'}' { return i + 1 }
            let close = if self.kind(i) == b'{' { self.end(i).min(end) } else { i };
            let name = self.text(n);
            let constructor = words.len() == 1 && name == simple;
            if constructor || name.starts_with("set") {
                let own = self.wanted(annos);
                wanted.extend(params.iter().filter_map(|p| Some((p.ty.to_string(), p.name.to_string(), p.bean.clone().or(own.clone())?))));
            }
            if words.len() < 2 && !constructor { return close + 1 }
            let has = |n: &str| annos.iter().any(|a| a.name == n);
            let mapping = if t.controller { self.mapping(annos) } else { None };
            let returns = if words.len() > 1 { self.text(words[words.len() - 2]) } else { "" };
            let body = t.rest || has("ResponseBody");
            let mut m = Method { name: name.to_string(), args: params.len(), varargs, start: annos.first().map_or(self.line(n), |a| a.line.min(self.line(n))), line: self.line(n), end: self.line(close), ..Method::default() };
            m.sql = annos.iter().find(|a| matches!(a.name, "Select" | "Insert" | "Update" | "Delete")).map(|a| a.line);
            if self.kind(i) == b'{' { self.body(i + 1, close, &params, mapping.is_some(), !body && matches!(returns, "String" | "Object"), &mut m) }
            // A handler that takes the response usually writes to it.
            let writes = params.iter().any(|p| p.ty.ends_with("ServletResponse") || matches!(p.ty, "OutputStream" | "Writer"));
            m.url_view = mapping.is_some() && !body && m.views.is_empty() && matches!(returns, "void" | "ModelMap" | "Model" | "Map") && !writes && !has("ResponseStatus");
            m.mapping = mapping;
            t.methods.push(m);
            close + 1
        }

        fn body(&self, from: usize, to: usize, params: &[Param<'a>], handler: bool, returns_view: bool, m: &mut Method) {
            let mut local: HashMap<&str, &str> = params.iter().map(|p| (p.name, p.ty)).collect();
            for i in from..to {
                if !self.id(i).starts_with(char::is_uppercase) { continue }
                let j = if self.kind(i + 1) == b'<' { self.generic(i + 1).unwrap_or(i + 1) } else { i + 1 };
                if j < to && self.kind(j) == IDENT && !keyword(self.text(j)) && matches!(self.kind(j + 1), b'=' | b';' | b':' | b',' | b')') { local.insert(self.text(j), self.text(i)); }
            }
            // What the String variables of a handler were given, in source order. A parameter comes with something unknown.
            let mut given: Vec<(&str, Expr)> = params.iter().map(|p| (p.name, Vec::new())).collect();
            for i in from..to {
                let word = self.id(i);
                if word.is_empty() { continue }
                let next = self.kind(i + 1);
                if handler {
                    if local.get(word) == Some(&"String") && (next == b'=' || self.text(i + 1) == "+=") {
                        let e = if next == b'=' { self.strings(i + 2, self.semicolon(i + 2, to), 0) } else { vec![Vec::new()] };
                        given.extend(e.into_iter().map(|e| (word, e)));
                    }
                    if word == "return" && returns_view && self.id(i + 1) != "new" { self.views(i + 1, self.semicolon(i + 1, to), &local, &given, m) }
                    if next == b'(' && (word == "setViewName" || word == "ModelAndView" && self.id(i.wrapping_sub(1)) == "new")
                        && let Some(&(f, t)) = self.split(i + 2, self.end(i + 1).min(to)).first() { self.views(f, t, &local, &given, m) }
                }
                if let Some(c) = self.call(i, from, to, &local) && !m.calls.contains(&c) { m.calls.push(c) }
            }
        }

        fn semicolon(&self, mut i: usize, to: usize) -> usize {
            while i < to && self.kind(i) != b';' { if matches!(self.kind(i), b'(' | b'{' | b'[') { i = self.end(i).max(i) } i += 1 }
            i.min(to)
        }

        fn views(&self, from: usize, to: usize, local: &HashMap<&str, &str>, given: &[(&str, Expr)], m: &mut Method) {
            let mut out = Vec::new();
            for e in self.strings(from, to, 0) {
                let mut names = e.iter().filter_map(|p| if let Part::Name(n) = p { Some(n.as_str()) } else { None });
                match (&e[..], names.find_map(|n| local.get(n))) {
                    ([Part::Name(n)], _) if n == "null" => {}
                    ([Part::Name(n)], Some(&"String")) => {
                        let before = out.len();
                        // A value put together from the variable itself or from others stays unknown.
                        out.extend(given.iter().filter(|g| g.0 == n).map(|g| if g.1.iter().any(|p| matches!(p, Part::Name(x) if local.contains_key(x.as_str()))) { Vec::new() } else { g.1.clone() }));
                        if out.len() == before { out.push(Vec::new()) }
                    }
                    // `return mav;`: the names were given to the object before.
                    ([Part::Name(_)], Some(_)) => {}
                    (_, Some(_)) => out.push(Vec::new()),
                    _ => out.push(e),
                }
            }
            if !out.is_empty() { m.views.push(out) }
        }

        fn call(&self, i: usize, from: usize, to: usize, local: &HashMap<&str, &str>) -> Option<Call> {
            let name = self.text(i);
            let on = |r: usize| -> Option<On> {
                if r < from { return None }
                let word = self.id(r);
                if self.kind(r) == b')' { return (r >= from + 2 && self.kind(r - 1) == b'(' && sql_session(self.id(r - 2))).then_some(On::Session) }
                if word.is_empty() { return None }
                if word == "this" || word == "super" { return Some(On::Own) }
                if r > from && self.kind(r - 1) == b'.' { return (r >= from + 2 && self.id(r - 2) == "this").then(|| On::Field(word.to_string())) }
                match local.get(word) {
                    Some(ty) if ty.starts_with("SqlSession") || ty.starts_with("SqlMap") => Some(On::Session),
                    Some(ty) => beanlike(ty).then(|| On::Of(ty.to_string())),
                    None => Some(On::Field(word.to_string())),
                }
            };
            if i >= from + 3 && self.kind(i - 1) == b':' && self.kind(i - 2) == b':' { return Some(Call { on: on(i - 3)?, name: name.to_string(), args: ANY, id: Vec::new() }) }
            if self.kind(i + 1) != b'(' || keyword(name) { return None }
            let on = match if i > from { self.kind(i - 1) } else { b';' } {
                b'.' => on(i.checked_sub(2)?)?,
                b'@' => return None,
                IDENT if !matches!(self.text(i - 1), "return" | "else" | "throw" | "case" | "do" | "assert" | "yield") => return None,
                _ => On::Own,
            };
            let args = self.split(i + 2, self.end(i + 1).min(to));
            let id = if runs_sql(name) { args.first().and_then(|a| self.string_sum(a.0, a.1)).filter(|e| !matches!(&e[..], [Part::Name(n)] if local.contains_key(n.as_str()))).unwrap_or_default() } else { Vec::new() };
            Some(Call { on, name: name.to_string(), args: args.len(), id })
        }

        /// Drops what can never lead anywhere: most classes of a project are value objects.
        fn slim(t: &mut Type) {
            if t.supers.is_empty() {
                let own: HashSet<String> = t.methods.iter().map(|m| m.name.clone()).collect();
                let fields: HashSet<&str> = t.fields.iter().map(|f| f.name.as_str()).collect();
                for m in &mut t.methods {
                    m.calls.retain(|c| !c.id.is_empty() || match &c.on { On::Own => own.contains(&c.name), On::Field(f) => fields.contains(f.as_str()), _ => true });
                }
            }
            for m in &mut t.methods { m.calls.shrink_to_fit(); m.views.shrink_to_fit() }
            let bean = t.interface || t.is_abstract || !t.supers.is_empty() || t.role != Role::None || beanlike(&t.name);
            if !bean && t.methods.iter().all(|m| m.calls.is_empty()) { t.methods = Vec::new(); t.fields = Vec::new() }
            t.methods.shrink_to_fit();
            t.fields.shrink_to_fit();
        }

        /// View resolvers made in Java configuration: setPrefix/setSuffix, the constructor with both, or `registry.jsp(prefix, suffix)`.
        fn resolvers(&self) -> Vec<(String, String)> {
            let (mut out, mut prefix, mut suffix) = (Vec::new(), None, String::new());
            let strings = |i: usize| -> Vec<String> { self.split(i + 2, self.end(i + 1)).iter().filter(|a| a.0 + 1 == a.1 && self.kind(a.0) == STR).map(|a| self.string(a.0)).collect() };
            for i in 0..self.t.len() {
                if self.kind(i + 1) != b'(' { continue }
                match (self.id(i), &strings(i)[..]) {
                    ("setPrefix", [p]) => prefix = Some(p.clone()),
                    ("setSuffix", [s]) => suffix = s.clone(),
                    ("jsp" | "InternalResourceViewResolver", [p, s]) => out.push((p.clone(), s.clone())),
                    _ => {}
                }
            }
            if let Some(p) = prefix { out.push((p, suffix)) }
            out
        }
    }

    pub fn scan(text: &str) -> Java {
        let s = Src::new(text);
        let mut j = Java::default();
        let mut i = 0;
        // The head ends at the first type.
        while i < s.t.len() && !s.is_type(i) && s.kind(i) != b'{' {
            let word = s.id(i);
            if word == "package" || word == "import" {
                let fixed = s.id(i + 1) == "static";
                let (mut name, mut k) = (String::new(), i + 1 + fixed as usize);
                while matches!(s.kind(k), IDENT | b'.' | b'*') && !keyword(s.id(k)) { name.push_str(s.text(k)); k += 1 }
                if word == "package" { j.pkg = name } else if !fixed && !["java.", "javax.", "jakarta."].iter().any(|p| name.starts_with(p)) { j.imports.push(name) }
                i = k.max(i + 1);
            } else { i += 1 }
        }
        s.types(0, s.t.len(), "", 0, &mut j.types);
        if j.imports.iter().any(|i| i.starts_with("org.mapstruct.")) {
            for t in &mut j.types { if t.role == Role::Mapper { t.role = Role::Copier } }
        }
        if text.contains("ViewResolver") || text.contains("TemplateResolver") { j.resolvers = s.resolvers() }
        j
    }
}

/// XML and property files.
mod setup {
    use super::facts::*;

    struct Tag<'a> { name: &'a str, close: bool, /** `<x/>` */ empty: bool, attrs: Vec<(&'a str, &'a str)>, line: u32, /** text up to the next tag */ text: &'a str }
    impl<'a> Tag<'a> { fn get(&self, n: &str) -> Option<&'a str> { self.attrs.iter().find(|a| a.0 == n).map(|a| a.1) } }

    /// Every tag outside comments and CDATA. A `<` that starts no name is text, as hand-written SQL has such.
    fn tags(s: &str) -> Vec<Tag<'_>> {
        let b = s.as_bytes();
        let (mut out, mut i, mut line, mut counted): (Vec<Tag>, _, _, _) = (Vec::new(), 0, 1u32, 0);
        let mut text_from = 0;
        while let Some(n) = memchr::memchr(b'<', &b[i..]) {
            let at = i + n;
            let rest = &b[at..];
            let skip = |start: usize, end: &[u8]| memchr::memmem::find(rest.get(start..).unwrap_or(&[]), end).map_or(b.len(), |n| at + start + n + end.len());
            if rest.starts_with(b"<!--") { i = skip(4, b"-->"); continue }
            if rest.starts_with(b"<![CDATA[") { i = skip(9, b"]]>"); continue }
            if rest.starts_with(b"<!") || rest.starts_with(b"<?") { i = skip(2, b">"); continue }
            let close = rest.get(1) == Some(&b'/');
            let word = |c: &u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b':' | b'.') || *c >= 0x80;
            let from = at + 1 + close as usize;
            let mut j = from;
            while b.get(j).is_some_and(word) { j += 1 }
            if j == from || !b[from].is_ascii_alphabetic() { i = at + 1; continue }
            line += memchr::memchr_iter(b'\n', &b[counted..at]).count() as u32;
            counted = at;
            if let Some(t) = out.last_mut() { t.text = s.get(text_from..at).unwrap_or("") }
            let mut tag = Tag { name: &s[from..j], close, empty: false, attrs: Vec::new(), line, text: "" };
            while j < b.len() && b[j] != b'>' {
                if b[j] == b'/' { tag.empty = b.get(j + 1) == Some(&b'>') }
                if !word(&b[j]) { j += 1; continue }
                let name = j;
                while b.get(j).is_some_and(word) { j += 1 }
                let name = s.get(name..j).unwrap_or("");
                while b.get(j).is_some_and(|c| c.is_ascii_whitespace() || *c == b'=') { j += 1 }
                let Some(q @ (b'"' | b'\'')) = b.get(j).copied() else { continue };
                let end = memchr::memchr(q, &b[j + 1..]).map_or(b.len(), |n| j + 1 + n);
                tag.attrs.push((name, s.get(j + 1..end).unwrap_or("")));
                j = (end + 1).min(b.len());
            }
            i = (j + 1).min(b.len());
            text_from = i;
            out.push(tag);
        }
        out
    }

    /// `prefix` such as `classpath:/templates/` without the scheme; None when it holds a placeholder.
    fn resolver(prefix: &str, suffix: &str) -> Option<(String, String)> {
        let prefix = prefix.trim().trim_start_matches("classpath*:").trim_start_matches("classpath:");
        (!prefix.contains("${") && !suffix.contains("${") && !(prefix.is_empty() && suffix.is_empty())).then(|| (prefix.to_string(), suffix.trim().to_string()))
    }

    pub fn xml(s: &str) -> Facts {
        let has = |w: &str| memchr::memmem::find(s.as_bytes(), w.as_bytes()).is_some();
        if has("<mapper") || has("<sqlMap") {
            let all = tags(s);
            if let Some(top) = all.iter().find(|t| matches!(t.name, "mapper" | "sqlMap")).filter(|t| !t.close) {
                let last = 1 + memchr::memchr_iter(b'\n', s.as_bytes()).count() as u32;
                let mut stmts: Vec<Stmt> = Vec::new();
                let mut open: Option<&str> = None;
                for t in &all {
                    if !matches!(t.name, "select" | "insert" | "update" | "delete" | "procedure" | "statement") { continue }
                    if t.close { if let (Some(l), true) = (stmts.last_mut(), open == Some(t.name)) { l.end = t.line; open = None } continue }
                    let Some(id) = t.get("id") else { continue };
                    if let (Some(l), true) = (stmts.last_mut(), open.is_some()) { l.end = t.line.saturating_sub(1).max(l.line) }
                    stmts.push(Stmt { id: id.trim().to_string(), line: t.line, end: if t.empty { t.line } else { last } });
                    open = (!t.empty).then_some(t.name);
                }
                return Facts::Sql(Sql { ns: top.get("namespace").unwrap_or("").trim().to_string(), stmts });
            }
        }
        if !has("<bean") && !has(":bean") { return Facts::Nothing }
        let mut out = Setup::default();
        // The resolver bean whose properties are being read.
        let mut inside: Option<(usize, Option<&str>, Option<&str>)> = None;
        let mut deep = 0;
        let mut property = "";
        for t in tags(s) {
            let name = t.name.rsplit(':').next().unwrap_or("");
            if name == "bean" {
                if !t.close {
                    let class = t.get("class").unwrap_or("").trim();
                    if let Some(id) = t.get("id").or(t.get("name")).filter(|_| !class.is_empty()) { out.beans.push((id.trim().to_string(), class.to_string())) }
                    let short = class.rsplit('.').next().unwrap_or("");
                    let mine = (short.ends_with("ViewResolver") || short.ends_with("TemplateResolver")) && !short.contains("Tiles");
                    let (p, x) = (t.get("p:prefix"), t.get("p:suffix"));
                    if mine && t.empty { if p.is_some() { out.resolvers.extend(resolver(p.unwrap_or(""), x.unwrap_or(""))) } }
                    else if mine && inside.is_none() { inside = Some((deep, p, x)) }
                }
                if t.close {
                    deep -= (deep > 0) as usize;
                    if let Some((d, p, x)) = inside && d == deep { if p.is_some() { out.resolvers.extend(resolver(p.unwrap_or(""), x.unwrap_or(""))) } inside = None }
                } else if !t.empty { deep += 1 }
                continue;
            }
            if let (Some((d, p, x)), false) = (&mut inside, t.close) {
                if name == "property" { property = if deep == *d + 1 { t.get("name").unwrap_or("") } else { "" } }
                let value = if name == "property" { t.get("value") } else if name == "value" { Some(t.text) } else { None };
                if let Some(v) = value { match property { "prefix" => *p = Some(v), "suffix" => *x = Some(v), _ => {} } }
            }
        }
        // Beans of libraries are no classes of the project.
        out.beans.retain(|b| !["org.springframework.", "org.apache.", "egovframework.rte.", "org.egovframe."].iter().any(|p| b.1.starts_with(p)));
        if out.beans.is_empty() && out.resolvers.is_empty() { Facts::Nothing } else { Facts::Setup(out) }
    }

    /// `yaml` keys are joined from their indentation.
    pub fn properties(s: &str, yaml: bool) -> Facts {
        let mut out = Setup::default();
        let (mut prefix, mut suffix) = (None, String::new());
        let mut path: Vec<(usize, String)> = Vec::new();
        for l in s.lines() {
            let line = l.trim();
            if line.starts_with(['#', '!']) { continue }
            let Some(at) = line.find(if yaml { &[':'][..] } else { &['=', ':'][..] }) else { continue };
            let mut key = line[..at].trim().to_string();
            let mut value = line[at + 1..].trim();
            if yaml {
                let indent = l.len() - l.trim_start().len();
                path.retain(|p| p.0 < indent);
                path.push((indent, key));
                key = path.iter().map(|p| p.1.as_str()).collect::<Vec<_>>().join(".");
                value = value.split(" #").next().unwrap_or("").trim().trim_matches(['"', '\'']);
            }
            let short: String = key.chars().filter(|c| !matches!(c, '.' | '_' | '-')).collect::<String>().to_ascii_lowercase();
            if short.ends_with("dbtype") && !value.is_empty() { out.dbs.push(value.to_lowercase()) }
            match &key[..] { "spring.mvc.view.prefix" => prefix = Some(value.to_string()), "spring.mvc.view.suffix" => suffix = value.to_string(), _ => {} }
        }
        if let Some(p) = prefix { out.resolvers.extend(resolver(&p, &suffix)) }
        if out.dbs.is_empty() && out.resolvers.is_empty() { Facts::Nothing } else { Facts::Setup(out) }
    }

    pub fn java_resolvers(j: &mut Java) { j.resolvers = std::mem::take(&mut j.resolvers).iter().filter_map(|r| resolver(&r.0, &r.1)).collect() }
}

/// The projects in use and their files.
mod cache {
    use super::{facts::Facts, java, link::Links, setup};
    use crate::Result;
    use rayon::prelude::*;
    use std::{collections::BTreeMap, fs, path::{Path, PathBuf}, sync::{Arc, Mutex}, time::SystemTime};

    /// Projects kept in memory; the one not used for the longest time goes first.
    const PROJECTS: usize = 3;
    /// Larger files are dumps or generated, not sources somebody maintains.
    const MAX_BYTES: u64 = 8 << 20;
    const MAX_DEPTH: usize = 60;

    type Stamp = (Option<SystemTime>, u64);
    pub type Files = BTreeMap<String, (Stamp, Arc<Facts>)>;
    pub struct Project { pub root: PathBuf, pub files: Files, pub links: Links }

    static PROJECTS_IN_USE: Mutex<Vec<Arc<Project>>> = Mutex::new(Vec::new());

    /// The project as it is on the disk now: changed files are read again.
    pub fn project(root: &Path) -> Result<Arc<Project>> {
        fs::read_dir(root).map_err(|e| format!("프로젝트 폴더를 읽을 수 없습니다: {} ({e}). 폴더가 있는지 확인하고 다시 여세요.", root.display()))?;
        // The lock is not held while reading: work waiting on rayon threads must never wait for it.
        let old = PROJECTS_IN_USE.lock().unwrap_or_else(|e| e.into_inner()).iter().find(|p| p.root == root).cloned();
        let found = walk(root, "", 0);
        let read = |(rel, stamp): (String, Stamp)| {
            let before = old.as_ref().and_then(|o| o.files.get(&rel));
            if let Some(b) = before.filter(|b| b.0 == stamp) { return (rel, b.clone(), false) }
            match facts(&root.join(&rel), stamp.1) {
                Some(f) => (rel, (stamp, Arc::new(f)), true),
                // Another program holds the file: keep what is known and try again next time.
                None => { let (b, new) = before.map_or((((None, u64::MAX), Arc::new(Facts::Nothing)), true), |b| (b.clone(), false)); (rel, b, new) }
            }
        };
        let all: Vec<_> = found.into_par_iter().map(read).collect();
        let project = match old {
            Some(o) if o.files.len() == all.len() && all.iter().all(|f| !f.2) => o,
            _ => {
                let files: Files = all.into_iter().map(|(rel, f, _)| (rel, f)).collect();
                let links = Links::new(root, &files);
                Arc::new(Project { root: root.to_path_buf(), files, links })
            }
        };
        let mut used = PROJECTS_IN_USE.lock().unwrap_or_else(|e| e.into_inner());
        used.retain(|p| p.root != root);
        used.push(project.clone());
        if used.len() > PROJECTS { used.remove(0); }
        Ok(project)
    }

    fn skipped(rel: &str, name: &str) -> bool {
        let is = |n: &str| name.eq_ignore_ascii_case(n);
        // Below a source folder `build` or `target` is a package. WEB-INF/classes holds copies of the resources.
        name.starts_with('.') || is("node_modules") || (is("target") || is("bin") || is("build")) && !format!("/{rel}").contains("/src/main/java")
            || is("classes") && rel.ends_with("WEB-INF") || is("test") && (rel == "src" || rel.ends_with("/src"))
    }

    fn walk(dir: &Path, rel: &str, deep: usize) -> Vec<(String, Stamp)> {
        let (mut files, mut dirs) = (Vec::new(), Vec::new());
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            let (Ok(kind), Ok(name)) = (e.file_type(), e.file_name().into_string()) else { continue };
            let path = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
            if kind.is_dir() {
                if deep < MAX_DEPTH && !skipped(rel, &name) { dirs.push((e.path(), path)) }
            } else if matches!(ext(&name).as_str(), "java" | "xml" | "properties" | "yml" | "yaml" | "jsp" | "html") && let Ok(m) = e.metadata() {
                files.push((path, (m.modified().ok(), m.len())))
            }
        }
        files.par_extend(dirs.par_iter().flat_map_iter(|(d, r)| walk(d, r, deep + 1)));
        files
    }
    fn ext(name: &str) -> String { name.rsplit_once('.').map_or(String::new(), |e| e.1.to_ascii_lowercase()) }

    /// None when the file cannot be read now.
    fn facts(path: &Path, size: u64) -> Option<Facts> {
        let ext = ext(path.to_str()?);
        if ext == "jsp" || ext == "html" { return Some(Facts::Page) }
        if size > MAX_BYTES { return Some(Facts::Nothing) }
        let bytes = fs::read(path).ok()?;
        let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(&bytes);
        let text = match std::str::from_utf8(bytes) { Ok(s) => s.into(), Err(_) => encoding_rs::EUC_KR.decode_without_bom_handling(bytes).0 };
        Some(match &ext[..] {
            "java" => { let mut j = java::scan(&text); setup::java_resolvers(&mut j); if j.types.is_empty() { Facts::Nothing } else { Facts::Java(j) } }
            "xml" => setup::xml(&text),
            e => setup::properties(&text, e != "properties"),
        })
    }

    impl Project {
        /// The path below the root as the files are named here; Windows does not look at case.
        pub fn rel(&self, path: &Path) -> Option<String> {
            let plain = |p: &Path| { let s = p.to_string_lossy().replace('\\', "/"); s.strip_prefix("//?/").map(str::to_string).unwrap_or(s) };
            let (p, r) = (plain(path), plain(&self.root));
            let r = r.trim_end_matches('/');
            let rel = if path.is_absolute() {
                let head = p.get(..r.len())?;
                if !(head == r || cfg!(windows) && head.eq_ignore_ascii_case(r)) { return None }
                p[r.len()..].strip_prefix('/')?
            } else { &p };
            if self.files.contains_key(rel) { return Some(rel.to_string()) }
            if cfg!(windows) { self.files.keys().find(|k| k.eq_ignore_ascii_case(rel)).cloned() } else { None }
        }
    }
}

/// Joins the facts of all files and answers questions about them.
mod link {
    use super::{Endpoint, Step, cache::{Files, Project}, facts::*};
    use rayon::prelude::*;
    use std::{cmp::Reverse, collections::{BTreeMap, BTreeSet, HashMap, HashSet}, path::Path, sync::Arc};

    /// A type or method, by its place in `types` or `methods`.
    type Id = usize;
    struct TypeAt { file: usize, at: usize, /** its first method */ first: Id }
    struct Request { urls: Vec<String>, /** pages, all that it can show */ views: Vec<String>, main: Option<String> }
    struct Statement { name: String, /** files that hold it, best first */ at: Vec<(String, u32)> }
    /// `via` is the project's own DAO method the statement name was given to.
    #[derive(Clone, Copy, PartialEq)]
    struct SqlCall { stmt: usize, via: Option<Id> }

    #[derive(Default)]
    pub struct Links {
        pub endpoints: Vec<Endpoint>,
        java: Vec<(String, Arc<Facts>)>,
        types: Vec<TypeAt>, methods: Vec<(Id, usize)>,
        full: HashMap<String, Vec<Id>>,
        supers: Vec<Vec<Id>>, subs: Vec<Vec<Id>>,
        mapper: Vec<bool>,
        calls: Vec<Vec<Id>>, callers: Vec<Vec<Id>>, sqls: Vec<Vec<SqlCall>>,
        statements: Vec<Statement>, by_name: HashMap<String, usize>, /** without namespace; None when not unique */ by_id: HashMap<String, Option<usize>>,
        beans: HashMap<String, String>,
        requests: BTreeMap<Id, Request>,
    }

    /// Length of the common beginning.
    fn alike(a: &str, b: &str) -> usize { a.bytes().zip(b.bytes()).take_while(|(x, y)| x == y).count() }
    /// Length of the longest part both have.
    fn shared(a: &str, b: &str) -> usize { (0..a.len()).flat_map(|i| (0..b.len()).map(move |j| (i, j))).map(|(i, j)| a.as_bytes()[i..].iter().zip(&b.as_bytes()[j..]).take_while(|(x, y)| x == y).count()).max().unwrap_or(0) }
    fn last(name: &str) -> &str { name.rsplit('.').next().unwrap_or(name) }
    fn file_name(path: &str) -> &str { path.rsplit('/').next().unwrap_or(path) }

    /// A class path joined with a method path the way Spring does it.
    fn join(base: &str, url: &str) -> String {
        let base = if url.is_empty() { base } else { base.strip_suffix("/*").unwrap_or(base) };
        let slash = |s: &str| if s.is_empty() || s.starts_with('/') { s.to_string() } else { format!("/{s}") };
        let (a, b) = (slash(base), slash(url));
        let all = if b.is_empty() { a } else { format!("{}{b}", a.trim_end_matches('/')) };
        if all.is_empty() { "/".into() } else { all }
    }

    impl Links {
        pub fn new(root: &Path, files: &Files) -> Links {
            let mut l = Links::default();
            let (mut resolvers, mut dbs, mut pages) = (Vec::new(), BTreeSet::new(), HashMap::<&str, Vec<&str>>::new());
            for (rel, (_, f)) in files {
                match &**f {
                    Facts::Java(j) => { resolvers.extend(j.resolvers.iter().cloned()); l.java.push((rel.clone(), f.clone())) }
                    Facts::Setup(s) => {
                        resolvers.extend(s.resolvers.iter().cloned());
                        dbs.extend(s.dbs.iter().cloned());
                        for (id, class) in &s.beans { l.beans.entry(id.clone()).or_insert_with(|| class.clone()); }
                    }
                    Facts::Page => pages.entry(file_name(rel)).or_default().push(rel),
                    _ => {}
                }
            }
            if resolvers.is_empty() { resolvers = [("/WEB-INF/jsp/", ".jsp"), ("/templates/", ".html")].map(|(p, s)| (p.to_string(), s.to_string())).to_vec() }
            let mut seen = HashSet::new();
            resolvers.retain(|r| seen.insert(r.clone()));
            l.statements(files, &dbs);
            l.type_graph();
            l.call_graph();
            l.requests(root, &resolvers, &pages);
            l
        }

        fn statements(&mut self, files: &Files, dbs: &BTreeSet<String>) {
            let used = |rel: &str| {
                let rel = rel.to_lowercase();
                let stem = file_name(&rel).trim_end_matches(".xml").to_string();
                dbs.iter().any(|d| stem.strip_suffix(d.as_str()).is_some_and(|s| s.ends_with(['_', '-'])) || rel.split('/').rev().skip(1).any(|p| p == d))
            };
            for (rel, (_, f)) in files {
                let Facts::Sql(sql) = &**f else { continue };
                for s in &sql.stmts {
                    let name = statement_name(sql, s);
                    let at = *self.by_name.entry(name.clone()).or_insert_with(|| { self.statements.push(Statement { name, at: Vec::new() }); self.statements.len() - 1 });
                    self.statements[at].at.push((rel.clone(), s.line));
                    self.by_id.entry(s.id.clone()).and_modify(|x| if *x != Some(at) { *x = None }).or_insert(Some(at));
                }
            }
            self.statements.par_iter_mut().for_each(|s| s.at.sort_by_cached_key(|a| (!used(&a.0), a.clone())));
        }

        fn file(&self, t: Id) -> (&str, &Java) {
            let (rel, f) = &self.java[self.types[t].file];
            match &**f { Facts::Java(j) => (rel, j), _ => unreachable!("only Java files are listed") }
        }
        fn ty(&self, t: Id) -> &Type { &self.file(t).1.types[self.types[t].at] }
        fn method(&self, m: Id) -> &Method { let (t, at) = self.methods[m]; &self.ty(t).methods[at] }
        fn full_name(&self, t: Id) -> String { let j = self.file(t).1; if j.pkg.is_empty() { self.ty(t).name.clone() } else { format!("{}.{}", j.pkg, self.ty(t).name) } }

        fn type_graph(&mut self) {
            for file in 0..self.java.len() {
                let Facts::Java(j) = &*self.java[file].1.clone() else { continue };
                for (at, t) in j.types.iter().enumerate() {
                    let id = self.types.len();
                    self.types.push(TypeAt { file, at, first: self.methods.len() });
                    self.methods.extend((0..t.methods.len()).map(|m| (id, m)));
                    self.full.entry(if j.pkg.is_empty() { t.name.clone() } else { format!("{}.{}", j.pkg, t.name) }).or_default().push(id);
                }
            }
            self.supers = (0..self.types.len()).into_par_iter().map(|t| self.ty(t).supers.iter().filter_map(|s| self.resolve(s, t)).filter(|s| *s != t).collect()).collect();
            self.subs = vec![Vec::new(); self.types.len()];
            for (t, s) in self.supers.iter().enumerate() { for s in s { self.subs[*s].push(t) } }
            let spaces: HashSet<&str> = self.statements.iter().filter_map(|s| s.name.rsplit_once('.')).map(|n| n.0).collect();
            self.mapper = (0..self.types.len()).into_par_iter().map(|t| {
                let me = self.ty(t);
                let framework = |t: Id| self.ty(t).supers.iter().any(|s| matches!(last(s), "EgovAbstractMapper" | "EgovAbstractDAO" | "SqlSessionDaoSupport" | "SqlMapClientDaoSupport"));
                let name = last(&me.name).trim_end_matches("Impl");
                me.role == Role::Mapper || me.interface && spaces.contains(&self.full_name(t)[..]) || !me.controller && self.above(t).into_iter().any(framework)
                    || matches!(me.role, Role::None | Role::Other) && ["DAO", "Dao", "Mapper", "Repository"].iter().any(|e| name.ends_with(e))
            }).collect();
        }

        /// The type with its superclasses and interfaces, nearest first.
        fn above(&self, t: Id) -> Vec<Id> { Self::closure(t, &self.supers) }
        fn closure(t: Id, next: &[Vec<Id>]) -> Vec<Id> {
            let (mut out, mut i) = (vec![t], 0);
            while i < out.len() { for n in &next[out[i]] { if !out.contains(n) { out.push(*n) } } i += 1 }
            out
        }

        /// The class of the project that `name` means inside `at`, by the rules of Java.
        fn resolve(&self, name: &str, at: Id) -> Option<Id> {
            let (rel, j) = self.file(at);
            // The same class may exist in several modules: the nearest one is meant.
            let get = |full: &str| self.full.get(full).and_then(|v| v.iter().copied().max_by_key(|t| (alike(self.file(*t).0, rel), Reverse(*t))));
            let in_pkg = |n: &str| if j.pkg.is_empty() { get(n) } else { get(&format!("{}.{n}", j.pkg)) };
            let mut outer = Some(self.ty(at).name.as_str());
            while let Some(o) = outer {
                if let Some(t) = in_pkg(&format!("{o}.{name}")) { return Some(t) }
                outer = o.rsplit_once('.').map(|o| o.0);
            }
            let (head, rest) = name.split_once('.').unwrap_or((name, ""));
            if let Some(i) = j.imports.iter().find(|i| last(i) == head) { return if rest.is_empty() { get(i) } else { get(&format!("{i}.{rest}")) } }
            in_pkg(name).or_else(|| j.imports.iter().filter_map(|i| i.strip_suffix('*')).find_map(|p| get(&format!("{p}{name}")))).or_else(|| if rest.is_empty() { None } else { get(name) })
        }

        /// The class behind a field of type `t`.
        fn implementation(&self, t: Id, bean: Option<&str>, field: &str) -> Id {
            let real = |t: &Id| !self.ty(*t).interface && !self.ty(*t).is_abstract;
            let all: Vec<Id> = Self::closure(t, &self.subs).into_iter().filter(real).collect();
            if all.len() < 2 { return all.first().copied().unwrap_or(t) }
            let named = |n: &str| all.iter().copied().find(|x| self.ty(*x).bean.as_deref() == Some(n)).or_else(|| { let class = self.beans.get(n)?; all.iter().copied().find(|x| self.full_name(*x) == *class) });
            let primary = || { let mut p = all.iter().copied().filter(|x| self.ty(*x).primary); p.next().filter(|_| p.next().is_none()) };
            let by_name = || { let n = format!("{}Impl", last(&self.ty(t).name)); let mut p = all.iter().copied().filter(|x| last(&self.ty(*x).name) == n); p.next().filter(|_| p.next().is_none()) };
            bean.and_then(named).or_else(primary).or_else(|| named(field)).or_else(by_name).unwrap_or(t)
        }

        /// A method by name and number of arguments, in the type or above it. Of overloads with as many arguments the first.
        fn find_method(&self, t: Id, name: &str, args: usize) -> Option<Id> {
            self.above(t).into_iter().find_map(|t| {
                let same: Vec<Id> = self.ty(t).methods.iter().enumerate().filter(|m| m.1.name == name).map(|m| self.types[t].first + m.0).collect();
                if let [one] = same[..] { return Some(one) }
                let fits = |m: &&Id| { let m = self.method(**m); m.args == args || m.varargs && args != ANY && args + 1 >= m.args };
                same.iter().find(fits).copied()
            })
        }

        fn constant(&self, name: &str, t: Id, deep: usize) -> Option<String> {
            if deep > 8 { return None }
            if let Some((owner, name)) = name.rsplit_once('.') { return self.constant(name, self.resolve(owner, t)?, deep + 1) }
            for t in self.above(t) { if let Some(c) = self.ty(t).consts.iter().find(|c| c.0 == name) { return self.string(&c.1, t, deep + 1) } }
            // A nested class sees the constants around it.
            let outer = self.ty(t).name.rsplit_once('.')?.0.to_string();
            let at = self.file(t).1.types.iter().position(|o| o.name == outer)?;
            self.constant(name, t - self.types[t].at + at, deep + 1)
        }
        fn string(&self, e: &Expr, t: Id, deep: usize) -> Option<String> {
            if e.is_empty() { return None }
            e.iter().map(|p| match p { Part::Lit(s) => Some(s.clone()), Part::Name(n) => self.constant(n, t, deep) }).collect()
        }

        fn call_graph(&mut self) {
            // Fields first, as each is used by many calls.
            let behind: Vec<Vec<Option<Id>>> = (0..self.types.len()).into_par_iter()
                .map(|t| self.ty(t).fields.iter().map(|f| self.resolve(&f.ty, t).map(|x| self.implementation(x, f.bean.as_deref(), &f.name))).collect()).collect();
            let linked: Vec<(Vec<Id>, Vec<SqlCall>)> = (0..self.methods.len()).into_par_iter().map(|m| {
                let (t, me) = (self.methods[m].0, self.method(m));
                let (mut calls, mut sqls) = (Vec::new(), Vec::new());
                for c in &me.calls {
                    let on = match &c.on {
                        On::Own => Some(t),
                        On::Session => None,
                        On::Of(ty) => self.resolve(ty, t).map(|x| self.implementation(x, None, "")),
                        On::Field(f) => self.above(t).into_iter().find_map(|t| self.ty(t).fields.iter().position(|x| x.name == *f).map(|i| behind[t][i])).flatten(),
                    };
                    let target = on.and_then(|on| self.find_method(on, &c.name, c.args)).filter(|x| *x != m);
                    if let Some(x) = target && !calls.contains(&x) { calls.push(x) }
                    if let Some(stmt) = self.string(&c.id, t, 0).and_then(|s| self.statement(&s, on.is_none_or(|t| self.mapper[t]))) {
                        let s = SqlCall { stmt, via: target };
                        if !sqls.contains(&s) { sqls.push(s) }
                    }
                }
                if self.ty(t).interface && let Some(&stmt) = self.by_name.get(&format!("{}.{}", self.full_name(t), me.name)) { sqls.push(SqlCall { stmt, via: None }) }
                (calls, sqls)
            }).collect();
            self.callers = vec![Vec::new(); linked.len()];
            for (m, (calls, _)) in linked.iter().enumerate() { for c in calls { self.callers[*c].push(m) } }
            (self.calls, self.sqls) = linked.into_iter().unzip();
        }
        /// A statement by `namespace.id`, or in a DAO also by an id that only one namespace has.
        fn statement(&self, s: &str, dao: bool) -> Option<usize> { self.by_name.get(s).copied().or_else(|| if dao || s.contains('.') { *self.by_id.get(s)? } else { None }) }

        fn requests(&mut self, root: &Path, resolvers: &[(String, String)], pages: &HashMap<&str, Vec<&str>>) {
            let (mut endpoints, mut requests) = (Vec::new(), BTreeMap::new());
            for m in 0..self.methods.len() {
                let (t, me) = (self.methods[m].0, self.method(m));
                let Some(map) = &me.mapping else { continue };
                let (rel, class) = (self.file(t).0, self.ty(t));
                let texts = |m: &Mapping| -> Vec<String> { if m.urls.is_empty() { vec![String::new()] } else { m.urls.iter().filter_map(|u| self.string(u, t, 0)).collect() } };
                let bases = class.base.as_ref().map_or(vec![String::new()], texts);
                let own = texts(map);
                let mut urls: Vec<String> = Vec::new();
                for b in &bases { for u in &own { let u = join(b, u); if !urls.contains(&u) { urls.push(u) } } }
                let mut verbs: Vec<&str> = class.base.iter().flat_map(|b| &b.verbs).chain(&map.verbs).map(String::as_str).collect();
                verbs.sort_unstable();
                verbs.dedup();
                if verbs.is_empty() { verbs.push("") }
                let (label, path) = (format!("{}.{}", last(&class.name), me.name), native(root, rel));
                for u in &urls { for v in &verbs { endpoints.push(Endpoint { url: u.clone(), method: v.to_string(), label: label.clone(), path: path.clone(), line: me.line }) } }

                let page = |name: &str| resolvers.iter().find_map(|(pre, suf)| {
                    let full = format!("/{pre}/{name}{suf}").split('/').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("/");
                    // The name must lead to the page from the root of the web application, not from somewhere inside.
                    let fits = |p: &&&str| p.strip_suffix(&full[..]).is_some_and(|r| (r.is_empty() || r.ends_with('/')) && !r.contains("WEB-INF/"));
                    pages.get(file_name(&full))?.iter().filter(fits).max_by_key(|p| (alike(p, rel), Reverse(**p))).map(|p| p.to_string())
                });
                let mut answers: Vec<Vec<Option<String>>> = me.views.iter().map(|a| a.iter().map(|v| self.string(v, t, 0)).filter(|v| v.as_deref() != Some("")).collect()).filter(|a: &Vec<_>| !a.is_empty()).collect();
                if let (true, Some(u)) = (me.url_view, urls.first()) { let u = u.trim_matches('/'); let dot = u.rfind('.').filter(|d| !u[*d..].contains('/')); answers.push(vec![Some(u[..dot.unwrap_or(u.len())].to_string())]) }
                let is_page = |n: &Option<String>| n.as_deref().filter(|n| !n.starts_with("redirect:") && !n.starts_with("forward:")).and_then(page);
                let main = answers.last().filter(|a| a.iter().all(Option::is_some)).and_then(|a| a.iter().rev().find_map(is_page));
                let views = answers.iter().flatten().filter_map(is_page).collect();
                if !urls.is_empty() { requests.insert(m, Request { urls, views, main }); }
            }
            endpoints.sort_by(|a, b| (&a.url, &a.method, &a.path, a.line).cmp(&(&b.url, &b.method, &b.path, b.line)));
            (self.endpoints, self.requests) = (endpoints, requests);
        }

        /// The calls below `from` that end at a method for which `goal` holds, without `from` itself.
        fn down(&self, from: Id, handler: Id, goal: impl Fn(Id) -> bool) -> Option<Vec<Id>> {
            let class = |m: Id| last(&self.ty(self.methods[m].0).name);
            // Every method is visited once, so a loop of calls ends. The list keeps who called whom.
            let (mut trail, mut open, mut seen) = (Vec::<(Id, usize)>::new(), vec![(from, usize::MAX)], HashSet::new());
            while let Some((m, by)) = open.pop() {
                if !seen.insert(m) { continue }
                let me = trail.len();
                trail.push((m, by));
                if m != from && goal(m) {
                    let (mut out, mut at) = (Vec::new(), me);
                    while at != 0 { out.push(trail[at].0); at = trail[at].1 }
                    out.reverse();
                    return Some(out);
                }
                let mut next: Vec<(usize, Id)> = self.calls[m].iter().copied().enumerate().collect();
                let me_name = &self.method(m).name;
                next.sort_by_cached_key(|(i, c)| { let n = &self.method(*c).name; (Reverse(alike(n, me_name)), Reverse(shared(n, me_name)), Reverse(alike(class(*c), class(handler))), *i) });
                open.extend(next.into_iter().rev().map(|(_, c)| (c, me)));
            }
            None
        }

        /// The nearest request handler above any of the places, with the calls from it down to the place.
        fn up(&self, places: &[Id]) -> Option<Vec<Id>> {
            let mut below: HashMap<Id, Option<Id>> = places.iter().map(|p| (*p, None)).collect();
            let mut level = places.to_vec();
            while !level.is_empty() {
                let path = |h: Id| { let (mut out, mut at) = (vec![h], h); while let Some(Some(n)) = below.get(&at) { out.push(*n); at = *n } out };
                let handlers = level.iter().filter_map(|m| Some((*m, self.requests.get(m)?)));
                let best = handlers.map(|(m, r)| { let p = path(m); (Reverse(alike(&self.method(m).name, &self.method(p[p.len() - 1]).name)), &r.urls[0], m, p) }).min();
                if let Some(b) = best { return Some(b.3) }
                let mut next = Vec::new();
                for m in level { for c in &self.callers[m] { if !below.contains_key(c) { below.insert(*c, Some(m)); next.push(*c) } } }
                level = next;
            }
            None
        }

        fn is_service(&self, m: Id) -> bool {
            let t = self.methods[m].0;
            !self.ty(t).controller && (self.ty(t).role == Role::Service || self.above(t).into_iter().any(|t| last(&self.ty(t).name).trim_end_matches("Impl").ends_with("Service")))
        }
    }

    /// An id that already begins with the namespace keeps its name, as in MyBatis.
    fn statement_name(sql: &Sql, s: &Stmt) -> String { if sql.ns.is_empty() || s.id.strip_prefix(&sql.ns[..]).is_some_and(|r| r.starts_with('.')) { s.id.clone() } else { format!("{}.{}", sql.ns, s.id) } }
    fn native(root: &Path, rel: &str) -> String { rel.split('/').fold(root.to_path_buf(), |p, s| p.join(s)).to_string_lossy().into_owned() }

    impl Project {
        pub fn steps(&self, rel: &str, line: u32) -> Vec<Step> {
            let l = &self.links;
            // The calls from the handler to the place, and the statement or page to end with.
            let (path, stmt, page) = match self.files.get(rel).map(|f| &*f.1) {
                Some(Facts::Java(_)) => {
                    // Files are sorted, so are their types. The last type that has the line is the innermost one.
                    let Ok(file) = l.java.binary_search_by(|j| j.0.as_str().cmp(rel)) else { return Vec::new() };
                    let from = l.types.partition_point(|t| t.file < file);
                    let types = (from..l.types.len()).take_while(|t| l.types[*t].file == file);
                    let around = |t: Id| l.ty(t).methods.iter().position(|m| m.start <= line && line <= m.end).map(|m| l.types[t].first + m);
                    let Some(m) = types.filter_map(around).last() else { return Vec::new() };
                    let mut places = vec![m];
                    // Calls lead to the implementation, so a method of an interface stands for those.
                    let (t, me) = (l.methods[m].0, l.method(m));
                    if l.ty(t).interface || l.ty(t).is_abstract {
                        for s in Links::closure(t, &l.subs) { places.extend(l.find_method(s, &me.name, me.args).filter(|x| *x != m)) }
                        places.dedup();
                    }
                    (l.up(&places), None, None)
                }
                Some(Facts::Sql(sql)) => {
                    let Some(at) = sql.stmts.iter().find(|s| s.line <= line && line <= s.end) else { return Vec::new() };
                    let Some(&stmt) = l.by_name.get(&statement_name(sql, at)) else { return Vec::new() };
                    let places: Vec<Id> = (0..l.sqls.len()).filter(|m| l.sqls[*m].iter().any(|s| s.stmt == stmt)).collect();
                    (l.up(&places), Some((stmt, at.line)), None)
                }
                Some(Facts::Page) => {
                    let shows = l.requests.iter().filter(|(_, r)| r.views.iter().any(|v| v == rel));
                    let best = shows.min_by_key(|(m, r)| (r.main.as_deref() != Some(rel), &r.urls[0], **m));
                    (best.map(|b| vec![*b.0]), None, Some(rel))
                }
                _ => return Vec::new(),
            };
            let Some(mut path) = path else { return Vec::new() };
            let (handler, end) = (path[0], path[path.len() - 1]);
            let has_sql = |m: Id| !l.sqls[m].is_empty() || l.method(m).sql.is_some();
            if stmt.is_none() && !has_sql(end) {
                let more = l.down(end, handler, has_sql).or_else(|| if l.mapper[l.methods[end].0] { None } else { l.down(end, handler, |m| l.mapper[l.methods[m].0]) });
                let more = more.or_else(|| if path.len() == 1 { l.down(end, handler, |m| l.is_service(m)) } else { None });
                path.extend(more.unwrap_or_default());
            }

            let request = &l.requests[&handler];
            let mut out = Vec::new();
            let mut step = |kind: &str, label: String, rel: &str, line: u32| out.push(Step { kind: kind.into(), label, path: native(&self.root, rel), line });
            let first = l.method(handler);
            step("url", request.urls[0].clone(), l.file(l.methods[handler].0).0, first.mapping.as_ref().map_or(first.line, |m| m.line));
            let end = path[path.len() - 1];
            let wanted = &l.method(end).name;
            let sql = l.sqls[end].iter().filter(|s| stmt.is_none_or(|w| w.0 == s.stmt)).enumerate().max_by_key(|(i, s)| (alike(last(&l.statements[s.stmt].name), wanted), Reverse(*i))).map(|s| *s.1);
            path.extend(sql.and_then(|s| s.via));
            let (mut before, mut table) = (None, (String::new(), 0u32));
            for m in path {
                let t = l.methods[m].0;
                // Helpers of the same class are no step of their own.
                if before.replace(t) == Some(t) { continue }
                let kind = if l.ty(t).controller { "controller" } else if l.mapper[t] { "mapper" } else { "service" };
                step(kind, format!("{}.{}", last(&l.ty(t).name), l.method(m).name), l.file(t).0, l.method(m).line);
            }
            if let Some(s) = sql {
                let s = &l.statements[s.stmt];
                let (file, at) = match stmt { Some((_, at)) => (rel, at), None => (&s.at[0].0[..], s.at[0].1) };
                step("sql", s.name.clone(), file, at);
                table = (file.to_string(), at);
            } else if let Some(at) = l.method(end).sql {
                step("sql", format!("{}.{wanted}", last(&l.ty(l.methods[end].0).name)), l.file(l.methods[end].0).0, at);
                table = (l.file(l.methods[end].0).0.to_string(), at);
            }
            if table.1 > 0 && let Ok(text) = crate::files::read(Path::new(&native(&self.root, &table.0))) {
                let xml = table.0.to_lowercase().ends_with(".xml");
                let lines: Vec<&str> = text.text.split_inclusive('\n').collect();
                let from = lines.iter().take(table.1 as usize - 1).map(|l| l.len()).sum::<usize>().min(text.text.len());
                let rest = &text.text[from..];
                // A statement ends with its tag, one in an annotation with the line that closes the annotation.
                let end = if xml { ["</select", "</insert", "</update", "</delete"].iter().filter_map(|t| rest.find(t)).min() } else { rest.find(")\n").or_else(|| rest.find(");")) }.unwrap_or(rest.len());
                let own = if xml { rest[..end].to_string() } else { rest[..end].replace('"', " ") };
                let all = crate::route::tables(&own, &text.text);
                if !all.is_empty() { out.push(Step { kind: "table".into(), label: all.join(", "), path: String::new(), line: 0 }) }
            }
            let mut step = |kind: &str, label: String, rel: &str, line: u32| out.push(Step { kind: kind.into(), label, path: native(&self.root, rel), line });
            if let Some(v) = page.or(request.main.as_deref()) { step("view", file_name(v).to_string(), v, 1) }
            out
        }
    }
}
