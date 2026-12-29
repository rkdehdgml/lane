//! New projects written by Lane itself, a look into folders, the tools of this computer, and settings that can be brought back. Nothing here downloads anything.
use crate::{Result, files, java, perf, search, svn, tomcat, wire::NO_WINDOW};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    env, fs,
    io::{ErrorKind, Read},
    os::windows::process::CommandExt,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering::Relaxed},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

fn text(p: &Path) -> String { files::plain(p).to_string_lossy().into_owned() }
fn head(p: &Path, max: u64) -> String { let mut b = vec![]; let _ = fs::File::open(p).map(|f| f.take(max).read_to_end(&mut b)); String::from_utf8_lossy(&b).into_owned() }
/// Whole folders of the PATH only: a relative one would mean the opened project.
fn on_path(name: &str) -> Option<PathBuf> { svn::find_in(name, env::split_paths(&env::var_os("PATH")?).filter(|d| !d.to_string_lossy().contains("WindowsApps"))) }
/// What a program answers within some seconds; "" when it does not.
fn said(program: &Path, args: &[&str], seconds: u64) -> String {
    let Ok(mut c) = Command::new(program).args(args).creation_flags(NO_WINDOW).current_dir(env::temp_dir()).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn() else { return String::new() };
    let end = Instant::now() + Duration::from_secs(seconds);
    loop {
        match c.try_wait() { Ok(None) if Instant::now() < end => std::thread::sleep(Duration::from_millis(15)), Ok(Some(_)) => break, _ => { let _ = c.kill(); let _ = c.wait(); return String::new() } }
    }
    c.wait_with_output().map(|o| String::from_utf8_lossy(&o.stdout).lines().next().unwrap_or_default().trim().to_string()).unwrap_or_default()
}

// ---- what lies in a folder
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub name: String, pub path: String,
    /** "" when it can be opened, else why not */ pub problem: String,
    /** such as ["Spring", "JSP", "Maven"] */ pub kinds: Vec<String>,
    /** Git | SVN | Mercurial | CVS | "" */ pub vcs: String,
    /** how it is started: Run on Server | Java Application | npm 스크립트 | a command | "" */ pub run: String,
    /** a build file, a web folder or sources that belong to one program */ pub project: bool,
}
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Survey { /** the folder itself */ pub here: Found, /** the folders in it */ pub inside: Vec<Found> }

const HEAVY: [&str; 12] = ["node_modules", "target", "build", "bin", "out", "dist", ".git", ".svn", ".gradle", ".venv", "venv", "__pycache__"];
fn vcs(dir: &Path) -> &'static str {
    for d in dir.ancestors() {
        for (mark, name) in [(".git", "Git"), (".svn", "SVN"), (".hg", "Mercurial")] { if d.join(mark).exists() { return name } }
    }
    if dir.join("CVS/Entries").is_file() { "CVS" } else { "" }
}
/// Looks at one folder, but never longer than a moment: at most so many entries and files.
pub fn look(dir: &Path) -> Found {
    let dir = files::plain(dir);
    let mut f = Found { name: dir.file_name().map_or_else(|| text(&dir), |n| n.to_string_lossy().into_owned()), path: text(&dir), ..Default::default() };
    if let Err(e) = fs::read_dir(&dir) { f.problem = if e.kind() == ErrorKind::NotFound { "없는 폴더입니다." } else { "열 수 없는 폴더입니다. 권한을 확인하세요." }.into(); return f }
    f.vcs = vcs(&dir).into();
    let (mut count, mut left, mut java_left, mut main) = (BTreeMap::<String, u32>::new(), 6000, 200, false);
    let (mut poms, mut scripts, mut python) = (String::new(), vec![], String::new());
    // Sources of the folder itself, not of projects that lie in it.
    let mut own = false;
    const CODE: [&str; 17] = ["java", "py", "go", "rs", "cs", "cpp", "c", "php", "rb", "kt", "ts", "tsx", "js", "jsx", "mjs", "vue", "jsp"];
    let mut dirs = std::collections::VecDeque::from([(dir.clone(), 0)]);
    let end = Instant::now() + Duration::from_millis(1500);
    while let Some((d, depth)) = dirs.pop_front() {
        let near = depth == 0 || d.strip_prefix(&dir).ok().and_then(|r| r.iter().next()).is_some_and(|f| ["src", "webcontent", "webapp"].contains(&f.to_string_lossy().to_lowercase().as_str()));
        for e in fs::read_dir(&d).into_iter().flatten().flatten() {
            left -= 1;
            if left < 0 || Instant::now() > end { dirs.clear(); break }
            let (Ok(t), name) = (e.file_type(), e.file_name().to_string_lossy().into_owned()) else { continue };
            let low = name.to_lowercase();
            if t.is_dir() { if depth < 12 && !HEAVY.contains(&low.as_str()) { dirs.push_back((e.path(), depth + 1)) } continue }
            if !t.is_file() { continue }
            if depth <= 2 && (low == "pom.xml" || low.starts_with("build.gradle")) { poms += &head(&e.path(), 200_000); *count.entry(if low == "pom.xml" { ":maven" } else { ":gradle" }.into()).or_default() += 1 }
            if depth == 0 && low == "package.json" { *count.entry(":npm".into()).or_default() += 1; let p = head(&e.path(), 200_000); if let Some(s) = serde_json::from_str::<serde_json::Value>(&p).ok().and_then(|v| Some(v.get("scripts")?.as_object()?.keys().cloned().collect::<Vec<_>>())) { scripts = s } for (k, n) in [("\"react\"", ":react"), ("\"vue\"", ":vue"), ("\"@angular/core\"", ":angular"), ("\"typescript\"", "ts")] { if p.contains(k) { *count.entry(n.into()).or_default() += 1 } } }
            if depth == 0 && matches!(&low[..], "main.py" | "app.py" | "manage.py" | "__main__.py") && (python.is_empty() || low == "main.py") { python = name.clone() }
            if let Some((_, x)) = low.rsplit_once('.') {
                *count.entry(x.into()).or_default() += 1;
                own |= near && CODE.contains(&x);
                if depth == 0 && (low == "pom.xml" || low.starts_with("build.gradle")) { own = true }
                if x == "java" && !main && java_left > 0 { java_left -= 1; let s = head(&e.path(), 100_000); main = s.contains("static void main("); if s.contains("import org.springframework") { *count.entry(":spring".into()).or_default() += 1 } }
            }
        }
    }
    let has = |k: &str| count.contains_key(k);
    let any = |k: &[&str]| k.iter().any(|k| has(k));
    let mut say = |yes: bool, s: &str| if yes && !f.kinds.iter().any(|k| k == s) { f.kinds.push(s.into()) };
    let (web, boot) = (tomcat::webapp(&dir).is_some(), poms.contains("spring-boot") || poms.contains("egovframe-boot"));
    say(poms.contains("egovframe"), "전자정부프레임워크");
    say(boot, "Spring Boot"); say(!boot && (poms.contains("springframework") || has(":spring")), "Spring");
    say(has("jsp"), "JSP"); say(has("java") && !web && !boot && !main, "Java 라이브러리"); say(has("java"), "Java"); say(has("kt"), "Kotlin");
    say(any(&["ts", "tsx"]), "TypeScript"); say(any(&["js", "jsx", "mjs"]) && !any(&["ts", "tsx", "jsp"]), "JavaScript"); say(has(":react"), "React"); say(any(&[":vue", "vue"]), "Vue"); say(has(":angular"), "Angular");
    for (x, n) in [("py", "Python"), ("go", "Go"), ("rs", "Rust"), ("cs", "C#"), ("cpp", "C++"), ("c", "C"), ("php", "PHP"), ("rb", "Ruby"), ("sql", "SQL")] { say(has(x), n) }
    say(has(":maven"), "Maven"); say(has(":gradle"), "Gradle"); say(has(":npm"), "npm");
    if f.kinds.iter().any(|k| k == "Java 라이브러리") { f.kinds.retain(|k| k != "Java") }
    f.project = own || has(":npm") || dir.join(".project").is_file();
    let nothing = !f.project && !CODE.iter().any(|c| has(c)) && !any(&[":maven", ":gradle"]);
    if nothing || f.kinds.iter().all(|k| k == "SQL") {
        let mut say = |yes: bool, s: &str| if yes { f.kinds.push(s.into()) };
        say(any(&["md", "txt", "doc", "docx", "hwp", "hwpx", "pdf", "ppt", "pptx"]), "문서"); say(any(&["png", "jpg", "jpeg", "gif", "svg", "bmp", "webp"]), "이미지"); say(any(&["csv", "tsv"]), "CSV"); say(any(&["xls", "xlsx"]), "Excel"); say(any(&["html", "htm"]), "HTML");
    }
    if f.kinds.is_empty() { f.kinds.push(if count.is_empty() { if left < 6000 { "폴더" } else { "빈 폴더" } } else { "파일" }.into()) }
    f.run = if web { "Run on Server".into() } else if main { "Java Application".into() } else if !scripts.is_empty() { format!("npm 스크립트: {}", scripts.iter().take(3).cloned().collect::<Vec<_>>().join(", ")) } else if !python.is_empty() { format!("터미널: python {python}") } else if any(&[":maven", ":gradle"]) { "빌드만".into() } else { String::new() };
    f
}
pub fn look_all(paths: &[PathBuf]) -> Vec<Found> { use rayon::prelude::*; paths.par_iter().map(|p| look(p)).collect() }
/// The folder and the folders in it, at most 200.
pub fn survey(dir: &Path) -> Result<Survey> {
    if dir.as_os_str().is_empty() || !dir.is_absolute() { return Err("드라이브부터 시작하는 폴더 경로를 입력하세요. (예: D:\\projects)".into()) }
    let all: Vec<PathBuf> = files::list(dir, false)?.into_iter().filter(|e| e.dir && !e.name.starts_with('.') && !HEAVY.contains(&e.name.to_lowercase().as_str())).map(|e| e.path.into()).take(200).collect();
    Ok(Survey { here: look(dir), inside: look_all(&all) })
}
/// When each file was changed last, in milliseconds since 1970; 0 for one that is gone.
pub fn times(paths: &[PathBuf]) -> Vec<u64> { paths.iter().map(|p| fs::metadata(p).ok().filter(|m| m.is_file()).and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64)).collect() }
/// What was written in these projects after `since` (milliseconds), by whom ever: files, and folders where something came or went.
pub fn changed(roots: &[PathBuf], since: u64) -> Vec<(String, u64)> {
    let mut all = vec![];
    for r in roots {
        for e in ignore::WalkBuilder::new(files::plain(r)).standard_filters(false).filter_entry(|e| !e.file_type().is_some_and(|t| t.is_dir()) || !HEAVY.contains(&e.file_name().to_string_lossy().as_ref())).build().flatten() {
            let Some(at) = e.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64) else { continue };
            if at > since { all.push((text(e.path()), at)); if all.len() >= 2000 { return all } }
        }
    }
    all
}
/// The folder of the user, a place that is always there.
pub fn home() -> String { env::var("USERPROFILE").unwrap_or_else(|_| "C:\\".into()) }
/// The encoding most source files with other letters than English have; "" when none has any.
pub fn encoding(root: &Path) -> String {
    let (mut utf8, mut korean, mut left) = (0, 0, 3000);
    for e in ignore::WalkBuilder::new(files::plain(root)).standard_filters(false).filter_entry(|e| !e.file_type().is_some_and(|t| t.is_dir()) || !HEAVY.contains(&e.file_name().to_string_lossy().as_ref())).build().flatten() {
        if !e.path().extension().is_some_and(|x| ["java", "jsp", "xml", "sql", "js", "html", "py"].iter().any(|k| x.eq_ignore_ascii_case(k))) { continue }
        left -= 1;
        if left < 0 { break }
        let Ok(b) = fs::read(e.path()) else { continue };
        if b.len() > 2_000_000 || b.is_ascii() { continue }
        match files::decode(&b) { Some(d) if !d.lossy && d.encoding == "EUC-KR" => korean += 1, Some(d) if !d.lossy && d.encoding == "UTF-8" => utf8 += 1, _ => {} }
    }
    if utf8 + korean == 0 { "" } else if korean > utf8 { "EUC-KR" } else { "UTF-8" }.into()
}

