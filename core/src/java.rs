//! Finds JDKs and starts the Java language server (Eclipse JDT LS) that comes with Lane.
use crate::{Result, files};
use serde::Serialize;
use std::{collections::BTreeSet, env, fs, hash::{DefaultHasher, Hash, Hasher}, path::{Path, PathBuf}, process::Command};

#[derive(Serialize, Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Jdk { /** 8, 11, 17 … */ pub version: u32, pub path: String }

/// The JDK in a folder, by its `release` file. A runtime without a compiler does not count.
pub fn jdk(at: &Path) -> Option<Jdk> {
    let at = files::plain(at);
    if !at.join("bin/javac.exe").is_file() { return None }
    let release = fs::read_to_string(at.join("release")).ok()?;
    let v = release.lines().find_map(|l| l.strip_prefix("JAVA_VERSION="))?.trim().trim_matches('"').to_string();
    let mut n = v.split(['.', '_', '-', '+']).filter_map(|p| p.parse::<u32>().ok());
    let version = match n.next()? { 1 => n.next()?, v => v };
    Some(Jdk { version, path: at.to_string_lossy().into_owned() })
}
/// JDKs at the usual places, newest first.
pub fn jdks(more: &[PathBuf]) -> Vec<Jdk> {
    let mut at: BTreeSet<PathBuf> = more.iter().cloned().collect();
    at.extend(["JAVA_HOME", "JDK_HOME"].iter().filter_map(env::var_os).map(PathBuf::from));
    if let Some(p) = env::var_os("PATH") { at.extend(env::split_paths(&p).filter(|p| p.join("javac.exe").is_file()).filter_map(|p| p.parent().map(Path::to_path_buf))) }
    let mut parents = vec![];
    for root in ["ProgramFiles", "ProgramFiles(x86)"].iter().filter_map(env::var_os).map(PathBuf::from) {
        parents.extend(["Java", "Eclipse Adoptium", "Eclipse Foundation", "AdoptOpenJDK", "Microsoft", "Amazon Corretto", "Zulu", "BellSoft", "RedHat", "Semeru"].map(|n| root.join(n)));
    }
    if let Some(h) = env::var_os("USERPROFILE").map(PathBuf::from) { parents.push(h.join(".jdks")) }
    if let Some(l) = env::var_os("LOCALAPPDATA").map(PathBuf::from) { parents.extend([l.join("Programs/Lane"), l.join("Programs/Lane/tools"), l.join("Programs/Eclipse Adoptium")]) }
    for p in parents { if let Ok(d) = fs::read_dir(p) { at.extend(d.flatten().map(|e| e.path())) } }
    let found: BTreeSet<Jdk> = at.iter().filter_map(|p| jdk(p)).collect();
    let mut seen = BTreeSet::new();
    found.into_iter().rev().filter(|j| seen.insert(j.path.to_lowercase())).collect()
}

/// Where the parts written in Java are: beside the program.
pub fn runtime() -> Result<PathBuf> {
    let at = match env::var_os("LANE_RUNTIME") { Some(p) => p.into(), None => env::current_exe().map_err(|e| e.to_string())?.parent().unwrap_or(Path::new(".")).join("runtime") };
    if at.join("jre/bin/java.exe").is_file() && at.join("jdtls/plugins").is_dir() { Ok(files::plain(&at)) } else { Err(format!("Java 기능에 필요한 파일이 없습니다: {}\nLane을 다시 설치하세요.", at.display())) }
}
/// Lane's own files, away from every project.
pub fn data() -> Result<PathBuf> {
    match env::var_os("LANE_DATA") { Some(p) => Ok(p.into()), None => env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(l).join("LaneData")).ok_or_else(|| "사용자 폴더를 찾지 못했습니다.".into()) }
}
/// The index of a project; kept, so that the next start is quick.
pub fn index(root: &Path) -> Result<PathBuf> {
    let root = files::plain(root).to_string_lossy().trim_end_matches('\\').to_lowercase();
    let mut h = DefaultHasher::new();
    root.hash(&mut h);
    let name: String = Path::new(&root).file_name().map(|n| n.to_string_lossy().chars().filter(|c| c.is_alphanumeric()).take(24).collect()).unwrap_or_default();
    Ok(data()?.join("java").join(format!("{name}-{:016x}", h.finish())))
}

