//! Prepares Tomcat for web projects: a base folder of its own with the projects' folders put together, so nothing has to be copied or packed.
use crate::{Result, files, java};
use serde::{Deserialize, Serialize};
use std::{collections::{BTreeMap, HashSet}, fs, path::{Path, PathBuf}, process::Command};

#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Plan { pub home: String, pub port: u16, /** "/" or "/name" */ pub context: String, pub webapp: String, pub classes: Vec<String>, pub jars: Vec<String>, /** folder of the JDK that will run it */ pub jdk: String }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Ready { pub base: String, pub class_path: Vec<String>, pub main: String, pub vm_args: Vec<String>, pub url: String, /** 0 when unknown */ pub major: u32 }

// ---- web projects
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WebModule { pub name: String, /** the project */ pub dir: String, /** its folder with WEB-INF */ pub webapp: String, /** has Java sources, so it needs compiling and a class path */ pub java: bool }

/// The project with a web folder (the one with WEB-INF) and that folder: the root itself or a module in it.
pub fn webapp(root: &Path) -> Option<(String, String)> { around(root, 1).into_iter().find_map(|d| inside(&d).map(|w| (text(&d), w))) }
/// Every web project of the opened folder, down to modules of modules.
pub fn modules(root: &Path) -> Vec<WebModule> { around(root, 3).iter().filter(|d| inside(d).is_some()).filter_map(|d| module(d).ok()).collect() }
/// One web project by its folder, or any other folder to be served as it is, such as one for uploads.
pub fn module(dir: &Path) -> Result<WebModule> {
    let dir = files::plain(dir);
    if !dir.is_dir() { return Err(format!("폴더가 없습니다: {}", dir.display())) }
    let webapp = inside(&dir).unwrap_or_else(|| text(&dir));
    Ok(WebModule { name: dir.file_name().map_or_else(|| text(&dir), |n| n.to_string_lossy().into_owned()), java: dir.join("src").is_dir() && has_java(&dir.join("src"), 12), webapp, dir: text(&dir) })
}
fn text(p: &Path) -> String { files::plain(p).to_string_lossy().into_owned() }
fn around(root: &Path, depth: u32) -> Vec<PathBuf> {
    let mut found = vec![root.to_path_buf()];
    if depth == 0 { return found }
    let mut dirs: Vec<PathBuf> = fs::read_dir(root).into_iter().flatten().flatten().filter(|e| { let n = e.file_name().to_string_lossy().to_lowercase(); e.file_type().is_ok_and(|t| t.is_dir()) && !n.starts_with('.') && !["node_modules", "target", "build", "bin", "out", "dist", "src"].contains(&n.as_str()) }).map(|e| e.path()).collect();
    dirs.sort();
    for d in dirs { found.extend(around(&d, depth - 1)) }
    found
}
fn inside(root: &Path) -> Option<String> {
    ["src/main/webapp", "WebContent", "webapp", "WebRoot", "web"].iter().map(|w| files::plain(&root.join(w))).find(|w| w.join("WEB-INF").is_dir()).map(|w| w.to_string_lossy().into_owned())
}
fn has_java(dir: &Path, depth: u32) -> bool {
    let all: Vec<_> = fs::read_dir(dir).into_iter().flatten().flatten().collect();
    all.iter().any(|e| e.file_name().to_string_lossy().ends_with(".java")) || depth > 0 && all.iter().any(|e| e.file_type().is_ok_and(|t| t.is_dir()) && has_java(&e.path(), depth - 1))
}

// ---- Tomcat itself
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Home { pub home: String, /** 0 when unknown */ pub major: u32, /** such as "10.1" */ pub line: String, /** such as "10.1.63" */ pub version: String }
/// Major version by the release notes inside.
pub fn version(home: &Path) -> Result<u32> { look(home).map(|h| h.major) }
/// Which Tomcat stands in a folder, by the release notes inside.
pub fn look(home: &Path) -> Result<Home> {
    let home = files::plain(home);
    if !home.join("bin/bootstrap.jar").is_file() || !home.join("lib/catalina.jar").is_file() { return Err(format!("Tomcat 폴더가 아닙니다: {}\nbin과 lib이 들어 있는 폴더를 고르세요.", home.display())) }
    let notes = fs::read_to_string(home.join("RELEASE-NOTES")).unwrap_or_default();
    let version: String = notes.split("Apache Tomcat Version ").nth(1).map(|v| v.chars().take_while(|c| !c.is_whitespace()).collect()).unwrap_or_default();
    let mut n = version.split('.');
    let major = n.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    Ok(Home { line: if major == 0 { String::new() } else { format!("{major}.{}", n.next().unwrap_or("0")) }, home: text(&home), major, version })
}
/// Only looks whether someone listens there; Tomcat itself reports the rest.
fn free(port: u16) -> Result<()> {
    if port == 0 { return Err("포트 번호를 정하세요.".into()) }
    // "localhost" may mean either of the two; someone who listens only at ::1 would answer instead of the server.
    let taken = |ip: std::net::IpAddr| std::net::TcpStream::connect_timeout(&(ip, port).into(), std::time::Duration::from_millis(300)).is_ok();
    if std::thread::scope(|s| { let six = s.spawn(|| taken(std::net::Ipv6Addr::LOCALHOST.into())); taken(std::net::Ipv4Addr::LOCALHOST.into()) | six.join().unwrap_or(false) }) { return Err(format!("{port}번 포트를 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄거나 다른 포트를 쓰세요.")) }
    Ok(())
}
const CONF: [&str; 6] = ["web.xml", "catalina.properties", "catalina.policy", "context.xml", "tomcat-users.xml", "logging.properties"];