// ---- searching with the large folders too
/// The large folders that a search leaves out, each with those inside it.
fn heavy(root: &Path, stop: &AtomicBool) -> Vec<PathBuf> {
    ignore::WalkBuilder::new(files::plain(root)).standard_filters(false).filter_entry(|e| !matches!(e.file_name().to_str(), Some(".git" | ".svn"))).build().flatten().take_while(|_| !stop.load(Relaxed))
        .filter(|e| e.depth() > 0 && e.file_type().is_some_and(|t| t.is_dir()) && matches!(e.file_name().to_str(), Some("node_modules" | "target" | "bin"))).map(|e| e.into_path())
        .filter(|p| p.file_name().is_some_and(|n| n == "node_modules") || !p.strip_prefix(root).is_ok_and(|r| r.iter().any(|d| d == "src"))).collect()
}
pub fn find_text(root: &Path, q: &search::Query, max: usize, all: bool, stop: &AtomicBool) -> Result<search::TextHits> {
    let mut out = search::text(root, q, max, stop)?;
    if !all || out.more { return Ok(out) }
    for d in heavy(root, stop) {
        let more = search::text(&d, q, max - out.hits.len() + 1, stop)?;
        for h in more.hits { if !out.hits.iter().any(|o| o.path == h.path && o.line == h.line && o.from == h.from) { out.hits.push(h) } }
        out.more = more.more || out.hits.len() > max;
        if out.more { break }
    }
    out.hits.truncate(max);
    out.files = out.hits.iter().map(|h| &h.path).collect::<std::collections::HashSet<_>>().len() as u32;
    Ok(out)
}
pub fn find_files(root: &Path, name: &str, max: usize, all: bool, stop: &AtomicBool) -> Result<Vec<search::FileHit>> {
    let mut out = search::files(root, name, max, stop)?;
    if !all { return Ok(out) }
    let top = files::plain(root);
    for d in heavy(root, stop) {
        if out.len() >= max { break }
        for mut h in search::files(&d, name, max - out.len(), stop)? {
            if out.iter().any(|o| o.path == h.path) { continue }
            h.folder = Path::new(&h.path).parent().and_then(|p| p.strip_prefix(&top).ok()).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
            out.push(h)
        }
    }
    out.truncate(max);
    Ok(out)
}

// ---- what a new project can use here
#[derive(Serialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Facts { pub jdks: Vec<java::Jdk>, /** "" when there is none */ pub python: String, pub node: String, pub npm: String, pub pnpm: String, pub yarn: String, pub maven: String, pub gradle: String, pub svn: String, pub git: String, pub home: String }
/// A Python that is really there; the one of the Windows Store is only a door to the shop.
pub fn python() -> Option<PathBuf> {
    on_path("python").or_else(|| {
        let mut all: Vec<_> = fs::read_dir(PathBuf::from(env::var_os("LOCALAPPDATA")?).join("Programs/Python")).ok()?.flatten().map(|e| e.path().join("python.exe")).filter(|p| p.is_file()).collect();
        all.sort();
        all.pop()
    }).or_else(|| on_path("py"))
}
fn gradles() -> Vec<PathBuf> {
    let dirs = |p: &Path| fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect::<Vec<_>>();
    let home = env::var_os("GRADLE_USER_HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(home()).join(".gradle"));
    let mut all: Vec<_> = dirs(&home.join("wrapper/dists")).iter().flat_map(|d| dirs(d)).flat_map(|d| dirs(&d)).map(|d| d.join("bin/gradle.bat")).filter(|p| p.is_file()).collect();
    all.sort_by_key(|p| gradle_version(p).split('.').map(|n| n.parse::<u32>().unwrap_or(0)).collect::<Vec<_>>());
    all
}
fn gradle_version(bat: &Path) -> String { bat.ancestors().nth(2).and_then(|d| d.file_name()).map(|n| n.to_string_lossy().trim_start_matches("gradle-").to_string()).filter(|v| v.starts_with(|c: char| c.is_ascii_digit())).unwrap_or_default() }
fn gradle() -> Option<PathBuf> { on_path("gradle").or_else(|| gradles().pop()) }
pub fn facts(jdk: &[PathBuf]) -> Facts {
    let s = |p: Option<PathBuf>| p.map(|p| text(&p)).unwrap_or_default();
    let vc = svn::tools();
    let vc = |id: &str| vc.iter().find(|t| t.id == id && t.problem.is_empty()).map(|t| t.path.clone()).unwrap_or_default();
    Facts { jdks: java::jdks(jdk), python: s(python()), node: s(on_path("node")), npm: s(on_path("npm")), pnpm: s(on_path("pnpm")), yarn: s(on_path("yarn")), maven: s(on_path("mvn")), gradle: s(gradle()), svn: vc("svn"), git: vc("git"), home: home() }
}

// ---- new projects
#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct NewProject {
    /** spring | java | web | ts | py | mvn | egov | any */ pub kind: String,
    pub name: String, /** the folder to make */ pub dir: String,
    /** gradle | maven | none */ pub build: String, /** 17 or 21 */ pub java: u32,
    /** for web: 10.1 | 9.0 | none */ pub runtime: String, /** for web: folder of a Tomcat, or "" */ pub tomcat: String,
    /** ts: react | vue | node | own; egov: web | boot | batch; mvn: quickstart | webapp | application | library */ pub template: String,
    /** npm | pnpm | yarn */ pub manager: String, /** makes .venv */ pub venv: bool,
    /** mvn: a build file to start from, or "" */ pub file: String, /** egov: 5.0 | 4.3 */ pub version: String,
}
#[derive(Serialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Created { pub path: String, /** the file to show first, or "" */ pub open: String, /** the next command in a terminal, or "" */ pub next: String, /** what a person should know */ pub notes: Vec<String> }

const BOOT: &str = "4.2.1";
const GRADLE: &str = "9.9.4";
const JUNIT: &str = "5.12.1";
/// Gradle 9 projects start with the newer one, which needs Java 17.
const JUNIT_NEW: &str = "6.1.3";
/// Files by their path in the project.
type Plan = Vec<(String, String)>;