/// Leaves out what the server kept about a project, which may be broken. Another window that uses it keeps it: Windows does not move it then.
pub fn forget(root: &Path) -> Result<()> {
    let at = index(root)?;
    let old = at.join(format!("old-{}", std::process::id()));
    for part in ["data", "config"] {
        let from = at.join(part);
        if !from.exists() { continue }
        let _ = fs::remove_dir_all(&old);
        let mut tries = 0;
        while let Err(e) = fs::rename(&from, &old) {
            tries += 1;
            // The server that just ended may still let go of its files.
            if tries > 20 { return Err(format!("Java 분석 자료를 다시 만들지 못했습니다. 같은 프로젝트를 연 다른 Lane 창이 있으면 닫고 다시 하세요.\n{}\n({e})", from.display())) }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
        let _ = fs::remove_dir_all(&old);
    }
    Ok(())
}
/// The command that starts the server for a project; it speaks over its standard input and output.
pub fn server(root: &Path, heap: u32) -> Result<Command> {
    let (rt, at) = (runtime()?, index(root)?);
    let plugins = rt.join("jdtls/plugins");
    let launcher = fs::read_dir(&plugins).map_err(|e| e.to_string())?.flatten().map(|e| e.path())
        .find(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("org.eclipse.equinox.launcher_"))).ok_or("Java 분석 서버의 시작 파일이 없습니다. Lane을 다시 설치하세요.")?;
    // The server writes into its configuration, so each project has a copy.
    let config = at.join("config");
    if !config.join("config.ini").is_file() {
        fs::create_dir_all(&config).and_then(|()| fs::copy(rt.join("jdtls/config_win/config.ini"), config.join("config.ini"))).map_err(|e| format!("Java 분석 폴더를 만들지 못했습니다: {}\n{e}", config.display()))?;
    }
    let mut c = Command::new(rt.join("jre/bin/java.exe"));
    let prop = |k: &str, v: &Path| { let mut s = std::ffi::OsString::from(format!("-D{k}=")); s.push(v); s };
    let mut agent = std::ffi::OsString::from("-javaagent:");
    agent.push(rt.join("lombok.jar"));
    c.arg(agent).args(["-Declipse.application=org.eclipse.jdt.ls.core.id1", "-Dosgi.bundles.defaultStartLevel=4", "-Declipse.product=org.eclipse.jdt.ls.core.product", "-Dosgi.checkConfiguration=true"])
        .arg(prop("osgi.sharedConfiguration.area", &rt.join("jdtls/config_win"))).arg("-Dosgi.sharedConfiguration.area.readOnly=true")
        // No .project, .classpath and .settings in the user's project.
        .arg("-Djava.import.generatesMetadataFilesAtProjectRoot=false")
        .args(["-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "-Xms48m", &format!("-Xmx{heap}m"), "-XX:MinHeapFreeRatio=10", "-XX:MaxHeapFreeRatio=20", "-XX:-ShrinkHeapInSteps", "-XX:+UseStringDeduplication", "-Dfile.encoding=UTF-8"])
        .args(["--add-modules=ALL-SYSTEM", "--add-opens", "java.base/java.util=ALL-UNNAMED", "--add-opens", "java.base/java.lang=ALL-UNNAMED", "--sun-misc-unsafe-memory-access=allow", "--enable-native-access=ALL-UNNAMED", "-jar"]).arg(launcher)
        .arg("-configuration").arg(&config).arg("-data").arg(at.join("data")).current_dir(&at).env_remove("JAVA_TOOL_OPTIONS").env_remove("_JAVA_OPTIONS");
    Ok(c)
}

/// Starts the program that holds one database connection.
pub fn database() -> Result<Command> {
    let rt = runtime()?;
    let mut c = Command::new(rt.join("jre/bin/java.exe"));
    c.args(["-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "-Xms16m", "-Xmx256m", "-XX:MinHeapFreeRatio=10", "-XX:MaxHeapFreeRatio=20", "-Dfile.encoding=UTF-8", "-Dstderr.encoding=UTF-8", "--enable-native-access=ALL-UNNAMED", "-cp"]).arg(rt.join("lane-parts.jar")).arg("lane.Db").current_dir(&rt).env(crate::wire::GRACE, "10").env_remove("JAVA_TOOL_OPTIONS").env_remove("_JAVA_OPTIONS");
    Ok(c)
}
/// The Maven repository that a settings.xml names, else the usual one.
pub fn repository(settings: &str) -> Option<PathBuf> {
    let named = fs::read_to_string(settings).ok().and_then(|s| { let s = s.split("<localRepository>").nth(1)?.split("</localRepository>").next()?.trim().to_string(); (!s.is_empty() && !s.contains('$')).then(|| s.into()) });
    named.or_else(|| env::var_os("USERPROFILE").map(|h| PathBuf::from(h).join(".m2/repository"))).filter(|p: &PathBuf| p.is_dir())
}
/// Database drivers in the project and in the Maven repository.
pub fn drivers(root: &Path, settings: &str) -> Vec<String> {
    const NAMES: [&str; 13] = ["ojdbc", "mysql-connector", "mariadb-java-client", "postgresql-", "hsqldb-", "h2-", "cubrid", "tibero", "mssql-jdbc", "sqljdbc", "altibase", "db2jcc", "jcc-"];
    fn walk(dir: &Path, depth: u32, found: &mut Vec<String>) {
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            let (p, name) = (e.path(), e.file_name().to_string_lossy().to_lowercase());
            let Ok(t) = e.file_type() else { continue };
            if t.is_dir() { if depth > 0 && !matches!(&name[..], ".git" | ".svn" | "node_modules" | "target" | "src") { walk(&p, depth - 1, found) } }
            else if name.ends_with(".jar") && !name.ends_with("-sources.jar") && !name.ends_with("-javadoc.jar") && NAMES.iter().any(|n| name.starts_with(n)) { found.push(files::plain(&p).to_string_lossy().into_owned()) }
        }
    }
    let mut found = vec![];
    walk(root, 5, &mut found);
    for lib in ["src/main/webapp/WEB-INF/lib", "WebContent/WEB-INF/lib"] { walk(&root.join(lib), 0, &mut found) }
    if let Some(r) = repository(settings) { for g in ["com/oracle", "com/mysql", "mysql", "org/mariadb", "org/postgresql", "org/hsqldb", "com/h2database", "cubrid", "com/tmax", "com/tibero", "com/microsoft/sqlserver", "Altibase", "com/ibm/db2", "egovframework"] { walk(&r.join(g), 6, &mut found) } }
    found.sort(); found.dedup();
    found
}

/// Whether a build file of Java lies in the folder or right below it.
pub fn built(root: &Path) -> bool {
    let here = |d: &Path| ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", ".classpath"].iter().any(|b| d.join(b).is_file());
    here(root) || std::fs::read_dir(root).into_iter().flatten().flatten().any(|e| here(&e.path()))
}
/// The source folders of a project without any build file, by what its files say of their packages. Empty: the build file knows better, or there is nothing to say.
/// Also one of the files in them.
pub fn sources(root: &Path) -> (Vec<String>, String) {
    if built(root) { return Default::default() }
    fn walk(dir: &Path, depth: u32, left: &mut u32, found: &mut std::collections::BTreeMap<PathBuf, PathBuf>) {
        let mut dirs = vec![];
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let (name, Ok(kind)) = (e.file_name().to_string_lossy().into_owned(), e.file_type()) else { continue };
            if kind.is_dir() { if depth < 20 && !name.starts_with('.') && !["node_modules", "target", "build", "bin", "out", "dist"].contains(&name.as_str()) { dirs.push(e.path()) } }
            else if kind.is_file() && name.ends_with(".java") && *left > 0 {
                *left -= 1;
                let Ok(bytes) = std::fs::read(e.path()) else { continue };
                let text = String::from_utf8_lossy(&bytes);
                let package = text.lines().map(str::trim).find_map(|l| l.strip_prefix("package ")?.split(';').next().map(|p| p.trim().to_string())).unwrap_or_default();
                // One file for each folder is enough unless it stands in the wrong place.
                let mut up = dir;
                if package.split('.').filter(|p| !p.is_empty()).rev().all(|part| if up.file_name().is_some_and(|n| n.to_string_lossy() == part) { up = up.parent().unwrap_or(up); true } else { false }) { found.entry(up.into()).or_insert(e.path()); break }
            }
        }
        for d in dirs { walk(&d, depth + 1, left, found) }
    }
    let (mut left, mut found) = (2000, std::collections::BTreeMap::new());
    walk(root, 0, &mut left, &mut found);
    let sample = found.values().next().map(|p| files::plain(p).to_string_lossy().into_owned()).unwrap_or_default();
    let all: Vec<String> = found.keys().filter_map(|p| p.strip_prefix(root).ok()).map(|p| p.to_string_lossy().replace('\\', "/")).collect();
    // Java itself takes care of sources that stand in the project folder itself.
    if all.iter().any(String::is_empty) { return (vec![], sample) }
    (all.iter().filter(|a| !all.iter().any(|b| *a != b && a.starts_with(&format!("{b}/")))).cloned().collect::<Vec<_>>(), sample)
}

#[cfg(test)]
mod source_tests {
    use super::*;
    #[test]
    fn source_folders_come_from_the_packages() {
        let root = std::env::temp_dir().join(format!("lane-sources-{}", std::process::id()));
        let put = |f: &str, t: &str| { let p = root.join(f); std::fs::create_dir_all(p.parent().unwrap()).unwrap(); std::fs::write(p, t).unwrap() };
        put("src/shop/Item.java", "/* a */\npackage shop;\nclass Item {}"); put("src/shop/web/Page.java", "package shop.web;\nclass Page {}"); put("test/shop/ItemTest.java", "package shop;\nclass ItemTest {}");
        let (all, one) = sources(&root); assert_eq!(all, ["src", "test"]); assert!(one.ends_with("Item.java"), "{one}");
        put("Main.java", "class Main {}"); assert!(sources(&root).0.is_empty());
        std::fs::remove_file(root.join("Main.java")).unwrap(); put("pom.xml", "<project/>"); assert_eq!(sources(&root), (vec![], String::new()));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