// ---- one web project in a Tomcat
fn xml(s: &str) -> String { s.replace('&', "&amp;").replace('<', "&lt;").replace('"', "&quot;") }
/// "/shop" without its slash, "" for the root.
fn context(path: &str) -> Result<String> {
    let c = path.trim().trim_matches('/');
    if !c.chars().all(|c| c.is_alphanumeric() || "-_.~".contains(c)) || c.starts_with('.') { return Err("컨텍스트 경로에는 글자, 숫자, - _ . 만 쓸 수 있습니다.".into()) }
    Ok(c.into())
}
/// Folder or file name for a context.
fn named(context: &str) -> &str { if context.is_empty() { "ROOT" } else { context } }
/// Libraries that go to WEB-INF/lib, by the name there. Tomcat has some itself; a second copy breaks it.
fn libs<'a>(web: &Path, jars: &'a [String]) -> Vec<(String, &'a String)> {
    const OWN: [&str; 13] = ["servlet-api", "javax.servlet-api", "jakarta.servlet-api", "jsp-api", "javax.servlet.jsp-api", "jakarta.servlet.jsp-api", "el-api", "javax.el-api", "jakarta.el-api", "tomcat-embed", "tomcat-servlet-api", "tomcat-jsp-api", "tomcat-el-api"];
    let mut seen = HashSet::new();
    jars.iter().filter_map(|j| {
        let name = Path::new(j).file_name().unwrap_or_default().to_string_lossy().into_owned();
        let low = name.to_lowercase();
        (!OWN.iter().any(|n| low.starts_with(n)) && !web.join("WEB-INF/lib").join(&name).is_file() && seen.insert(low)).then_some((name, j))
    }).collect()
}
/// A <Context> that puts the folders of a project together. `path` only where it stands in server.xml. `web` is served, the project's own context.xml is taken from `own`.
fn element(path: Option<&str>, web: &Path, own: &Path, classes: &[String], jars: &[(String, &String)], reload: bool) -> String {
    let mut parts = String::new();
    for c in classes { if Path::new(c).is_dir() { parts += &format!("    <PreResources className=\"org.apache.catalina.webresources.DirResourceSet\" base=\"{}\" webAppMount=\"/WEB-INF/classes\"/>\n", xml(c)) } }
    for (name, j) in jars { parts += &format!("    <PostResources className=\"org.apache.catalina.webresources.FileResourceSet\" base=\"{}\" webAppMount=\"/WEB-INF/lib/{}\"/>\n", xml(j), xml(name)) }
    let extra = fs::read_to_string(own.join("META-INF/context.xml")).ok().and_then(|s| inner(&s)).unwrap_or_default();
    let at = path.map(|p| format!(" path=\"{}\"", if p.is_empty() { String::new() } else { format!("/{}", xml(p)) })).unwrap_or_default();
    format!("<Context{at} docBase=\"{}\" reloadable=\"{reload}\">\n  <Resources cachingAllowed=\"true\" cacheMaxSize=\"40960\">\n{parts}  </Resources>\n{extra}\n</Context>\n", xml(&web.to_string_lossy()))
}
/// What stands between <Context …> and </Context>, such as data sources.
fn inner(s: &str) -> Option<String> {
    let from = s.find("<Context")?;
    let open = from + s[from..].find('>')?;
    if s[..open].ends_with('/') { return None }
    let body = &s[open + 1..s.rfind("</Context>")?];
    (!body.contains("<Resources")).then(|| body.trim().to_string())
}
/// How Java starts a Tomcat with this home and base.
fn start(home: &Path, base: &Path, jdk: &str, major: u32, url: String) -> Ready {
    let opens = java::jdk(Path::new(jdk)).is_none_or(|j| j.version > 8);
    let s = |p: PathBuf| text(&p);
    Ready {
        class_path: vec![s(home.join("bin/bootstrap.jar")), s(home.join("bin/tomcat-juli.jar"))], main: "org.apache.catalina.startup.Bootstrap".into(),
        vm_args: vec![format!("-Dcatalina.home={}", text(home)), format!("-Dcatalina.base={}", text(base)), format!("-Djava.io.tmpdir={}", s(base.join("temp"))), format!("-Djava.util.logging.config.file={}", s(base.join("conf/logging.properties"))), "-Djava.util.logging.manager=org.apache.juli.ClassLoaderLogManager".into(),
            "-Dfile.encoding=UTF-8".into(), "-Dstdout.encoding=UTF-8".into(), "-Dstderr.encoding=UTF-8".into(), "-Dsun.stdout.encoding=UTF-8".into(), "-Dsun.stderr.encoding=UTF-8".into(), "-Xmx768m".into(), "-XX:+UseSerialGC".into(), "-XX:TieredStopAtLevel=1".into()].into_iter()
            .chain(["java.base/java.lang", "java.base/java.io", "java.base/java.util", "java.base/java.util.concurrent", "java.rmi/sun.rmi.transport"].iter().filter(|_| opens).map(|o| format!("--add-opens={o}=ALL-UNNAMED"))).collect(),
        major, base: text(base), url,
    }
}
fn trouble(base: &Path) -> impl Fn(std::io::Error) -> String + '_ { move |e| format!("Tomcat 폴더를 준비하지 못했습니다: {}\n{e}", base.display()) }