/// A part of a package or an artifact: English letters and digits.
fn slug(name: &str, dash: bool) -> String {
    let s: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else if dash { '-' } else { ' ' }).filter(|c| *c != ' ').collect();
    let s = s.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    const WORDS: [&str; 30] = ["abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class", "const", "default", "do", "double", "else", "enum", "final", "float", "for", "if", "import", "int", "interface", "long", "new", "package", "public", "static", "switch", "this", "void"];
    if s.is_empty() || !dash && (s.starts_with(|c: char| c.is_ascii_digit()) || WORDS.contains(&s.as_str())) { format!("app{s}") } else { s }
}
fn xml(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;") }
fn json(s: &str) -> String { serde_json::to_string(s).unwrap_or_default() }
const IGNORE_JAVA: &str = "target/\nbuild/\nbin/\nout/\n.gradle/\n.settings/\n*.class\n*.log\n.env\n";
const IGNORE_NODE: &str = "node_modules/\ndist/\n*.log\n.env\n.env.*\n";

fn pom(p: &NewProject, packaging: &str, parent: Option<(&str, &str, &str)>, properties: &str, repositories: &str, dependencies: &str, plugins: &str) -> String {
    let parent = parent.map(|(g, a, v)| format!("  <parent>\n    <groupId>{g}</groupId>\n    <artifactId>{a}</artifactId>\n    <version>{v}</version>\n    <relativePath/>\n  </parent>\n")).unwrap_or_default();
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<project xmlns=\"http://maven.apache.org/POM/4.0.0\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"\n  xsi:schemaLocation=\"http://maven.apache.org/POM/4.0.0 https://maven.apache.org/xsd/maven-4.0.0.xsd\">\n  <modelVersion>4.0.0</modelVersion>\n{parent}\n  <groupId>com.example</groupId>\n  <artifactId>{}</artifactId>\n  <version>0.0.1-SNAPSHOT</version>\n  <packaging>{packaging}</packaging>\n  <name>{}</name>\n\n  <properties>\n{properties}    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>\n  </properties>\n{repositories}\n  <dependencies>\n{dependencies}  </dependencies>\n\n  <build>\n    <plugins>\n{plugins}    </plugins>\n  </build>\n</project>\n", slug(&p.name, true), xml(&p.name))
}
fn dep(g: &str, a: &str, version: &str, scope: &str) -> String {
    let one = |t: &str, v: &str| if v.is_empty() { String::new() } else { format!("      <{t}>{v}</{t}>\n") };
    format!("    <dependency>\n      <groupId>{g}</groupId>\n      <artifactId>{a}</artifactId>\n{}{}    </dependency>\n", one("version", version), one("scope", scope))
}
fn plugin(g: &str, a: &str, version: &str) -> String { format!("      <plugin>\n        <groupId>{g}</groupId>\n        <artifactId>{a}</artifactId>\n{}      </plugin>\n", if version.is_empty() { String::new() } else { format!("        <version>{version}</version>\n") }) }
fn compiler() -> String { plugin("org.apache.maven.plugins", "maven-compiler-plugin", "3.14.0") + &plugin("org.apache.maven.plugins", "maven-surefire-plugin", "3.5.2") }
/// The files with which Gradle is found. The official wrapper is a program that cannot be written by hand, so this one only looks for a Gradle on the computer.
fn gradle_files(p: &NewProject, notes: &mut Vec<String>) -> Plan {
    let version = gradles().last().map(|g| gradle_version(g)).filter(|v| !v.is_empty()).unwrap_or_else(|| GRADLE.into());
    if gradle().is_none() { notes.push(format!("이 PC에 Gradle이 없어 명령으로는 빌드할 수 없습니다. gradle.org에서 받아 PATH에 넣으세요. Java 분석은 처음 켤 때 Gradle {version}을 스스로 받습니다.")) }
    notes.push("gradlew.bat은 이 PC에 있는 Gradle을 찾아 실행합니다. 공식 wrapper가 필요하면 터미널에서 gradlew wrapper를 한 번 실행하세요.".into());
    vec![
        ("settings.gradle".into(), format!("rootProject.name = '{}'\n", p.name.replace('\\', "\\\\").replace('\'', "\\'"))),
        ("gradle/wrapper/gradle-wrapper.properties".into(), format!("distributionBase=GRADLE_USER_HOME\ndistributionPath=wrapper/dists\ndistributionUrl=https\\://services.gradle.org/distributions/gradle-{version}-bin.zip\nnetworkTimeout=10000\nvalidateDistributionUrl=true\nzipStoreBase=GRADLE_USER_HOME\nzipStorePath=wrapper/dists\n")),
        ("gradlew.bat".into(), "@echo off\nchcp 65001 >nul\nrem Written by Lane: runs a Gradle that is already on this computer. \"gradlew wrapper\" puts the official one in its place.\nsetlocal\ncd /d \"%~dp0\"\nset \"G=\"\nif defined GRADLE_HOME if exist \"%GRADLE_HOME%\\bin\\gradle.bat\" set \"G=%GRADLE_HOME%\\bin\\gradle.bat\"\nif not defined G for %%i in (gradle.bat) do set \"G=%%~$PATH:i\"\nif not defined GRADLE_USER_HOME set \"GRADLE_USER_HOME=%USERPROFILE%\\.gradle\"\nif not defined G for /d %%d in (\"%GRADLE_USER_HOME%\\wrapper\\dists\\gradle-*\") do for /d %%h in (\"%%d\\*\") do for /d %%v in (\"%%h\\gradle-*\") do if exist \"%%v\\bin\\gradle.bat\" set \"G=%%v\\bin\\gradle.bat\"\nif not defined G goto none\ncall \"%G%\" %*\nexit /b %ERRORLEVEL%\n:none\necho 이 PC에 Gradle이 없습니다. gradle.org에서 받아 PATH에 넣은 뒤 다시 실행하세요.\nexit /b 1\n".replace('\n', "\r\n")),
    ]
}
fn main_class(pack: &str, name: &str, note: &str) -> String { format!("package {pack};\n\npublic class App {{\n\n\tpublic static void main(String[] args) {{\n\t\tSystem.out.println(greeting(\"{}\"));\n\t}}\n\n\t/** {note} */\n\tstatic String greeting(String name) {{\n\t\treturn \"안녕하세요, \" + name;\n\t}}\n}}\n", name.replace('\\', "\\\\").replace('"', "\\\"")) }
fn test_class(pack: &str) -> String { format!("package {pack};\n\nimport static org.junit.jupiter.api.Assertions.assertEquals;\n\nimport org.junit.jupiter.api.Test;\n\nclass AppTest {{\n\n\t@Test\n\tvoid 인사말을_만든다() {{\n\t\tassertEquals(\"안녕하세요, Lane\", App.greeting(\"Lane\"));\n\t}}\n}}\n") }
/// Settings that Eclipse and the Java analysis both read; without a build tool nothing else says which Java and which folders are meant.
fn eclipse(p: &NewProject, src: &str, output: &str, libs: &[&str]) -> Plan {
    let mut path = format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<classpath>\n  <classpathentry kind=\"src\" path=\"{src}\"/>\n  <classpathentry kind=\"con\" path=\"org.eclipse.jdt.launching.JRE_CONTAINER/org.eclipse.jdt.internal.debug.ui.launcher.StandardVMType/JavaSE-{}\"/>\n", p.java);
    for l in libs { path += &format!("  <classpathentry kind=\"lib\" path=\"{l}\"/>\n") }
    vec![
        (".classpath".into(), path + &format!("  <classpathentry kind=\"output\" path=\"{output}\"/>\n</classpath>\n")),
        (".project".into(), format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<projectDescription>\n  <name>{}</name>\n  <comment></comment>\n  <projects></projects>\n  <buildSpec>\n    <buildCommand>\n      <name>org.eclipse.jdt.core.javabuilder</name>\n      <arguments></arguments>\n    </buildCommand>\n  </buildSpec>\n  <natures>\n    <nature>org.eclipse.jdt.core.javanature</nature>\n  </natures>\n</projectDescription>\n", xml(&p.name))),
        (".settings/org.eclipse.jdt.core.prefs".into(), format!("eclipse.preferences.version=1\norg.eclipse.jdt.core.compiler.codegen.targetPlatform={0}\norg.eclipse.jdt.core.compiler.compliance={0}\norg.eclipse.jdt.core.compiler.source={0}\norg.eclipse.jdt.core.compiler.release=enabled\n", p.java)),
        (".settings/org.eclipse.core.resources.prefs".into(), "eclipse.preferences.version=1\nencoding/<project>=UTF-8\n".into()),
    ]
}
fn web_xml(young: bool, inner: &str) -> String {
    let (ns, at, v) = if young { ("https://jakarta.ee/xml/ns/jakartaee", "https://jakarta.ee/xml/ns/jakartaee/web-app_6_0.xsd", "6.0") } else { ("http://xmlns.jcp.org/xml/ns/javaee", "http://xmlns.jcp.org/xml/ns/javaee/web-app_4_0.xsd", "4.0") };
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<web-app xmlns=\"{ns}\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"\n  xsi:schemaLocation=\"{ns} {at}\" version=\"{v}\">\n{inner}</web-app>\n")
}

fn spring(p: &NewProject, notes: &mut Vec<String>) -> (Plan, String) {
    let pack = format!("com.example.{}", slug(&p.name, false));
    let at = pack.replace('.', "/");
    let mut f = vec![
        (format!("src/main/java/{at}/Application.java"), format!("package {pack};\n\nimport org.springframework.boot.SpringApplication;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n\n@SpringBootApplication\npublic class Application {{\n\n\tpublic static void main(String[] args) {{\n\t\tSpringApplication.run(Application.class, args);\n\t}}\n}}\n")),
        (format!("src/main/java/{at}/web/HelloController.java"), format!("package {pack}.web;\n\nimport org.springframework.web.bind.annotation.GetMapping;\nimport org.springframework.web.bind.annotation.RequestParam;\nimport org.springframework.web.bind.annotation.RestController;\n\n@RestController\npublic class HelloController {{\n\n\t@GetMapping(\"/hello\")\n\tpublic String hello(@RequestParam(name = \"name\", defaultValue = \"Lane\") String name) {{\n\t\treturn \"안녕하세요, \" + name;\n\t}}\n}}\n")),
        (format!("src/test/java/{at}/ApplicationTests.java"), format!("package {pack};\n\nimport org.junit.jupiter.api.Test;\nimport org.springframework.boot.test.context.SpringBootTest;\n\n@SpringBootTest\nclass ApplicationTests {{\n\n\t@Test\n\tvoid contextLoads() {{\n\t}}\n}}\n")),
        ("src/main/resources/application.properties".into(), format!("spring.application.name={}\nserver.port=8080\n", slug(&p.name, true))),
        (".gitignore".into(), IGNORE_JAVA.into()),
    ];
    if p.build == "maven" {
        let b = "org.springframework.boot";
        f.push(("pom.xml".into(), pom(p, "jar", Some((b, "spring-boot-starter-parent", BOOT)), &format!("    <java.version>{}</java.version>\n", p.java), "", &(dep(b, "spring-boot-starter-webmvc", "", "") + &dep(b, "spring-boot-starter-webmvc-test", "", "test")), &plugin(b, "spring-boot-maven-plugin", ""))));
    } else {
        f.extend(gradle_files(p, notes));
        f.push(("build.gradle".into(), format!("plugins {{\n\tid 'java'\n\tid 'org.springframework.boot' version '{BOOT}'\n\tid 'io.spring.dependency-management' version '1.1.7'\n}}\n\ngroup = 'com.example'\nversion = '0.0.1-SNAPSHOT'\n\njava {{\n\ttoolchain {{\n\t\tlanguageVersion = JavaLanguageVersion.of({})\n\t}}\n}}\n\nrepositories {{\n\tmavenCentral()\n}}\n\ndependencies {{\n\timplementation 'org.springframework.boot:spring-boot-starter-webmvc'\n\ttestImplementation 'org.springframework.boot:spring-boot-starter-webmvc-test'\n\ttestRuntimeOnly 'org.junit.platform:junit-platform-launcher'\n}}\n\ntasks.withType(JavaCompile).configureEach {{\n\toptions.encoding = 'UTF-8'\n}}\n\ntasks.named('test') {{\n\tuseJUnitPlatform()\n}}\n", p.java)));
    }
    notes.push(format!("Spring Boot {BOOT}과 라이브러리는 처음 빌드하거나 Java 분석을 켤 때 Maven Central에서 받습니다."));
    (f, format!("src/main/java/{at}/web/HelloController.java"))
}
/// A plain Java program with one of the build tools.
fn java_project(p: &NewProject, library: bool, notes: &mut Vec<String>) -> (Plan, String) {
    let pack = format!("com.example.{}", slug(&p.name, false));
    let at = pack.replace('.', "/");
    let app = main_class(&pack, &p.name, "인사말을 만든다.");
    if p.build == "none" {
        let mut f = eclipse(p, "src", "bin", &[]);
        f.push((format!("src/{at}/App.java"), app));
        f.push((".gitignore".into(), IGNORE_JAVA.replace(".settings/\n", "")));
        return (f, format!("src/{at}/App.java"));
    }
    let mut f = vec![(format!("src/main/java/{at}/App.java"), app), (format!("src/test/java/{at}/AppTest.java"), test_class(&pack)), (".gitignore".into(), IGNORE_JAVA.into())];
    if p.build == "maven" {
        f.push(("pom.xml".into(), pom(p, "jar", None, &format!("    <maven.compiler.release>{}</maven.compiler.release>\n", p.java), "", &dep("org.junit.jupiter", "junit-jupiter", JUNIT, "test"), &compiler())));
    } else {
        f.extend(gradle_files(p, notes));
        let (id, main) = if library { ("java-library", String::new()) } else { ("application", format!("application {{\n\tmainClass = '{pack}.App'\n}}\n\n")) };
        f.push(("build.gradle".into(), format!("plugins {{\n\tid '{id}'\n}}\n\ngroup = 'com.example'\nversion = '0.0.1-SNAPSHOT'\n\njava {{\n\ttoolchain {{\n\t\tlanguageVersion = JavaLanguageVersion.of({})\n\t}}\n}}\n\nrepositories {{\n\tmavenCentral()\n}}\n\ndependencies {{\n\ttestImplementation 'org.junit.jupiter:junit-jupiter:{JUNIT_NEW}'\n\ttestRuntimeOnly 'org.junit.platform:junit-platform-launcher'\n}}\n\n{main}tasks.withType(JavaCompile).configureEach {{\n\toptions.encoding = 'UTF-8'\n}}\n\ntasks.named('test') {{\n\tuseJUnitPlatform()\n}}\n", p.java)));
    }
    notes.push("테스트에 쓰는 JUnit은 처음 빌드할 때 Maven Central에서 받습니다.".into());
    (f, format!("src/main/java/{at}/App.java"))
}
fn web(p: &NewProject, notes: &mut Vec<String>) -> Result<(Plan, String, Vec<(PathBuf, String)>)> {
    let pack = format!("com.example.{}", slug(&p.name, false));
    let at = pack.replace('.', "/");
    let (young, mut copies, mut libs) = (p.runtime != "9.0", vec![], vec![]);
    if p.runtime != "none" && !p.tomcat.is_empty() {
        let t = tomcat::look(Path::new(&p.tomcat))?;
        if t.line != p.runtime { return Err(format!("고른 폴더는 Tomcat {}입니다. Target runtime을 맞추거나 Tomcat v{} 폴더를 고르세요.", if t.version.is_empty() { "버전을 알 수 없는 것" } else { &t.version }, p.runtime)) }
        for j in ["servlet-api.jar", "jsp-api.jar"] { let from = Path::new(&t.home).join("lib").join(j); if from.is_file() { copies.push((from, format!("lib/{j}"))); libs.push(format!("lib/{j}")) } }
    }
    let servlet = libs.iter().any(|l| l.ends_with("servlet-api.jar"));
    let mut f = eclipse(p, "src/main/java", "build/classes", &libs.iter().map(String::as_str).collect::<Vec<_>>());
    f.push(("src/main/webapp/WEB-INF/web.xml".into(), web_xml(young, &format!("  <display-name>{}</display-name>\n  <welcome-file-list>\n    <welcome-file>index.jsp</welcome-file>\n  </welcome-file-list>\n", xml(&p.name)))));
    f.push(("src/main/webapp/index.jsp".into(), format!("<%@ page language=\"java\" contentType=\"text/html; charset=UTF-8\" pageEncoding=\"UTF-8\" %>\n<!DOCTYPE html>\n<html lang=\"ko\">\n<head>\n  <meta charset=\"UTF-8\">\n  <title>{0}</title>\n</head>\n<body>\n  <h1>{0}</h1>\n  <p>지금은 <%= {pack}.Clock.now() %> 입니다.</p>\n{1}</body>\n</html>\n", xml(&p.name), if servlet { "  <p><a href=\"hello\">서블릿 열기</a></p>\n" } else { "" })));
    f.push((format!("src/main/java/{at}/Clock.java"), format!("package {pack};\n\nimport java.time.LocalDateTime;\nimport java.time.format.DateTimeFormatter;\n\n/** 화면에 보일 지금 시각. */\npublic class Clock {{\n\n\tpublic static String now() {{\n\t\treturn LocalDateTime.now().format(DateTimeFormatter.ofPattern(\"yyyy-MM-dd HH:mm\"));\n\t}}\n}}\n")));
    if servlet {
        let ns = if young { "jakarta" } else { "javax" };
        f.push((format!("src/main/java/{at}/HelloServlet.java"), format!("package {pack};\n\nimport java.io.IOException;\n\nimport {ns}.servlet.annotation.WebServlet;\nimport {ns}.servlet.http.HttpServlet;\nimport {ns}.servlet.http.HttpServletRequest;\nimport {ns}.servlet.http.HttpServletResponse;\n\n@WebServlet(\"/hello\")\npublic class HelloServlet extends HttpServlet {{\n\n\tprivate static final long serialVersionUID = 1L;\n\n\t@Override\n\tprotected void doGet(HttpServletRequest request, HttpServletResponse response) throws IOException {{\n\t\tresponse.setContentType(\"text/plain; charset=UTF-8\");\n\t\tresponse.getWriter().println(\"안녕하세요, 지금은 \" + Clock.now());\n\t}}\n}}\n")));
        notes.push("서블릿을 컴파일하는 데 쓰는 jar 2개를 고른 Tomcat에서 프로젝트의 lib 폴더로 복사했습니다. 내려받은 것은 없습니다.".into());
    } else { notes.push(if p.runtime == "none" { "Target runtime이 없어 서블릿 예제를 뺐습니다. JSP는 어느 Tomcat에서나 됩니다.".into() } else { format!("Tomcat v{} 폴더를 고르지 않아 서블릿 예제를 뺐습니다. 실행할 때 Tomcat 폴더를 고르세요.", p.runtime) }) }
    f.push((".gitignore".into(), IGNORE_JAVA.replace(".settings/\n", "")));
    Ok((f, "src/main/webapp/index.jsp".into(), copies))
}
fn script(p: &NewProject, notes: &mut Vec<String>) -> (Plan, String, String) {
    let m = if ["pnpm", "yarn"].contains(&p.manager.as_str()) { p.manager.as_str() } else { "npm" };
    let package = |scripts: &str, more: &str| format!("{{\n  \"name\": {},\n  \"version\": \"0.0.1\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"scripts\": {{\n{scripts}  }},\n  \"devEngines\": {{\n    \"packageManager\": {{ \"name\": \"{m}\", \"onFail\": \"warn\" }}\n  }}{more}\n}}\n", json(&slug(&p.name, true)));
    let mut f: Plan = vec![(".gitignore".into(), IGNORE_NODE.into())];
    if m == "yarn" { f.push((".yarnrc.yml".into(), "nodeLinker: node-modules\n".into())) }
    let title = xml(&p.name);
    match p.template.as_str() {
        t @ ("react" | "vue") => {
            let react = t == "react";
            let (libs, dev) = if react { ("    \"react\": \"^19.0.0\",\n    \"react-dom\": \"^19.0.0\"\n", "    \"@types/react\": \"^19.0.0\",\n    \"@types/react-dom\": \"^19.0.0\",\n    \"@vitejs/plugin-react\": \"latest\",\n") } else { ("    \"vue\": \"^3.5.0\"\n", "    \"@vitejs/plugin-vue\": \"latest\",\n") };
            f.push(("package.json".into(), package("    \"dev\": \"vite\",\n    \"build\": \"vite build\",\n    \"preview\": \"vite preview\"\n", &format!(",\n  \"dependencies\": {{\n{libs}  }},\n  \"devDependencies\": {{\n{dev}    \"typescript\": \"^5.0.0\",\n    \"vite\": \"latest\"\n  }}"))));
            f.push(("index.html".into(), format!("<!doctype html>\n<html lang=\"ko\">\n<head>\n  <meta charset=\"UTF-8\">\n  <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n  <title>{title}</title>\n</head>\n<body>\n  <div id=\"app\"></div>\n  <script type=\"module\" src=\"/src/main.{}\"></script>\n</body>\n</html>\n", if react { "tsx" } else { "ts" })));
            f.push(("vite.config.ts".into(), format!("import {{ defineConfig }} from 'vite'\nimport {t} from '@vitejs/plugin-{t}'\n\nexport default defineConfig({{ plugins: [{t}()] }})\n")));
            f.push(("tsconfig.json".into(), format!("{{\n  \"compilerOptions\": {{\n    \"target\": \"ES2022\",\n    \"module\": \"ESNext\",\n    \"moduleResolution\": \"bundler\",\n    \"lib\": [\"ES2022\", \"DOM\", \"DOM.Iterable\"],\n{}    \"strict\": true,\n    \"skipLibCheck\": true,\n    \"noEmit\": true\n  }},\n  \"include\": [\"src\"]\n}}\n", if react { "    \"jsx\": \"react-jsx\",\n" } else { "" })));
            let first = if react {
                f.push(("src/main.tsx".into(), "import { StrictMode } from 'react'\nimport { createRoot } from 'react-dom/client'\nimport { App } from './App'\n\ncreateRoot(document.getElementById('app')!).render(\n  <StrictMode>\n    <App />\n  </StrictMode>,\n)\n".into()));
                f.push(("src/App.tsx".into(), format!("import {{ useState }} from 'react'\n\nexport function App() {{\n  const [count, setCount] = useState(0)\n  return (\n    <main>\n      <h1>{{{}}}</h1>\n      <button onClick={{() => setCount(count + 1)}}>누른 횟수 {{count}}</button>\n    </main>\n  )\n}}\n", json(&p.name))));
                "src/App.tsx"
            } else {
                f.push(("src/main.ts".into(), "import { createApp } from 'vue'\nimport App from './App.vue'\n\ncreateApp(App).mount('#app')\n".into()));
                f.push(("src/env.d.ts".into(), "declare module '*.vue' {\n  import type { DefineComponent } from 'vue'\n  const component: DefineComponent\n  export default component\n}\n".into()));
                f.push(("src/App.vue".into(), format!("<script setup lang=\"ts\">\nimport {{ ref }} from 'vue'\n\nconst title = {}\nconst count = ref(0)\n</script>\n\n<template>\n  <main>\n    <h1>{{{{ title }}}}</h1>\n    <button @click=\"count++\">누른 횟수 {{{{ count }}}}</button>\n  </main>\n</template>\n", json(&p.name).replace("</", "<\\/"))));
                "src/App.vue"
            };
            notes.push(format!("{}와 Vite는 아직 받지 않았습니다. 터미널에서 {m} install을 실행하면 npm 저장소에서 받습니다.", if react { "React" } else { "Vue" }));
            (f, first.into(), format!("{m} install"))
        }
        "node" => {
            f.push(("package.json".into(), package("    \"start\": \"node src/server.js\",\n    \"test\": \"node --test\"\n", "")));
            f.push(("src/server.js".into(), "import { createServer } from 'node:http'\nimport { pathToFileURL } from 'node:url'\n\nexport const greeting = name => `안녕하세요, ${name || 'Lane'}`\n\nexport const server = createServer((request, response) => {\n  const url = new URL(request.url ?? '/', 'http://localhost')\n  response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })\n  response.end(greeting(url.searchParams.get('name')))\n})\n\n// Only when started itself, not when a test reads it.\nif (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {\n  const port = Number(process.env.PORT ?? 3000)\n  server.listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}/`))\n}\n".into()));
            f.push(("test/server.test.js".into(), "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\nimport { greeting } from '../src/server.js'\n\ntest('인사말을 만든다', () => assert.equal(greeting('Lane'), '안녕하세요, Lane'))\n".into()));
            notes.push("다른 라이브러리 없이 바로 실행됩니다.".into());
            (f, "src/server.js".into(), format!("{m} start"))
        }
        _ => {
            f.push(("package.json".into(), package("    \"start\": \"node src/index.js\"\n", "")));
            f.push(("src/index.js".into(), format!("console.log({} + ': 준비됐습니다.')\n", json(&p.name))));
            notes.push("라이브러리는 필요할 때 직접 더하세요.".into());
            (f, "src/index.js".into(), format!("{m} start"))
        }
    }
}
const EGOV_REPOSITORIES: &str = "\n  <repositories>\n    <repository>\n      <id>central</id>\n      <url>https://repo1.maven.org/maven2/</url>\n    </repository>\n    <repository>\n      <id>egovframe</id>\n      <url>https://maven.egovframe.go.kr/maven/</url>\n      <snapshots><enabled>false</enabled></snapshots>\n    </repository>\n  </repositories>\n";
fn egov(p: &NewProject, notes: &mut Vec<String>) -> (Plan, String) {
    let pack = format!("com.example.{}", slug(&p.name, false));
    let at = pack.replace('.', "/");
    let young = p.version != "4.3";
    // The libraries got new names with 5.0.
    let rte = |n: &str, version: &str| if young { dep("org.egovframe.rte", &format!("egovframe-rte-{}", n.replace('.', "-")), "", "") } else { dep("org.egovframe.rte", &format!("org.egovframe.rte.{n}"), version, "") };
    let ee = if young { "jakarta" } else { "javax" };
    let mut f: Plan = vec![(".gitignore".into(), IGNORE_JAVA.into())];
    let service = |f: &mut Plan| {
        f.push((format!("src/main/java/{at}/service/HelloService.java"), format!("package {pack}.service;\n\npublic interface HelloService {{\n\n\tString greeting(String name);\n}}\n")));
        f.push((format!("src/main/java/{at}/service/impl/HelloServiceImpl.java"), format!("package {pack}.service.impl;\n\nimport org.egovframe.rte.fdl.cmmn.EgovAbstractServiceImpl;\nimport org.springframework.stereotype.Service;\n\nimport {pack}.service.HelloService;\n\n@Service(\"helloService\")\npublic class HelloServiceImpl extends EgovAbstractServiceImpl implements HelloService {{\n\n\t@Override\n\tpublic String greeting(String name) {{\n\t\treturn \"안녕하세요, \" + name;\n\t}}\n}}\n")));
    };
    let properties = if young { "    <java.version>17</java.version>\n".to_string() } else { "    <java.version>1.8</java.version>\n    <egovframe.rte.version>4.3.0</egovframe.rte.version>\n".to_string() };
    let boot = || if young { ("org.egovframe.boot", "egovframe-boot-starter-parent", "5.0.0") } else { ("org.springframework.boot", "spring-boot-starter-parent", "2.7.18") };
    let app = |more: &str, annotation: &str, body: &str| format!("package {pack};\n\nimport org.springframework.boot.SpringApplication;\nimport org.springframework.boot.autoconfigure.SpringBootApplication;\n{more}\n{annotation}@SpringBootApplication\npublic class Application {{\n\n\tpublic static void main(String[] args) {{\n\t\t{body}\n\t}}\n");
    let boot_plugin = plugin("org.springframework.boot", "spring-boot-maven-plugin", "");
    let open = match p.template.as_str() {
        "boot" => {
            f.push(("pom.xml".into(), pom(p, "jar", Some(boot()), &properties, EGOV_REPOSITORIES, &(rte("fdl.cmmn", "${egovframe.rte.version}") + &dep("org.springframework.boot", "spring-boot-starter-web", "", "") + &dep("org.springframework.boot", "spring-boot-starter-test", "", "test")), &boot_plugin)));
            f.push((format!("src/main/java/{at}/Application.java"), app("import org.springframework.context.annotation.Bean;\nimport org.egovframe.rte.fdl.cmmn.trace.LeaveaTrace;\n", "", "SpringApplication.run(Application.class, args);") + "\n\t/** EgovAbstractServiceImpl이 이름으로 찾는다. */\n\t@Bean\n\tpublic LeaveaTrace leaveaTrace() {\n\t\treturn new LeaveaTrace();\n\t}\n}\n"));
            service(&mut f);
            f.push((format!("src/main/java/{at}/web/HelloController.java"), format!("package {pack}.web;\n\nimport {ee}.annotation.Resource;\n\nimport org.springframework.web.bind.annotation.GetMapping;\nimport org.springframework.web.bind.annotation.RequestParam;\nimport org.springframework.web.bind.annotation.RestController;\n\nimport {pack}.service.HelloService;\n\n@RestController\npublic class HelloController {{\n\n\t@Resource(name = \"helloService\")\n\tprivate HelloService helloService;\n\n\t@GetMapping(\"/hello.do\")\n\tpublic String hello(@RequestParam(name = \"name\", defaultValue = \"Lane\") String name) {{\n\t\treturn helloService.greeting(name);\n\t}}\n}}\n")));
            f.push(("src/main/resources/application.properties".into(), "server.port=8080\n".into()));
            format!("src/main/java/{at}/web/HelloController.java")
        }
        "batch" => {
            f.push(("pom.xml".into(), pom(p, "jar", Some(boot()), &properties, EGOV_REPOSITORIES, &(rte("bat.core", "${egovframe.rte.version}") + &dep("org.springframework.boot", "spring-boot-starter-batch", "", "") + &dep("org.hsqldb", "hsqldb", "", "runtime")), &boot_plugin)));
            let end = "System.exit(SpringApplication.exit(SpringApplication.run(Application.class, args)));";
            f.push((format!("src/main/java/{at}/Application.java"), if young { app("", "", end) } else { app("import org.springframework.batch.core.configuration.annotation.EnableBatchProcessing;\n", "@EnableBatchProcessing\n", end) } + "}\n"));
            let work = "(contribution, context) -> {\n\t\t\tSystem.out.println(\"배치를 실행했습니다.\");\n\t\t\treturn RepeatStatus.FINISHED;\n\t\t}";
            f.push((format!("src/main/java/{at}/job/HelloJob.java"), if young {
                format!("package {pack}.job;\n\nimport org.springframework.batch.core.Job;\nimport org.springframework.batch.core.Step;\nimport org.springframework.batch.core.job.builder.JobBuilder;\nimport org.springframework.batch.core.repository.JobRepository;\nimport org.springframework.batch.core.step.builder.StepBuilder;\nimport org.springframework.batch.repeat.RepeatStatus;\nimport org.springframework.context.annotation.Bean;\nimport org.springframework.context.annotation.Configuration;\nimport org.springframework.transaction.PlatformTransactionManager;\n\n@Configuration\npublic class HelloJob {{\n\n\t@Bean\n\tpublic Job helloBatch(JobRepository repository, Step helloStep) {{\n\t\treturn new JobBuilder(\"helloBatch\", repository).start(helloStep).build();\n\t}}\n\n\t@Bean\n\tpublic Step helloStep(JobRepository repository, PlatformTransactionManager transactions) {{\n\t\treturn new StepBuilder(\"helloStep\", repository).tasklet({work}, transactions).build();\n\t}}\n}}\n")
            } else {
                format!("package {pack}.job;\n\nimport org.springframework.batch.core.Job;\nimport org.springframework.batch.core.Step;\nimport org.springframework.batch.core.configuration.annotation.JobBuilderFactory;\nimport org.springframework.batch.core.configuration.annotation.StepBuilderFactory;\nimport org.springframework.batch.repeat.RepeatStatus;\nimport org.springframework.context.annotation.Bean;\nimport org.springframework.context.annotation.Configuration;\n\n@Configuration\npublic class HelloJob {{\n\n\t@Bean\n\tpublic Job helloBatch(JobBuilderFactory jobs, Step helloStep) {{\n\t\treturn jobs.get(\"helloBatch\").start(helloStep).build();\n\t}}\n\n\t@Bean\n\tpublic Step helloStep(StepBuilderFactory steps) {{\n\t\treturn steps.get(\"helloStep\").tasklet({work}).build();\n\t}}\n}}\n")
            }));
            f.push(("src/main/resources/application.properties".into(), "# 실행 기록은 메모리의 HSQLDB에 두며 끝나면 사라진다.\nspring.datasource.url=jdbc:hsqldb:mem:batch\n".into()));
            format!("src/main/java/{at}/job/HelloJob.java")
        }
        _ => {
            let web = if young { (dep("jakarta.servlet", "jakarta.servlet-api", "", "provided"), dep("org.junit.jupiter", "junit-jupiter-api", "", "test")) } else { (dep("javax.servlet", "javax.servlet-api", "4.0.1", "provided"), String::new()) };
            let old = if young { properties.clone() } else { properties.replace("    <java.version>1.8</java.version>\n", "    <maven.compiler.source>1.8</maven.compiler.source>\n    <maven.compiler.target>1.8</maven.compiler.target>\n") };
            f.push(("pom.xml".into(), pom(p, "war", young.then_some(("org.egovframe.web", "egovframe-web-config-parent", "5.0.0")), &old, EGOV_REPOSITORIES, &(rte("ptl.mvc", "${egovframe.rte.version}") + &web.0 + &web.1), &(plugin("org.apache.maven.plugins", "maven-war-plugin", if young { "" } else { "3.4.0" }) + &if young { String::new() } else { compiler() }))));
            let servlet = "  <context-param>\n    <param-name>contextConfigLocation</param-name>\n    <param-value>classpath:spring/context-common.xml</param-value>\n  </context-param>\n  <listener>\n    <listener-class>org.springframework.web.context.ContextLoaderListener</listener-class>\n  </listener>\n  <filter>\n    <filter-name>encoding</filter-name>\n    <filter-class>org.springframework.web.filter.CharacterEncodingFilter</filter-class>\n    <init-param>\n      <param-name>encoding</param-name>\n      <param-value>UTF-8</param-value>\n    </init-param>\n  </filter>\n  <filter-mapping>\n    <filter-name>encoding</filter-name>\n    <url-pattern>*.do</url-pattern>\n  </filter-mapping>\n  <servlet>\n    <servlet-name>action</servlet-name>\n    <servlet-class>org.springframework.web.servlet.DispatcherServlet</servlet-class>\n    <init-param>\n      <param-name>contextConfigLocation</param-name>\n      <param-value>/WEB-INF/dispatcher-servlet.xml</param-value>\n    </init-param>\n    <load-on-startup>1</load-on-startup>\n  </servlet>\n  <servlet-mapping>\n    <servlet-name>action</servlet-name>\n    <url-pattern>*.do</url-pattern>\n  </servlet-mapping>\n  <welcome-file-list>\n    <welcome-file>index.jsp</welcome-file>\n  </welcome-file-list>\n";
            f.push(("src/main/webapp/WEB-INF/web.xml".into(), web_xml(young, servlet)));
            let beans = |inner: &str| format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<beans xmlns=\"http://www.springframework.org/schema/beans\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"\n  xmlns:context=\"http://www.springframework.org/schema/context\" xmlns:mvc=\"http://www.springframework.org/schema/mvc\"\n  xsi:schemaLocation=\"http://www.springframework.org/schema/beans http://www.springframework.org/schema/beans/spring-beans.xsd\n    http://www.springframework.org/schema/context http://www.springframework.org/schema/context/spring-context.xsd\n    http://www.springframework.org/schema/mvc http://www.springframework.org/schema/mvc/spring-mvc.xsd\">\n\n{inner}\n</beans>\n");
            f.push(("src/main/resources/spring/context-common.xml".into(), beans(&format!("  <context:component-scan base-package=\"{pack}\">\n    <context:exclude-filter type=\"annotation\" expression=\"org.springframework.stereotype.Controller\"/>\n  </context:component-scan>\n\n  <!-- EgovAbstractServiceImpl이 이름으로 찾는 두 가지 -->\n  <bean id=\"messageSource\" class=\"org.springframework.context.support.ReloadableResourceBundleMessageSource\">\n    <property name=\"basename\" value=\"classpath:message/message-common\"/>\n    <property name=\"defaultEncoding\" value=\"UTF-8\"/>\n  </bean>\n  <bean id=\"leaveaTrace\" class=\"org.egovframe.rte.fdl.cmmn.trace.LeaveaTrace\"/>\n"))));
            f.push(("src/main/resources/message/message-common.properties".into(), "fail.common.msg=처리하지 못했습니다.\n".into()));
            f.push(("src/main/webapp/WEB-INF/dispatcher-servlet.xml".into(), beans(&format!("  <context:component-scan base-package=\"{pack}\" use-default-filters=\"false\">\n    <context:include-filter type=\"annotation\" expression=\"org.springframework.stereotype.Controller\"/>\n  </context:component-scan>\n  <mvc:annotation-driven/>\n\n  <bean class=\"org.springframework.web.servlet.view.InternalResourceViewResolver\">\n    <property name=\"prefix\" value=\"/WEB-INF/views/\"/>\n    <property name=\"suffix\" value=\".jsp\"/>\n  </bean>\n"))));
            service(&mut f);
            f.push((format!("src/main/java/{at}/web/HelloController.java"), format!("package {pack}.web;\n\nimport {ee}.annotation.Resource;\n\nimport org.springframework.stereotype.Controller;\nimport org.springframework.ui.ModelMap;\nimport org.springframework.web.bind.annotation.RequestMapping;\nimport org.springframework.web.bind.annotation.RequestParam;\n\nimport {pack}.service.HelloService;\n\n@Controller\npublic class HelloController {{\n\n\t@Resource(name = \"helloService\")\n\tprivate HelloService helloService;\n\n\t@RequestMapping(\"/hello.do\")\n\tpublic String hello(@RequestParam(name = \"name\", defaultValue = \"Lane\") String name, ModelMap model) {{\n\t\tmodel.addAttribute(\"greeting\", helloService.greeting(name));\n\t\treturn \"hello\";\n\t}}\n}}\n")));
            let page = "<%@ page language=\"java\" contentType=\"text/html; charset=UTF-8\" pageEncoding=\"UTF-8\" %>\n";
            f.push(("src/main/webapp/index.jsp".into(), format!("{page}<% response.sendRedirect(\"hello.do\"); %>\n")));
            f.push(("src/main/webapp/WEB-INF/views/hello.jsp".into(), format!("{page}<!DOCTYPE html>\n<html lang=\"ko\">\n<head>\n  <meta charset=\"UTF-8\">\n  <title>{0}</title>\n</head>\n<body>\n  <h1>{0}</h1>\n  <p><%= org.springframework.web.util.HtmlUtils.htmlEscape(String.valueOf(request.getAttribute(\"greeting\"))) %></p>\n</body>\n</html>\n", xml(&p.name))));
            format!("src/main/java/{at}/web/HelloController.java")
        }
    };
    notes.push(format!("전자정부프레임워크의 공식 템플릿이 아니라, 실행환경 {}을 쓰는 최소 구성을 Lane이 직접 만들었습니다. 게시판 같은 예제와 공통 컴포넌트는 들어 있지 않습니다.", if young { "5.0.0" } else { "4.3.0" }));
    notes.push("실행환경과 Spring은 처음 빌드하거나 Java 분석을 켤 때 Maven Central과 maven.egovframe.go.kr에서 받습니다.".into());
    (f, open)
}
/// A web project for Maven, as the archetype maven-archetype-webapp makes it, with a test and a page.
fn maven_webapp(p: &NewProject, notes: &mut Vec<String>) -> (Plan, String) {
    let deps = dep("jakarta.servlet", "jakarta.servlet-api", "6.0.0", "provided") + &dep("org.junit.jupiter", "junit-jupiter", JUNIT, "test");
    notes.push("서블릿 API와 JUnit은 처음 빌드하거나 Java 분석을 켤 때 Maven Central에서 받습니다. Tomcat 10.1에 맞춘 구성입니다.".into());
    (vec![
        ("pom.xml".into(), pom(p, "war", None, &format!("    <maven.compiler.release>{}</maven.compiler.release>\n", p.java), "", &deps, &(compiler() + &plugin("org.apache.maven.plugins", "maven-war-plugin", "3.4.0")))),
        ("src/main/webapp/WEB-INF/web.xml".into(), web_xml(true, &format!("  <display-name>{}</display-name>\n", xml(&p.name)))),
        ("src/main/webapp/index.jsp".into(), format!("<%@ page contentType=\"text/html; charset=UTF-8\" pageEncoding=\"UTF-8\" %>\n<!DOCTYPE html>\n<html lang=\"ko\">\n<head><meta charset=\"UTF-8\"><title>{0}</title></head>\n<body><h1>{0}</h1></body>\n</html>\n", xml(&p.name))),
        (".gitignore".into(), IGNORE_JAVA.into()),
    ], "src/main/webapp/index.jsp".into())
}
/// A new project around a build file that a person already has.
fn from_build_file(p: &NewProject) -> Result<(Plan, String, Vec<(PathBuf, String)>)> {
    let from = files::plain(Path::new(&p.file));
    let name = from.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    if !["pom.xml", "build.gradle", "build.gradle.kts"].contains(&name.as_str()) { return Err("pom.xml이나 build.gradle 파일을 고르세요.".into()) }
    let s = files::read(&from)?.text;
    if name == "pom.xml" && Regex::new(r"<module>").unwrap().is_match(&s) { return Err("하위 모듈이 있는 pom.xml은 그 모듈 없이 쓸 수 없습니다. '폴더 또는 프로젝트 열기'로 그 폴더를 여세요.".into()) }
    let mut copies = vec![(from.clone(), name.clone())];
    for n in ["settings.gradle", "settings.gradle.kts", "gradle.properties", "gradle/wrapper/gradle-wrapper.properties", "gradle/wrapper/gradle-wrapper.jar", "gradlew", "gradlew.bat"] { let f = from.with_file_name("").join(n); if name != "pom.xml" && f.is_file() { copies.push((f, n.into())) } }
    let mut plan: Plan = vec![(".gitignore".into(), IGNORE_JAVA.into())];
    if !copies.iter().any(|c| c.1 == "gradlew.bat") && name != "pom.xml" { plan.extend(gradle_files(p, &mut vec![]).into_iter().filter(|f| !copies.iter().any(|c| c.1 == f.0 || c.1 == format!("{}.kts", f.0)))) }
    let pack = format!("com.example.{}", slug(&p.name, false));
    let at = format!("src/main/java/{}/App.java", pack.replace('.', "/"));
    plan.push((at, main_class(&pack, &p.name, "인사말을 만든다.")));
    if s.contains("<packaging>war</packaging>") { plan.push(("src/main/webapp/WEB-INF/web.xml".into(), web_xml(!s.contains("javax.servlet"), ""))) }
    Ok((plan, name, copies))
}