/// One project in a Tomcat of its own.
pub fn prepare(root: &Path, p: &Plan) -> Result<Ready> {
    let home = files::plain(Path::new(&p.home));
    let major = version(&home)?;
    free(p.port)?;
    let context = context(&p.context)?;
    let web = files::plain(Path::new(&p.webapp));
    if !web.is_dir() { return Err(format!("웹 폴더가 없습니다: {}", web.display())) }
    let base = java::index(root)?.with_file_name(format!("tomcat-{}", java::index(root)?.file_name().unwrap_or_default().to_string_lossy()));
    let fail = trouble(&base);
    for d in ["conf/Catalina/localhost", "logs", "temp", "webapps", "work"] { fs::create_dir_all(base.join(d)).map_err(&fail)? }
    for f in CONF { if home.join("conf").join(f).is_file() { fs::copy(home.join("conf").join(f), base.join("conf").join(f)).map_err(&fail)?; } }
    for e in fs::read_dir(base.join("conf/Catalina/localhost")).map_err(&fail)?.flatten() { fs::remove_file(e.path()).map_err(&fail)? }
    // Only for this computer: nothing listens to the network, and no shutdown port.
    fs::write(base.join("conf/server.xml"), format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<Server port="-1">
  <Listener className="org.apache.catalina.core.JreMemoryLeakPreventionListener"/>
  <Service name="Catalina">
    <Connector port="{}" address="127.0.0.1" protocol="HTTP/1.1" URIEncoding="UTF-8" connectionTimeout="20000"/>
    <Engine name="Catalina" defaultHost="localhost"><Host name="localhost" appBase="webapps" unpackWARs="false" autoDeploy="false"/></Engine>
  </Service>
</Server>
"#, p.port)).map_err(&fail)?;
    let one = element(None, &web, &web, &p.classes, &libs(&web, &p.jars), false);
    fs::write(base.join("conf/Catalina/localhost").join(format!("{}.xml", named(&context))), format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n{one}")).map_err(&fail)?;
    Ok(start(&home, &base, &p.jdk, major, format!("http://localhost:{}/{}", p.port, if context.is_empty() { String::new() } else { format!("{context}/") })))
}

// ---- servers with any number of projects
#[derive(Deserialize, Debug, Clone, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Location { #[default] Metadata, Install, Custom }
#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Placed { /** "/" or "/name" */ pub path: String, pub webapp: String, pub classes: Vec<String>, pub jars: Vec<String>, pub reload: bool, /** served where it stands and never copied, like an external module of Eclipse */ pub external: bool }
#[derive(Deserialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ServerPlan {
    /** names its folders; letters, digits and - */ pub id: String, pub home: String, pub host: String, pub jdk: String,
    /** where its settings are kept; "" for Lane's own place */ pub config: String, pub location: Location, /** base folder for a custom location */ pub custom: String, /** where projects are copied to, below the base */ pub deploy: String,
    /** serve the projects where they are instead of copying them */ pub direct: bool, /** contexts in files of their own instead of server.xml */ pub separate: bool, pub security: bool, /** more in the log */ pub debug: bool,
    pub modules: Vec<Placed>,
}
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Port { pub name: String, /** 0 is the port that ends the server, others are connectors in their order */ pub at: usize, /** -1 is off */ pub port: i32 }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Config { /** the folder with server.xml, web.xml and the others */ pub dir: String, /** catalina.base */ pub base: String, pub files: Vec<String>, pub ports: Vec<Port>, /** how many kinds of files web.xml knows */ pub mime: usize }
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Published { pub ready: Ready, /** files that were copied */ pub copied: usize, /** a running server does not take this in without a new start */ pub restart: bool, /** copies put aside because they hold files that are nowhere else */ pub kept: Vec<String> }

const MARK: &str = "<!-- Lane -->";
/// Lean, and without anything that listens. Everything in it may be changed by hand.
fn fresh(port: u16) -> String {
    format!(r#"<?xml version="1.0" encoding="UTF-8"?>
<Server port="-1" shutdown="SHUTDOWN">
  <Listener className="org.apache.catalina.core.JreMemoryLeakPreventionListener"/>
  <Listener className="org.apache.catalina.mbeans.GlobalResourcesLifecycleListener"/>
  <Listener className="org.apache.catalina.core.ThreadLocalLeakPreventionListener"/>
  <GlobalNamingResources>
    <Resource name="UserDatabase" auth="Container" type="org.apache.catalina.UserDatabase" factory="org.apache.catalina.users.MemoryUserDatabaseFactory" pathname="conf/tomcat-users.xml"/>
  </GlobalNamingResources>
  <Service name="Catalina">
    <Connector port="{port}" protocol="HTTP/1.1" URIEncoding="UTF-8" connectionTimeout="20000" redirectPort="8443"/>
    <Engine name="Catalina" defaultHost="localhost" backgroundProcessorDelay="2">
      <Realm className="org.apache.catalina.realm.UserDatabaseRealm" resourceName="UserDatabase"/>
      <Host name="localhost" appBase="webapps" unpackWARs="false" autoDeploy="true">
      </Host>
    </Engine>
  </Service>
</Server>
"#)
}
struct Tag<'a> { name: &'a str, from: usize, /** after its `>` */ to: usize }
/// The tags of an XML file with their places, without comments and declarations.
fn tags(s: &str) -> Vec<Tag<'_>> {
    let (mut all, mut i) = (vec![], 0);
    while let Some(at) = s[i..].find('<').map(|n| n + i) {
        let past = |end: &str| s[at..].find(end).map_or(s.len(), |n| at + n + end.len());
        if s[at..].starts_with("<!--") { i = past("-->"); continue }
        if s[at..].starts_with("<![CDATA[") { i = past("]]>"); continue }
        if s[at..].starts_with("<?") { i = past("?>"); continue }
        let mut quote = None;
        let Some(end) = s[at..].char_indices().find(|(_, c)| match quote { Some(q) => { if *c == q { quote = None } false } None => { if *c == '"' || *c == '\'' { quote = Some(*c) } *c == '>' } }).map(|(n, _)| at + n + 1) else { break };
        let name = s[at + 1..end - 1].split(|c: char| c.is_whitespace() || c == '/' && !s[at + 1..].starts_with('/')).next().unwrap_or_default();
        all.push(Tag { name, from: at, to: end });
        i = end;
    }
    all
}
/// Where the value of an attribute stands.
fn attr(s: &str, t: &Tag, name: &str) -> Option<std::ops::Range<usize>> {
    let mut i = t.from + 1 + t.name.len();
    loop {
        let eq = i + s[i..t.to].find('=')?;
        let q = eq + s[eq..t.to].find(['"', '\''])?;
        let end = q + 1 + s[q + 1..t.to].find(s[q..].chars().next()?)?;
        if s[i..eq].trim() == name { return Some(q + 1..end) }
        i = end + 1;
    }
}
fn set(s: &mut String, at: usize, tag: &str, name: &str, value: &str) {
    let all = tags(s);
    let Some(t) = all.iter().filter(|t| t.name == tag).nth(at) else { return };
    match attr(s, t, name) { Some(r) => s.replace_range(r, &xml(value)), None => { let i = t.from + 1 + tag.len(); s.insert_str(i, &format!(" {name}=\"{}\"", xml(value))) } }
}
fn value<'a>(s: &'a str, t: &Tag, name: &str) -> Option<&'a str> { attr(s, t, name).map(|r| &s[r]) }
fn ports(s: &str) -> Vec<Port> {
    let all = tags(s);
    let num = |t: &Tag, or: i32| value(s, t, "port").and_then(|p| p.trim().parse().ok()).unwrap_or(or);
    all.iter().filter(|t| t.name == "Server").take(1).map(|t| Port { name: "Tomcat admin port".into(), at: 0, port: num(t, 8005) })
        .chain(all.iter().filter(|t| t.name == "Connector").enumerate().map(|(i, t)| Port { name: format!("{}{}", value(s, t, "protocol").unwrap_or("HTTP/1.1"), if value(s, t, "SSLEnabled").is_some_and(|v| v.eq_ignore_ascii_case("true")) { " (SSL)" } else { "" }), at: i + 1, port: num(t, -1) })).collect()
}
/// The port of the first connector that speaks plain HTTP.
fn http(all: &[Port]) -> Option<u16> { all.iter().find(|p| p.at > 0 && !p.name.contains("AJP") && !p.name.contains("Ajp") && !p.name.ends_with("(SSL)")).and_then(|p| u16::try_from(p.port).ok()).filter(|p| *p > 0) }

fn own(root: &Path, p: &ServerPlan) -> Result<PathBuf> {
    if p.id.is_empty() || !p.id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') { return Err("서버 번호가 올바르지 않습니다.".into()) }
    let index = java::index(root)?;
    // Plain letters only: the Flight Recorder of the JDK leaves an empty file when its folder has Korean in its name.
    let name: String = index.file_name().unwrap_or_default().to_string_lossy().chars().filter(char::is_ascii).collect();
    Ok(files::plain(&java::data()?.join("servers").join(format!("{}-{}", name.trim_start_matches('-'), p.id))))
}
fn places(root: &Path, p: &ServerPlan) -> Result<(PathBuf, PathBuf)> {
    let own = own(root, p)?;
    let whole = |s: &str, what: &str| { let p = files::plain(Path::new(s.trim())); if p.is_absolute() { Ok(p) } else { Err(format!("{what}는 드라이브부터 적은 폴더여야 합니다: {s}")) } };
    let config = if p.config.trim().is_empty() { own.join("config") } else { whole(&p.config, "Configuration path")? };
    let base = match p.location {
        Location::Metadata => own.join("base"), Location::Install => files::plain(Path::new(&p.home)),
        Location::Custom if p.custom.trim().is_empty() => return Err("Server path에 폴더를 적거나 다른 위치를 고르세요.".into()), Location::Custom => whole(&p.custom, "Server path")?,
    };
    Ok((config, base))
}
/// The folder below the base that holds copied projects.
fn deploy(base: &Path, p: &ServerPlan) -> Result<PathBuf> {
    let d = p.deploy.trim().trim_matches(['/', '\\']);
    let d = if d.is_empty() { "wtpwebapps" } else { d };
    if d.split(['/', '\\']).any(|s| s.is_empty() || s == "." || s == ".." || s.contains(':')) || ["conf", "bin", "lib", "logs", "temp", "work"].contains(&d.split(['/', '\\']).next().unwrap_or_default().to_lowercase().as_str()) { return Err(format!("Deploy path는 서버 폴더 안의 폴더 이름이어야 합니다: {d}")) }
    Ok(base.join(d))
}
/// The settings of a server; made from those of its Tomcat when there are none yet.
pub fn config(root: &Path, p: &ServerPlan, port: u16) -> Result<Config> {
    let (dir, base) = places(root, p)?;
    let fail = |e: std::io::Error| format!("서버 설정 폴더를 준비하지 못했습니다: {}\n{e}", dir.display());
    fs::create_dir_all(&dir).map_err(fail)?;
    let from = files::plain(Path::new(&p.home)).join("conf");
    for f in CONF { if !dir.join(f).exists() && from.join(f).is_file() { fs::copy(from.join(f), dir.join(f)).map_err(fail)?; } }
    let server = dir.join("server.xml");
    if !server.is_file() { fs::write(&server, fresh(if port == 0 { 8080 } else { port })).map_err(fail)? }
    let s = files::read(&server)?.text;
    let mime = fs::read_to_string(dir.join("web.xml")).map_or(0, |w| tags(&w).iter().filter(|t| t.name == "mime-mapping").count());
    let mut found: Vec<String> = fs::read_dir(&dir).map_err(fail)?.flatten().filter(|e| e.path().is_file()).map(|e| text(&e.path())).collect();
    found.sort();
    Ok(Config { base: text(&base), files: found, ports: ports(&s), mime, dir: text(&dir) })
}
/// Gives a new server the settings of another one, with an HTTP port of its own.
pub fn duplicate(root: &Path, from: &ServerPlan, to: &ServerPlan, http: u16) -> Result<Config> {
    let (old, new) = (places(root, from)?.0, places(root, to)?.0);
    let fail = |e: std::io::Error| format!("서버 설정을 복사하지 못했습니다: {}\n{e}", new.display());
    if new.exists() { return Err(format!("이미 있는 서버 설정입니다: {}", new.display())) }
    fs::create_dir_all(&new).map_err(fail)?;
    for e in fs::read_dir(&old).into_iter().flatten().flatten().filter(|e| e.path().is_file()) { fs::copy(e.path(), new.join(e.file_name())).map_err(fail)?; }
    let c = config(root, to, http)?;
    match c.ports.iter().find(|p| p.at > 0 && p.name == "HTTP/1.1") { Some(p) if p.port != i32::from(http) => port(root, to, p.at, http.into()), _ => Ok(c) }
}
/// Changes one port in server.xml and nothing else in it.
pub fn port(root: &Path, p: &ServerPlan, at: usize, port: i32) -> Result<Config> {
    if !(port == -1 || (1..=65535).contains(&port)) || at > 0 && port < 1 { return Err("포트는 1에서 65535 사이의 숫자입니다. admin port만 -1로 끌 수 있습니다.".into()) }
    let mut f = files::read(&places(root, p)?.0.join("server.xml"))?;
    if ports(&f.text).iter().any(|q| q.at != at && q.port == port && port > 0) { return Err(format!("{port}번은 이 서버가 이미 다른 데 쓰고 있습니다.")) }
    if at == 0 { set(&mut f.text, 0, "Server", "port", &port.to_string()) } else { set(&mut f.text, at - 1, "Connector", "port", &port.to_string()) }
    files::save(&f)?;
    config(root, p, 0)
}