/// Everything that will be in the folder, before anything is written.
fn plan(p: &NewProject) -> Result<(Plan, Created, Vec<(PathBuf, String)>)> {
    let mut out = Created::default();
    let (mut copies, n) = (vec![], &mut out.notes);
    let files = match p.kind.as_str() {
        "spring" => { let r = spring(p, n); out.open = r.1; r.0 }
        "java" => { let r = java_project(p, false, n); out.open = r.1; r.0 }
        "web" => { let r = web(p, n)?; (out.open, copies) = (r.1, r.2); r.0 }
        "ts" => { let r = script(p, n); (out.open, out.next) = (r.1, r.2); r.0 }
        "py" => {
            out.open = "main.py".into();
            out.next = if p.venv { ".venv\\Scripts\\python main.py" } else { "python main.py" }.into();
            vec![("main.py".into(), format!("def greeting(name: str) -> str:\n    return f\"안녕하세요, {{name}}\"\n\n\nif __name__ == \"__main__\":\n    print(greeting({}))\n", json(&p.name))),
                ("test_main.py".into(), "import unittest\n\nfrom main import greeting\n\n\nclass GreetingTest(unittest.TestCase):\n    def test_greeting(self):\n        self.assertEqual(greeting(\"Lane\"), \"안녕하세요, Lane\")\n\n\nif __name__ == \"__main__\":\n    unittest.main()\n".into()),
                ("requirements.txt".into(), "# 쓰는 라이브러리를 한 줄에 하나씩 적는다.\n".into()), (".gitignore".into(), ".venv/\n__pycache__/\n*.pyc\n.env\n".into())]
        }
        "mvn" if !p.file.is_empty() => { let r = from_build_file(p)?; (out.open, copies) = (r.1, r.2); n.push("고른 빌드 파일을 새 프로젝트로 복사했습니다. 원본은 그대로입니다. 라이브러리는 처음 빌드할 때 그 파일에 적힌 저장소에서 받습니다.".into()); r.0 }
        "mvn" => {
            let of = |b: &str| NewProject { build: b.into(), ..p.clone() };
            let r = match p.template.as_str() { "webapp" => maven_webapp(&of("maven"), n), "application" => java_project(&of("gradle"), false, n), "library" => java_project(&of("gradle"), true, n), _ => java_project(&of("maven"), false, n) };
            n.push("Archetype을 내려받지 않고 같은 모양을 Lane이 직접 만들었습니다.".into());
            out.open = r.1; r.0
        }
        "egov" => { let r = egov(p, n); out.open = r.1; r.0 }
        "any" => { n.push("파일을 추가하면 형식에 맞는 편집기가 열립니다.".into()); vec![] }
        _ => return Err("프로젝트의 종류를 고르세요.".into()),
    };
    if files.iter().any(|f| f.0 == "pom.xml") && on_path("mvn").is_none() { n.push("이 PC에서 Maven(mvn)을 찾지 못했습니다. Java 분석은 되지만 Maven 명령을 쓰려면 maven.apache.org에서 받아 PATH에 넣으세요.".into()) }
    Ok((files, out, copies))
}
/// Makes the project. The folder must not be there yet; when something goes wrong nothing is left of it.
pub fn create(p: &NewProject) -> Result<Created> {
    let mut p = p.clone();
    p.name = p.name.trim().to_string();
    if p.java == 0 { p.java = 17 }
    files::good_name(&p.name)?;
    let dir = files::plain(Path::new(p.dir.trim()));
    if !dir.is_absolute() || dir.parent().is_none() { return Err("위치에는 드라이브부터 시작하는 새 폴더 경로를 입력하세요. (예: D:\\projects\\my-project)".into()) }
    let name = dir.file_name().unwrap_or_default().to_string_lossy().into_owned();
    files::good_name(&name)?;
    let taken = || format!("이미 있는 폴더나 파일입니다: {}\n덮어쓰지 않습니다. 이름이나 위치를 바꾸세요.", dir.display());
    if fs::symlink_metadata(&dir).is_ok() { return Err(taken()) }
    if p.kind == "py" && p.venv && python().is_none() { return Err("이 PC에 Python이 없어 가상 환경을 만들 수 없습니다. python.org에서 설치하거나 '설치된 Python 사용'을 고르세요.".into()) }
    let (files, mut out, copies) = plan(&p)?;
    let up = dir.parent().unwrap().to_path_buf();
    fs::create_dir_all(&up).map_err(|e| format!("폴더를 만들지 못했습니다: {}\n쓸 수 있는 위치인지 확인하세요. ({e})", up.display()))?;
    // Put together beside its place and moved there in one step, so that a half project is never seen.
    let part = up.join(format!(".lane-new-{}", std::process::id()));
    let _ = fs::remove_dir_all(&part);
    let done = (|| {
        fs::create_dir(&part)?;
        for (at, t) in &files { let to = part.join(at); fs::create_dir_all(to.parent().unwrap())?; fs::write(to, t)? }
        for (from, at) in &copies { let to = part.join(at); fs::create_dir_all(to.parent().unwrap())?; fs::copy(from, to)?; }
        // A virus scanner may hold a new file for a moment.
        for i in 0.. { match fs::rename(&part, &dir) { Err(e) if i < 20 && e.kind() == ErrorKind::PermissionDenied && !dir.exists() => std::thread::sleep(Duration::from_millis(50)), r => return r } }
        Ok(())
    })();
    if let Err(e) = done { let _ = fs::remove_dir_all(&part); return Err(if dir.exists() { taken() } else { format!("프로젝트를 만들지 못했습니다: {}\n쓸 수 있는 위치인지, 디스크에 자리가 있는지 확인하세요. ({e})", dir.display()) }) }
    if p.kind == "py" && p.venv {
        // It writes its own place into its files, so it is made last.
        let o = Command::new(python().unwrap_or_default()).args(["-m", "venv", ".venv"]).current_dir(&dir).creation_flags(NO_WINDOW).stdin(Stdio::null()).output();
        if !o.as_ref().is_ok_and(|o| o.status.success()) || !dir.join(".venv/Scripts/python.exe").is_file() { out.next = "python main.py".into(); out.notes.push("프로젝트는 만들었지만 가상 환경은 만들지 못했습니다. 터미널에서 python -m venv .venv를 실행해 이유를 확인하세요.".into()) }
    }
    out.path = text(&dir);
    if !out.open.is_empty() { out.open = text(&dir.join(&out.open)) }
    Ok(out)
}