/// Writes only what differs. In a folder that is not Lane's own, what was there before is kept beside it once.
fn put(to: &Path, bytes: &[u8], keep: bool) -> std::io::Result<()> {
    if fs::read(to).is_ok_and(|old| old == bytes) { return Ok(()) }
    let copy = PathBuf::from(format!("{}.lane-backup", to.display()));
    if keep && to.is_file() && !copy.exists() { fs::copy(to, &copy)?; }
    fs::write(to, bytes)
}
/// What goes from the settings into a server under this name.
fn kept(file: &Path, p: &ServerPlan) -> std::io::Result<Vec<u8>> {
    let mut b = fs::read(file)?;
    if p.debug && file.file_name().is_some_and(|n| n == "logging.properties") { b.extend_from_slice(b"\n# Enable Tomcat debug logging\norg.apache.catalina.core.level = FINE\norg.apache.catalina.startup.level = FINE\norg.apache.catalina.session.level = FINE\njava.util.logging.ConsoleHandler.level = FINE\n") }
    Ok(b)
}
fn walk(dir: &Path, at: &Path, all: &mut BTreeMap<PathBuf, PathBuf>) { for e in fs::read_dir(dir).into_iter().flatten().flatten() { let Ok(t) = e.file_type() else { continue }; let at = at.join(e.file_name()); if t.is_dir() { walk(&e.path(), &at, all) } else if t.is_file() { all.insert(at, e.path()); } } }
/// Whether a copy holds a file that its source does not have like that.
fn more_than(copy: &Path, source: &Path) -> bool {
    let mut all = BTreeMap::new(); walk(copy, Path::new(""), &mut all);
    all.iter().any(|(at, f)| !matches!((fs::metadata(f), fs::metadata(source.join(at))), (Ok(a), Ok(b)) if a.len() == b.len() && a.modified().ok() == b.modified().ok()))
}
/// Makes `to` the same as the files of `from` (later ones win) and says how many were copied.
fn copy(from: &[(PathBuf, PathBuf)], to: &Path) -> std::io::Result<usize> {
    fn sweep(dir: &Path, at: &Path, all: &BTreeMap<PathBuf, PathBuf>) -> std::io::Result<bool> {
        let mut empty = true;
        for e in fs::read_dir(dir)?.flatten() {
            let to = at.join(e.file_name());
            if e.file_type()?.is_dir() { if sweep(&e.path(), &to, all)? { fs::remove_dir(e.path())? } else { empty = false } } else if all.contains_key(&to) { empty = false } else { fs::remove_file(e.path())? }
        }
        Ok(empty)
    }
    let mut all = BTreeMap::new();
    for (dir, at) in from { walk(dir, at, &mut all) }
    fs::create_dir_all(to)?;
    sweep(to, Path::new(""), &all)?;
    let mut n = 0;
    for (at, from) in &all {
        let (to, new) = (to.join(at), fs::metadata(from)?);
        if fs::metadata(&to).is_ok_and(|old| old.len() == new.len() && old.modified().ok() == new.modified().ok()) { continue }
        if let Some(d) = to.parent() { fs::create_dir_all(d)? }
        fs::copy(from, &to)?;
        n += 1;
    }
    Ok(n)
}