// ---- tools of this computer
#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ToolsAsk { pub root: String, /** settings.xml of Maven, or "" */ pub settings: String, /** MB */ pub heap: u64, pub jdk: String, /** what a person registered: id and path */ pub added: Vec<(String, String)> }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Check { pub what: String, pub need: String, pub now: String, /** ok | bad | clash | info */ pub result: String }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tool {
    pub id: String, pub name: String, pub note: String,
    /** lang | frame | db | quality | team */ pub group: String,
    /** where it lies; "" when it is not on this computer */ pub path: String, pub version: String,
    /** where to get it, or "" */ pub get: String, pub checks: Vec<Check>,
    /** tools that do the same, by id */ pub rivals: Vec<String>, /** comes with Lane */ pub own: bool,
}
fn check(what: &str, need: &str, now: impl Into<String>, ok: bool) -> Check { Check { what: what.into(), need: need.into(), now: now.into(), result: if ok { "ok" } else { "bad" }.into() } }
fn mb(n: u64) -> String { format!("{}MB", n >> 20) }

/// Kind of language, its name, where a server for it comes from.
const LANGS: [(&str, &str, &str); 24] = [
    ("python", "Python", "터미널에서 pip install python-lsp-server 또는 npm install -g pyright"), ("script", "JavaScript, TypeScript", "터미널에서 npm install -g typescript typescript-language-server"), ("c", "C, C++", "llvm.org의 LLVM에 들어 있는 clangd"),
    ("go", "Go", "터미널에서 go install golang.org/x/tools/gopls@latest"), ("rust", "Rust", "터미널에서 rustup component add rust-analyzer"), ("kotlin", "Kotlin", "github.com/Kotlin/kotlin-lsp"), ("csharp", "C#", "터미널에서 dotnet tool install -g csharp-ls"),
    ("php", "PHP", "터미널에서 npm install -g intelephense"), ("ruby", "Ruby", "터미널에서 gem install ruby-lsp"), ("lua", "Lua", "github.com/LuaLS/lua-language-server"), ("shell", "Shell", "터미널에서 npm install -g bash-language-server"),
    ("html", "HTML", "터미널에서 npm install -g vscode-langservers-extracted"), ("css", "CSS", "터미널에서 npm install -g vscode-langservers-extracted"), ("json", "JSON", "터미널에서 npm install -g vscode-langservers-extracted"), ("yaml", "YAML", "터미널에서 npm install -g yaml-language-server"),
    ("dart", "Dart", "dart.dev의 Dart SDK"), ("swift", "Swift", "swift.org의 Swift 도구"), ("zig", "Zig", "github.com/zigtools/zls"), ("haskell", "Haskell", "haskell.org의 GHCup"), ("scala", "Scala", "scalameta.org/metals"),
    ("elixir", "Elixir", "github.com/elixir-lsp/elixir-ls"), ("svelte", "Svelte", "터미널에서 npm install -g svelte-language-server"), ("terraform", "Terraform", "releases.hashicorp.com의 terraform-ls"), ("perl", "Perl", "터미널에서 cpanm PLS"),
];
/// Servers for Python by their name; the first one found is used, as in lang.rs.
const PYTHONS: [&str; 3] = ["pyright-langserver", "basedpyright-langserver", "pylsp"];
fn family(jar: &str) -> &'static str {
    let n = jar.to_lowercase();
    ["ojdbc", "mysql-connector", "mariadb", "postgresql", "hsqldb", "h2-", "cubrid", "tibero", "mssql", "sqljdbc", "altibase", "jcc"].into_iter().find(|f| n.contains(f)).unwrap_or("")
}
const DATABASES: [(&str, &str); 12] = [("ojdbc", "Oracle"), ("mysql-connector", "MySQL"), ("mariadb", "MariaDB"), ("postgresql", "PostgreSQL"), ("hsqldb", "HSQLDB"), ("h2-", "H2"), ("cubrid", "CUBRID"), ("tibero", "Tibero"), ("mssql", "SQL Server"), ("sqljdbc", "SQL Server"), ("altibase", "Altibase"), ("jcc", "DB2")];