/// For which Java the first class file found in a folder was made.
fn class_version(dir: &Path) -> Option<u32> {
    let mut next = vec![dir.to_path_buf()];
    while let Some(d) = next.pop() {
        for e in fs::read_dir(d).into_iter().flatten().flatten() {
            let p = e.path();
            if e.file_type().is_ok_and(|t| t.is_dir()) { next.push(p); continue }
            if p.extension().is_none_or(|x| x != "class") { continue }
            let mut head = [0; 8];
            if fs::File::open(&p).and_then(|mut f| std::io::Read::read_exact(&mut f, &mut head)).is_ok() && head[..4] == [0xCA, 0xFE, 0xBA, 0xBE] { return u32::from(u16::from_be_bytes([head[6], head[7]])).checked_sub(44) }
        }
    }
    None
}
/// Puts the settings and the projects of a server where its Tomcat reads them. While it runs, only what a running Tomcat takes in is written.
pub fn publish(root: &Path, p: &ServerPlan, running: bool, clean: bool) -> Result<Published> {
    let home = files::plain(Path::new(&p.home));
    let major = version(&home)?;
    let set_up = config(root, p, 0)?;
    let (dir, base) = places(root, p)?;
    let (into, foreign) = (deploy(&base, p)?, p.location != Location::Metadata);
    let port = http(&set_up.ports).ok_or("server.xml에 HTTP 포트가 없습니다. 서버 설정의 Ports를 확인하세요.")?;
    if !running { for q in set_up.ports.iter().filter(|q| q.port > 0) { free(q.port as u16)? } }
    if p.security && major >= 11 { return Err("Tomcat 11부터 보안 관리자가 없습니다. 서버 설정에서 Enable security를 끄세요.".into()) }
    if p.security && java::jdk(Path::new(&p.jdk)).is_some_and(|j| j.version >= 24) { return Err("JDK 24부터 보안 관리자가 없습니다. Enable security를 끄거나 JDK 17로 실행하세요.".into()) }
    let host = match p.host.trim() { "" | "localhost" => "localhost", h => h };
    let mut seen = HashSet::new();
    let mut mine = vec![];
    for m in &p.modules {
        let (c, web) = (context(&m.path)?, files::plain(Path::new(&m.webapp)));
        if !web.is_dir() { return Err(format!("웹 폴더가 없습니다: {}", web.display())) }
        if !seen.insert(c.to_lowercase()) { return Err(format!("두 모듈의 경로가 같습니다: /{c}\n서버 설정의 Modules에서 하나를 바꾸세요.")) }
        mine.push((c, web, m));
    }
    if let Some(j) = java::jdk(Path::new(&p.jdk)) {
        for (c, _, m) in &mine {
            // Class files begin with their version; 52 is Java 8. The compiler writes the same into all of a folder.
            let Some(v) = m.classes.iter().filter_map(|d| class_version(Path::new(d))).max() else { continue };
            if v > j.version { return Err(format!("/{c} 프로젝트는 Java {v}용으로 컴파일되어 JDK {}에서 실행할 수 없습니다.\nPreferences > Server > Runtime Environments에서 이 Tomcat의 JRE를 Java {v} 이상으로 바꾸세요.", j.version)) }
        }
    }
    let fail = trouble(&base);
    for d in ["conf/Catalina/localhost", "logs", "temp", "webapps", "work"] { fs::create_dir_all(base.join(d)).map_err(&fail)? }
    fs::create_dir_all(&into).map_err(&fail)?;

    // Folders of copied projects carry a mark beside them; nothing without one is ever cleared.
    let note = |c: &str| into.join(format!(".{}.lane", named(c)));
    // What Lane clears must not be what it serves from, so this comes before anything is taken away.
    let (own, real) = (own(root, p)?, |d: &Path| fs::canonicalize(d).unwrap_or_else(|_| d.into()));
    let (mine_only, copies) = (real(&own), real(&into));
    for (_, web, _) in &mine {
        let at = real(web);
        if at.starts_with(&mine_only) || at.strip_prefix(&copies).ok().and_then(|r| r.components().next()).is_some_and(|n| into.join(format!(".{}.lane", n.as_os_str().to_string_lossy())).is_file()) {
            return Err(format!("Lane이 관리하는 폴더는 Document base로 쓸 수 없습니다. 게시할 때 지워질 수 있습니다: {}\n필요한 파일을 다른 폴더로 옮긴 뒤 그 폴더를 고르세요.", web.display()))
        }
    }
    let mut kept_copies = vec![];
    for e in fs::read_dir(&into).map_err(&fail)?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(c) = name.strip_prefix('.').and_then(|n| n.strip_suffix(".lane")) else { continue };
        // People may have uploaded into the copy an older Lane made of an external module.
        if let Some((_, web, _)) = mine.iter().find(|(m, _, p)| named(m) == c && p.external) && more_than(&into.join(c), web) {
            let aside = if base.starts_with(&own) { own.with_file_name(format!("{}-kept", own.file_name().unwrap_or_default().to_string_lossy())) } else { base.join("lane-kept") };
            let to = (1..).map(|n| aside.join(if n == 1 { c.to_string() } else { format!("{c}-{n}") })).find(|t| !t.exists()).unwrap();
            fs::create_dir_all(&aside).and_then(|()| fs::rename(into.join(c), &to)).map_err(&fail)?;
            kept_copies.push(text(&to));
        }
        if clean || p.direct || !mine.iter().any(|(m, _, p)| named(m) == c && !p.external) { if into.join(c).is_dir() { fs::remove_dir_all(into.join(c)).map_err(&fail)? } fs::remove_file(e.path()).map_err(&fail)? }
    }
    let (mut copied, mut whole, mut files_of) = (0, String::new(), vec![]);
    for (c, web, m) in &mine {
        let jars = libs(web, &m.jars);
        let direct = p.direct || m.external;
        let one = |path: Option<&str>| if direct { element(path, web, web, &m.classes, &jars, m.reload) } else { element(path, &into.join(named(c)), web, &[], &jars, m.reload) };
        if !direct {
            let to = into.join(named(c));
            if !note(c).exists() { if to.exists() { return Err(format!("Lane이 만들지 않은 폴더가 있어 게시하지 않았습니다: {}\n옮기거나 Deploy path를 바꾸세요.", to.display())) } fs::write(note(c), "").map_err(&fail)? }
            // The first class folder wins, as on a class path.
            let from: Vec<(PathBuf, PathBuf)> = std::iter::once((web.clone(), PathBuf::new())).chain(m.classes.iter().rev().map(|d| (PathBuf::from(d), PathBuf::from("WEB-INF/classes")))).collect();
            copied += copy(&from, &to).map_err(&fail)?;
        }
        whole += &one(Some(c));
        files_of.push((format!("{}.xml", named(c)), format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n{MARK}\n{}", one(None))));
    }

    // server.xml: the kept one, bound to this computer, with the projects in it unless they get files of their own.
    let mut s = files::read(&dir.join("server.xml"))?.text;
    if !s.contains("<Host") { return Err("server.xml에 Host가 없습니다. 서버 설정에서 server.xml을 확인하세요.".into()) }
    let n = tags(&s).iter().filter(|t| t.name == "Connector").count();
    for i in 0..n { let all = tags(&s); let t = all.iter().filter(|t| t.name == "Connector").nth(i).unwrap(); if attr(&s, t, "address").is_none() { set(&mut s, i, "Connector", "address", if host == "localhost" { "127.0.0.1" } else { host }) } }
    if p.separate { whole.clear() }
    let place = { let all = tags(&s); all.iter().find(|t| t.name == "/Host").map(|t| (t.from, false)).or_else(|| all.iter().find(|t| t.name == "Host").map(|t| (t.to, true))) };
    match place { Some((at, false)) => s.insert_str(at, &whole), Some((at, true)) => { let cut = s[..at].trim_end_matches('>').trim_end_matches('/').len(); s.replace_range(cut..at, &format!(">\n{whole}</Host>")) } None => {} }
    if s.starts_with("<?xml") && let Some(end) = s.find("?>") { s.replace_range(..end + 2, r#"<?xml version="1.0" encoding="UTF-8"?>"#) }

    let conf = base.join("conf");
    let was = fs::read_to_string(conf.join("server.xml")).unwrap_or_default();
    let local = conf.join("Catalina/localhost");
    let old: Vec<String> = fs::read_dir(&local).map_err(&fail)?.flatten().filter(|e| fs::read_to_string(e.path()).is_ok_and(|t| t.contains(MARK))).map(|e| e.file_name().to_string_lossy().into_owned()).collect();
    let mut restart = false;
    let mut wanted: Vec<(String, String)> = if p.separate { files_of.clone() } else { vec![] };
    if running {
        if p.separate { restart = was != s } else if was != s {
            // Tomcat reads server.xml only when it starts. A project that is new can still be taken in by a file of its own; every other change has to wait.
            let inside = |c: &str| was.contains(&format!("<Context path=\"{}\"", if c.is_empty() { String::new() } else { format!("/{}", xml(c)) }));
            wanted = mine.iter().zip(&files_of).filter(|((c, ..), _)| !inside(c)).map(|(_, f)| f.clone()).collect();
            let mut now = s.clone();
            for (c, ..) in &mine { if !inside(c) { now = without(&now, c) } }
            restart = now != was;
        }
        restart |= CONF.iter().filter(|f| !(p.security && **f == "catalina.policy")).any(|f| dir.join(f).is_file() && kept(&dir.join(f), p).ok() != fs::read(conf.join(f)).ok());
    } else {
        for f in CONF { if dir.join(f).is_file() && files::plain(&dir) != files::plain(&conf) { put(&conf.join(f), &kept(&dir.join(f), p).map_err(&fail)?, foreign).map_err(&fail)? } }
        if p.security { allow(&conf.join("catalina.policy"), &mine.iter().map(|(_, w, m)| (w.clone(), *m)).collect::<Vec<_>>()).map_err(&fail)? }
        put(&conf.join("server.xml"), s.as_bytes(), foreign).map_err(&fail)?;
    }
    for name in old { if clean && !running || !wanted.iter().any(|(n, _)| *n == name) { fs::remove_file(local.join(name)).map_err(&fail)? } }
    for (name, body) in wanted {
        let to = local.join(&name);
        if to.is_file() && !fs::read_to_string(&to).is_ok_and(|t| t.contains(MARK)) { return Err(format!("Lane이 만들지 않은 설정이 있어 게시하지 않았습니다: {}\n옮기거나 모듈의 경로를 바꾸세요.", to.display())) }
        put(&to, body.as_bytes(), false).map_err(&fail)?;
    }
    let first = mine.first().map(|(c, ..)| if c.is_empty() { String::new() } else { format!("{c}/") }).unwrap_or_default();
    let mut ready = start(&home, &base, &p.jdk, major, format!("http://{host}:{port}/{first}"));
    if p.security { ready.vm_args.extend(["-Djava.security.manager".into(), format!("-Djava.security.policy=={}", text(&conf.join("catalina.policy")))]) }
    Ok(Published { ready, copied, restart, kept: kept_copies })
}
/// server.xml without the context of one project, as `publish` had written it.
fn without(s: &str, c: &str) -> String {
    let from = format!("<Context path=\"{}\" docBase=", if c.is_empty() { String::new() } else { format!("/{}", xml(c)) });
    match s.find(&from).and_then(|a| Some((a, a + s[a..].find("\n</Context>\n")? + "\n</Context>\n".len()))) { Some((a, b)) => format!("{}{}", &s[..a], &s[b..]), None => s.into() }
}
/// Under the security manager a project may read its own folders wherever they are.
fn allow(policy: &Path, all: &[(PathBuf, &Placed)]) -> std::io::Result<()> {
    let mut s = fs::read_to_string(policy).unwrap_or_default();
    // The policy of Tomcat 10.1 forgets what its own logging needs, and then nothing starts.
    s += "\ngrant codeBase \"file:${catalina.home}/bin/tomcat-juli.jar\" {\n  permission java.lang.RuntimePermission \"createClassLoader\";\n};\ngrant {\n";
    for (web, m) in all { for d in std::iter::once(text(web)).chain(m.classes.iter().cloned()).chain(m.jars.iter().cloned()) {
        let d = d.replace('\\', "\\\\");
        s += &format!("  permission java.io.FilePermission \"{d}\", \"read\";\n  permission java.io.FilePermission \"{d}\\\\-\", \"read\";\n");
    } }
    fs::write(policy, s + "};\n")
}
/// Empties the folder with compiled pages.
pub fn clean_work(root: &Path, p: &ServerPlan) -> Result<()> {
    let work = places(root, p)?.1.join("work");
    for e in fs::read_dir(&work).into_iter().flatten().flatten() { (if e.file_type().is_ok_and(|t| t.is_dir()) { fs::remove_dir_all(e.path()) } else { fs::remove_file(e.path()) }).map_err(|e| format!("작업 폴더를 비우지 못했습니다: {}\n서버를 끈 뒤 다시 하세요.\n{e}", work.display()))? }
    Ok(())
}
/// Takes away what Lane made for a server in its own folder. Folders the person chose stay.
pub fn forget(root: &Path, p: &ServerPlan) -> Result<()> {
    let own = own(root, p)?;
    if own.is_dir() { fs::remove_dir_all(&own).map_err(|e| format!("서버 폴더를 지우지 못했습니다: {}\n{e}", own.display()))? }
    Ok(())
}
/// Who listens at a port of this computer; 0 when nobody does.
pub fn listener(port: u16) -> Result<u32> {
    use std::os::windows::process::CommandExt;
    let out = Command::new("netstat.exe").args(["-ano", "-p", "TCP"]).creation_flags(crate::wire::NO_WINDOW).output().map_err(|e| format!("netstat을 실행하지 못했습니다. ({e})"))?;
    // The words depend on the language of Windows, the places of the numbers do not.
    Ok(String::from_utf8_lossy(&out.stdout).lines().map(|l| l.split_whitespace().collect::<Vec<_>>()).find(|w| w.len() >= 4 && w[1].ends_with(&format!(":{port}")) && w[2].ends_with(":0")).and_then(|w| w.last()?.parse().ok()).unwrap_or(0))
}