/// Everything that Lane itself can switch on and off or use here, with conditions that were really looked at.
pub fn tools(ask: &ToolsAsk) -> Vec<Tool> {
    let runtime = java::runtime();
    let part = |f: &str| runtime.as_ref().ok().map(|r| r.join(f)).filter(|p| p.exists()).map(|p| text(&p)).unwrap_or_default();
    let mine = |id: &str, name: &str, note: &str, group: &str, path: String, checks: Vec<Check>| Tool { id: id.into(), name: name.into(), note: note.into(), group: group.into(), get: if path.is_empty() { "Lane을 다시 설치하세요.".into() } else { String::new() }, path, version: String::new(), checks, rivals: vec![], own: true };
    let there = |p: &str| check("필요한 파일", "Lane 폴더에 있음", if p.is_empty() { "없음" } else { "있음" }, !p.is_empty());
    let release = head(Path::new(&part("jre/release")), 2000);
    let version = release.lines().find_map(|l| l.strip_prefix("JAVA_VERSION=")).unwrap_or_default().trim_matches('"').to_string();
    let major = version.split('.').next().and_then(|v| v.parse::<u32>().ok()).unwrap_or(0);
    let ours = |need: u32| check("Java", &format!("{need} 이상"), if major == 0 { "없음".into() } else { format!("{version} (Lane에 들어 있음)") }, major >= need);
    let builds = Path::new(&ask.root);
    let build_text = if ask.root.is_empty() { String::new() } else { ["pom.xml", "build.gradle", "build.gradle.kts"].iter().map(|f| head(&builds.join(f), 200_000)).collect() };
    let (_, free) = perf::ram();
    let given: HashMap<&str, &str> = ask.added.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
    let mut all = vec![];

    let jdks = java::jdks(&if ask.jdk.is_empty() { vec![] } else { vec![PathBuf::from(&ask.jdk)] });
    let mut t = mine("java", "Java 분석", "자동 완성, 오류 표시, 정의 이동, 디버그", "lang", part("jdtls/plugins"), vec![]);
    t.version = fs::read_dir(&t.path).into_iter().flatten().flatten().find_map(|e| Some(e.file_name().to_string_lossy().strip_prefix("org.eclipse.jdt.ls.core_")?.split('.').take(3).collect::<Vec<_>>().join("."))).unwrap_or_default();
    t.checks = vec![there(&t.path), ours(21), check("프로젝트용 JDK", "1개 이상", if jdks.is_empty() { "없음".into() } else { jdks.iter().map(|j| j.version.to_string()).collect::<Vec<_>>().join(", ") }, !jdks.is_empty()), Check { result: "info".into(), ..check("남은 메모리", &format!("{}MB 이상", ask.heap), mb(free), true) }];
    all.push(t);
    let lombok = part("lombok.jar");
    let uses = Check { what: "이 프로젝트".into(), need: "Lombok을 쓰는 프로젝트".into(), now: if ask.root.is_empty() { "연 프로젝트 없음" } else if build_text.contains("lombok") { "씀" } else { "빌드 파일에 없음" }.into(), result: "info".into() };
    all.push(mine("lombok", "Lombok", "getter와 setter 자동 생성을 Java 분석이 이해하게 함", "frame", lombok.clone(), vec![there(&lombok), uses]));
    let parts = part("lane-parts.jar");
    all.push(mine("links", "화면과 SQL 이름 검사", "JSP, 매퍼, VO의 이름이 서로 맞는지 검사", "quality", parts.clone(), vec![there(&parts), ours(17)]));
    let junit = part("lane-run.jar");
    all.push(mine("junit", "JUnit 실행기", "테스트를 실행하고 결과를 표로 보기", "quality", junit.clone(), vec![there(&junit), check("프로젝트용 JDK", "8 이상", jdks.first().map_or("없음".into(), |j| j.version.to_string()), !jdks.is_empty())]));
    all.push(mine("db", "DB 도구", "테이블 보기와 SQL 실행", "db", parts.clone(), vec![there(&parts), ours(17)]));

    let mut jars = if ask.root.is_empty() { vec![] } else { java::drivers(builds, &ask.settings) };
    for (id, p) in &ask.added { if id.starts_with("driver:") && !jars.iter().any(|j| j.eq_ignore_ascii_case(p)) { jars.push(p.clone()) } }
    let file = |p: &str| Path::new(p).file_name().unwrap_or_default().to_string_lossy().into_owned();
    let drivers: Vec<(String, String)> = jars.iter().map(|j| (format!("driver:{}", j.to_lowercase()), j.clone())).collect();
    for (id, j) in &drivers {
        let kind = family(&file(j));
        let rivals: Vec<String> = drivers.iter().filter(|(o, p)| o != id && !kind.is_empty() && family(&file(p)) == kind && !file(p).eq_ignore_ascii_case(&file(j))).map(|(o, _)| o.clone()).collect();
        let ok = fs::File::open(j).is_ok_and(|mut f| { let mut b = [0; 2]; f.read_exact(&mut b).is_ok() && &b == b"PK" });
        let mut checks = vec![check("jar 파일", "읽을 수 있음", if ok { "읽힘" } else { "읽을 수 없음" }, ok)];
        checks.push(Check { what: "같은 DB의 드라이버".into(), need: "하나만 사용".into(), now: if rivals.is_empty() { "이것 하나".into() } else { format!("다른 버전 {}개", rivals.len()) }, result: if rivals.is_empty() { "ok" } else { "clash" }.into() });
        all.push(Tool { id: id.clone(), name: file(j), note: format!("{} 드라이버", DATABASES.iter().find(|d| d.0 == kind).map_or("JDBC", |d| d.1)), group: "db".into(), path: j.clone(), version: String::new(), get: String::new(), checks, rivals, own: false });
    }

    let node = on_path("node");
    let node_says = node.as_deref().map(|n| said(n, &["--version"], 5)).unwrap_or_default();
    for (kind, name, get) in LANGS {
        let server = crate::lang::find(kind);
        let path = if server.is_empty() { None } else { on_path(server) };
        let mut checks = vec![check("분석 서버", "PATH에 있음", if path.is_some() { server } else { "없음" }, path.is_some())];
        if path.as_ref().is_some_and(|p| p.extension().is_some_and(|e| e == "cmd")) && server != "pylsp" { checks.push(check("Node.js", "설치됨", if node_says.is_empty() { "없음" } else { &node_says }, !node_says.is_empty())) }
        if kind == "python" {
            let some: Vec<_> = PYTHONS.iter().filter(|n| on_path(n).is_some()).collect();
            if some.len() > 1 { checks.push(Check { what: "Python 분석 서버".into(), need: "하나만 사용".into(), now: format!("{}개 있음, {} 사용", some.len(), some[0]), result: "info".into() }) }
        }
        all.push(Tool { id: format!("lang:{kind}"), name: format!("{name} 분석"), note: if server.is_empty() { "이 PC의 언어 분석 서버로 자동 완성과 오류 표시".into() } else { server.into() }, group: "lang".into(), path: path.map(|p| text(&p)).unwrap_or_default(), version: String::new(), get: get.into(), checks, rivals: vec![], own: false });
    }

    let tool = |id: &str, name: &str, note: &str, group: &str, path: String, version: String, get: &str, checks: Vec<Check>| Tool { id: id.into(), name: name.into(), note: note.into(), group: group.into(), path, version, get: get.into(), checks, rivals: vec![], own: false };
    let vc = svn::tools();
    for (id, name, note, get) in [("git", "Git", "저장소와 커밋, 비교, 병합", "git-scm.com의 Git for Windows"), ("svn", "SVN 명령줄 도구", "SVN 저장소의 커밋, 비교, 받기", "TortoiseSVN 설치에서 command line client tools를 고르거나 SlikSVN")] {
        let found = vc.iter().find(|t| t.id == id);
        let (path, version) = found.filter(|t| t.problem.is_empty()).map(|t| (t.path.clone(), t.version.clone())).unwrap_or_default();
        let mark = if id == "git" { "Git" } else { "SVN" };
        let v = if ask.root.is_empty() { "연 프로젝트 없음".into() } else { match vcs(builds) { "" => "형상관리 없음".to_string(), v => v.into() } };
        let checks = vec![check("실행 파일", "실행됨", if path.is_empty() { "없음".into() } else { version.clone() }, !path.is_empty()), Check { what: "이 프로젝트".into(), need: format!("{mark} 작업 폴더"), now: v, result: "info".into() }];
        all.push(tool(id, name, note, "team", path, version.trim_start_matches("git version ").into(), get, checks));
    }
    let mvn = given.get("maven").filter(|p| Path::new(p).is_file()).map(|p| p.to_string()).or_else(|| on_path("mvn").map(|p| text(&p))).unwrap_or_default();
    let jdk = check("JDK", "1개 이상", if jdks.is_empty() { "없음" } else { "있음" }, !jdks.is_empty());
    all.push(tool("maven", "Maven", "pom.xml 가져오기와 Maven 명령", "frame", mvn.clone(), String::new(), "maven.apache.org", vec![check("mvn 명령", "PATH에 있거나 등록됨", if mvn.is_empty() { "없음 (pom.xml 가져오기는 됨)" } else { "있음" }, !mvn.is_empty()), jdk.clone()]));
    let g = gradle();
    all.push(tool("gradle", "Gradle", "build.gradle 가져오기와 Gradle 명령", "frame", g.as_deref().map(text).unwrap_or_default(), g.as_deref().map(gradle_version).unwrap_or_default(), "gradle.org", vec![check("Gradle", "PATH나 .gradle 폴더에 있음", if g.is_some() { "있음" } else { "없음" }, g.is_some()), jdk]));
    for (id, p) in &ask.added {
        if !id.starts_with("tomcat:") { continue }
        let t = tomcat::look(Path::new(p));
        let v = t.as_ref().map(|t| t.version.clone()).unwrap_or_default();
        let need = if t.as_ref().is_ok_and(|t| t.major >= 10) { 11 } else { 8 };
        let best = jdks.iter().map(|j| j.version).max().unwrap_or(0);
        all.push(tool(id, &format!("Tomcat {v}"), "웹 프로젝트를 실행할 서버", "frame", if t.is_ok() { p.clone() } else { String::new() }, v.clone(), "tomcat.apache.org", vec![check("Tomcat 폴더", "bin과 lib이 있음", if t.is_ok() { "있음" } else { "없음" }, t.is_ok()), check("JDK", &format!("{need} 이상"), if best == 0 { "없음".into() } else { best.to_string() }, best >= need)]));
    }
    all
}
/// Looks at a file or folder that a person wants to register; gives the id for it, or why it cannot be used.
pub fn register(path: &Path) -> Result<(String, String)> {
    let p = files::plain(path);
    let name = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    if p.is_dir() {
        if java::jdk(&p).is_some() { return Ok(("jdk".into(), text(&p))) }
        return tomcat::look(&p).map(|t| (format!("tomcat:{}", t.home.to_lowercase()), t.home)).map_err(|_| "Tomcat이나 JDK 폴더가 아닙니다. bin과 lib이 들어 있는 폴더를 고르세요.".into());
    }
    if !p.is_file() { return Err(format!("없는 파일입니다: {}", p.display())) }
    match name.as_str() {
        "mvn.cmd" => Ok(("maven".into(), text(&p))),
        n if n.ends_with(".jar") => {
            let b = fs::read(&p).map_err(|e| format!("파일을 읽지 못했습니다. ({e})"))?;
            // The list of names at the end of the jar is not packed.
            if memchr::memmem::find(&b, b"META-INF/services/java.sql.Driver").is_none() && family(n).is_empty() { return Err("JDBC 드라이버가 아닌 jar입니다. DB 회사가 주는 드라이버 jar을 고르세요.".into()) }
            Ok((format!("driver:{}", text(&p).to_lowercase()), text(&p)))
        }
        _ => Err("등록할 수 있는 것은 JDBC 드라이버 jar, mvn.cmd와 Tomcat, JDK 폴더입니다.".into()),
    }
}
static NO_LOMBOK: AtomicBool = AtomicBool::new(false);
/// For every start of the Java analysis from now on.
pub fn lombok(on: bool) { NO_LOMBOK.store(!on, Relaxed) }
/// The Java analysis, with Lombok unless it was switched off.
pub fn server(root: &Path, heap: u32) -> Result<Command> {
    let c = java::server(root, heap)?;
    if !NO_LOMBOK.load(Relaxed) { return Ok(c) }
    let mut n = Command::new(c.get_program());
    n.args(c.get_args().filter(|a| { let a = a.to_string_lossy(); !(a.starts_with("-javaagent:") && a.ends_with("lombok.jar")) }));
    if let Some(d) = c.get_current_dir() { n.current_dir(d); }
    for (k, v) in c.get_envs() { match v { Some(v) => { n.env(k, v); } None => { n.env_remove(k); } } }
    Ok(n)
}

// ---- earlier settings
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Backup { pub path: String, /** milliseconds since 1970 */ pub time: u64, pub text: String }
fn shelf(kind: &str) -> Result<PathBuf> { if !kind.is_empty() && kind.bytes().all(|b| b.is_ascii_lowercase()) { Ok(java::data()?.join("backup").join(kind)) } else { Err("백업 종류가 올바르지 않습니다.".into()) } }
/// Keeps a text in Lane's own folder, and the last twenty of its kind.
pub fn backup(kind: &str, text_: &str) -> Result<String> {
    let dir = shelf(kind)?;
    let fail = |e: std::io::Error| format!("백업을 만들지 못했습니다: {}\n({e})", dir.display());
    fs::create_dir_all(&dir).map_err(fail)?;
    let mut at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    while dir.join(format!("{at}.json")).exists() { at += 1 }
    let to = dir.join(format!("{at}.json"));
    fs::write(&to, text_).map_err(fail)?;
    for old in backups(kind)?.iter().skip(20) { let _ = fs::remove_file(&old.path); }
    Ok(text(&to))
}
/// Newest first.
pub fn backups(kind: &str) -> Result<Vec<Backup>> {
    let mut all: Vec<Backup> = fs::read_dir(shelf(kind)?).into_iter().flatten().flatten().filter_map(|e| { let p = e.path(); Some(Backup { time: p.file_stem()?.to_str()?.parse().ok().filter(|_| p.extension().is_some_and(|x| x == "json"))?, text: fs::read_to_string(&p).ok()?, path: text(&p) }) }).collect();
    all.sort_by(|a, b| b.time.cmp(&a.time));
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn names_for_packages() {
        assert_eq!((slug("My Shop-2", false).as_str(), slug("My Shop-2", true).as_str()), ("myshop2", "my-shop-2"));
        assert_eq!((slug("게시판", false).as_str(), slug("게시판", true).as_str(), slug("2026", false).as_str(), slug("class", false).as_str(), slug("--", true).as_str()), ("app", "app", "app2026", "appclass", "app"));
    }
}
