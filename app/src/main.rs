// No console window behind the program in a release build.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use lane_core::{Result, agents::{self, Bot, Hub}, files, git, http, java, lang, perf, route, search, setup, svn, term::{self, Term}, tomcat, wire::{self, News, Wire}};
use serde::Serialize;
use std::{collections::HashMap, path::PathBuf, sync::{Arc, Mutex, atomic::{AtomicBool, AtomicU32, Ordering}}};
use tauri::{Manager, RunEvent, State, ipc::{Channel, InvokeResponseBody}};

/// The running search of each kind; a new one stops the one before.
#[derive(Default)]
struct Running { files: Mutex<Arc<AtomicBool>>, text: Mutex<Arc<AtomicBool>> }

fn next(slot: &Mutex<Arc<AtomicBool>>) -> Arc<AtomicBool> {
    let mut s = slot.lock().unwrap_or_else(|e| e.into_inner());
    s.store(true, Ordering::Relaxed);
    *s = Arc::default();
    s.clone()
}

/// Disk work never runs on the thread that draws the window.
async fn away<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| format!("작업이 중단됐습니다: {e}"))?
}

#[tauri::command]
async fn list(dir: PathBuf, all: bool) -> Result<Vec<files::Entry>> { away(move || files::list(&dir, all)).await }
#[tauri::command]
async fn read(path: PathBuf) -> Result<files::Text> { away(move || files::read(&path)).await }
#[tauri::command]
async fn vcs_tools() -> Result<Vec<svn::Found>> { away(move || Ok(svn::tools())).await }
#[tauri::command]
async fn vcs_run(root: PathBuf, line: String, file: String, files: Vec<String>, message: String) -> Result<svn::Ran> { away(move || svn::run(&root, &line, &file, &files, &message)).await }
#[tauri::command]
async fn vcs_stop(root: PathBuf) -> Result<bool> { away(move || Ok(svn::stop(&root))).await }
#[tauri::command]
async fn git_merged(root: PathBuf) -> Result<Vec<String>> { away(move || git::merged(&root)).await }
#[tauri::command]
async fn git_take(root: PathBuf, path: String, theirs: bool) -> Result<()> { away(move || git::take(&root, &path, theirs)).await }
#[tauri::command]
async fn svn_working(root: PathBuf) -> Result<bool> { away(move || Ok(svn::working(&root))).await }
#[tauri::command]
async fn svn_status(root: PathBuf) -> Result<svn::Status> { away(move || svn::status(&root)).await }
#[tauri::command]
async fn svn_incoming(root: PathBuf) -> Result<Vec<git::Change>> { away(move || svn::incoming(&root)).await }
#[tauri::command]
async fn svn_diff(root: PathBuf, path: String, kind: String) -> Result<git::Sides> { away(move || svn::diff(&root, &path, &kind)).await }
#[tauri::command]
async fn svn_update(root: PathBuf) -> Result<bool> { away(move || svn::update(&root)).await }
#[tauri::command]
async fn svn_switch(root: PathBuf, url: String) -> Result<bool> { away(move || svn::switch(&root, &url)).await }
#[tauri::command]
async fn svn_connect(root: PathBuf, url: String) -> Result<()> { away(move || svn::connect(&root, &url)).await }
#[tauri::command]
async fn svn_commit(root: PathBuf, paths: Vec<String>, message: String) -> Result<String> { away(move || svn::commit(&root, &paths, &message)).await }
#[tauri::command]
async fn svn_revert(root: PathBuf, paths: Vec<String>) -> Result<()> { away(move || svn::revert(&root, &paths)).await }
#[tauri::command]
async fn svn_lock(root: PathBuf, paths: Vec<String>, on: bool) -> Result<()> { away(move || svn::lock(&root, &paths, on)).await }
#[tauri::command]
async fn svn_incoming_diff(root: PathBuf, path: String, kind: String) -> Result<git::Sides> { away(move || svn::incoming_diff(&root, &path, &kind)).await }
#[tauri::command]
async fn svn_log(root: PathBuf, path: String, from: u64, max: usize) -> Result<Vec<svn::Revision>> { away(move || svn::log(&root, &path, from, max)).await }
#[tauri::command]
async fn svn_file_diff(root: PathBuf, revision: u64, path: String, old: String, kind: String) -> Result<git::Sides> { away(move || svn::revision_diff(&root, revision, &path, &old, &kind)).await }
#[tauri::command]
async fn svn_conflict(root: PathBuf, path: String) -> Result<git::Conflict> { away(move || svn::conflict(&root, &path)).await }
#[tauri::command]
async fn svn_resolve(root: PathBuf, path: String, text: Option<String>) -> Result<()> { away(move || svn::resolve(&root, &path, text.as_deref())).await }
#[tauri::command]
async fn svn_take(root: PathBuf, path: String, theirs: bool) -> Result<()> { away(move || svn::take(&root, &path, theirs)).await }
#[tauri::command]
async fn past_list(root: PathBuf) -> Result<Vec<svn::Past>> { away(move || svn::past(&root)).await }
#[tauri::command]
async fn past_diff(path: PathBuf, at: u64) -> Result<git::Sides> { away(move || svn::past_diff(&path, at)).await }
#[tauri::command]
async fn past_restore(path: PathBuf, at: u64) -> Result<()> { away(move || svn::past_restore(&path, at)).await }
#[tauri::command]
async fn save(file: files::Text) -> Result<String> { away(move || { let _ = svn::remember(std::path::Path::new(&file.path)); files::save(&file) }).await }
#[tauri::command]
async fn find_files(root: PathBuf, text: String, max: usize, run: State<'_, Running>) -> Result<Vec<search::FileHit>> { let stop = next(&run.files); away(move || search::files(&root, &text, max, &stop)).await }
#[tauri::command]
async fn find_text(root: PathBuf, query: search::Query, max: usize, run: State<'_, Running>) -> Result<search::TextHits> { let stop = next(&run.text); away(move || search::text(&root, &query, max, &stop)).await }
#[tauri::command]
async fn mappers(root: PathBuf) -> Result<Vec<route::Mapper>> { away(move || route::mappers(&root)).await }
#[tauri::command]
async fn endpoints(root: PathBuf) -> Result<Vec<route::Endpoint>> { away(move || route::endpoints(&root)).await }
#[tauri::command]
async fn steps(root: PathBuf, path: PathBuf, line: u32) -> Result<Vec<route::Step>> { away(move || route::steps(&root, &path, line)).await }
#[tauri::command]
async fn git_status(root: PathBuf) -> Result<git::Status> { away(move || git::status(&root)).await }
#[tauri::command]
async fn git_past(path: PathBuf) -> Result<lane_core::blame::Past> { away(move || lane_core::blame::past(&path)).await }
#[tauri::command]
async fn git_diff(root: PathBuf, path: String, old: String) -> Result<git::Sides> { away(move || git::diff(&root, &path, &old)).await }
#[tauri::command]
async fn git_log(root: PathBuf, path: String, skip: usize, max: usize) -> Result<Vec<git::Commit>> { away(move || git::log(&root, &path, skip, max)).await }
#[tauri::command]
async fn git_files(root: PathBuf, id: String) -> Result<Vec<git::Change>> { away(move || git::commit_files(&root, &id)).await }
#[tauri::command]
async fn git_file_diff(root: PathBuf, id: String, path: String, old: String) -> Result<git::Sides> { away(move || git::commit_diff(&root, &id, &path, &old)).await }
#[tauri::command]
async fn git_commit(root: PathBuf, paths: Vec<String>, message: String) -> Result<String> { away(move || git::commit(&root, &paths, &message)).await }
#[tauri::command]
async fn git_restore(root: PathBuf, paths: Vec<String>) -> Result<()> { away(move || git::restore(&root, &paths)).await }
#[tauri::command]
async fn http_send(ask: http::Request) -> Result<http::Response> { away(move || http::send(&ask)).await }
#[tauri::command]
async fn create(dir: PathBuf, name: String, folder: bool, text: String) -> Result<String> { away(move || files::create(&dir, &name, folder, &text)).await }
#[tauri::command]
async fn rename(from: PathBuf, to: PathBuf) -> Result<()> { away(move || files::rename(&from, &to)).await }
#[tauri::command]
async fn remove(path: PathBuf) -> Result<()> { away(move || files::remove(&path)).await }

#[tauri::command]
async fn web_modules(root: PathBuf) -> Result<Vec<tomcat::WebModule>> { away(move || Ok(tomcat::modules(&root))).await }
#[tauri::command]
async fn web_module(dir: PathBuf) -> Result<tomcat::WebModule> { away(move || tomcat::module(&dir)).await }
#[tauri::command]
async fn tomcat_look(home: PathBuf) -> Result<tomcat::Home> { away(move || tomcat::look(&home)).await }
#[tauri::command]
async fn server_config(root: PathBuf, plan: tomcat::ServerPlan, port: u16) -> Result<tomcat::Config> { away(move || tomcat::config(&root, &plan, port)).await }
#[tauri::command]
async fn server_duplicate(root: PathBuf, from: tomcat::ServerPlan, to: tomcat::ServerPlan, http: u16) -> Result<tomcat::Config> { away(move || tomcat::duplicate(&root, &from, &to, http)).await }
#[tauri::command]
async fn server_port(root: PathBuf, plan: tomcat::ServerPlan, at: usize, port: i32) -> Result<tomcat::Config> { away(move || tomcat::port(&root, &plan, at, port)).await }
#[tauri::command]
async fn server_publish(root: PathBuf, plan: tomcat::ServerPlan, running: bool, clean: bool) -> Result<tomcat::Published> { away(move || tomcat::publish(&root, &plan, running, clean)).await }
#[tauri::command]
async fn server_clean_work(root: PathBuf, plan: tomcat::ServerPlan) -> Result<()> { away(move || tomcat::clean_work(&root, &plan)).await }
#[tauri::command]
async fn server_forget(root: PathBuf, plan: tomcat::ServerPlan) -> Result<()> { away(move || tomcat::forget(&root, &plan)).await }
#[tauri::command]
async fn port_listener(port: u16) -> Result<u32> { away(move || tomcat::listener(port)).await }

/// Programs that run beside the window, by number.
#[derive(Default)]
struct Open { last: AtomicU32, wires: Mutex<HashMap<u32, Wire>>, terms: Mutex<HashMap<u32, Term>>, bots: Mutex<HashMap<u32, Bot>>, hub: Mutex<Option<Arc<Hub>>>, ear: Arc<Mutex<Option<Channel<agents::Event>>>> }
impl Open { fn next(&self) -> u32 { self.last.fetch_add(1, Ordering::Relaxed) + 1 } }
fn hold<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> { m.lock().unwrap_or_else(|e| e.into_inner()) }
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
enum Heard { Message(String), End(String) }
fn to_page(hear: Channel<Heard>) -> Box<dyn Fn(News) + Send> { Box::new(move |n| { let _ = hear.send(match n { News::Message(m) => Heard::Message(m), News::End(e) => Heard::End(e) }); }) }
#[derive(Serialize)]
struct Started { id: u32, pid: u32 }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JavaInfo { runtime: String, problem: String, index: String, jdks: Vec<java::Jdk>, sources: Vec<String>, /** whether there is any Java in the folder */ java: bool, sample: String }
#[tauri::command]
async fn java_info(root: PathBuf, more: Vec<PathBuf>) -> Result<JavaInfo> {
    away(move || {
        let (runtime, problem) = match java::runtime() { Ok(p) => (p.to_string_lossy().into_owned(), String::new()), Err(e) => (String::new(), e) };
        let (sources, sample) = java::sources(&root);
        Ok(JavaInfo { runtime, problem, index: java::index(&root)?.to_string_lossy().into_owned(), jdks: java::jdks(&more), sources, java: !sample.is_empty() || java::built(&root), sample })
    }).await
}
#[tauri::command]
async fn java_start(root: PathBuf, heap: u32, fresh: bool, hear: Channel<Heard>, open: State<'_, Open>) -> Result<Started> {
    let w = away(move || { if fresh { java::forget(&root)? } Wire::start(setup::server(&root, heap.clamp(256, 8192))?, to_page(hear)) }).await?;
    let (id, pid) = (open.next(), w.pid().unwrap_or(0));
    hold(&open.wires).insert(id, w);
    Ok(Started { id, pid })
}
#[tauri::command]
async fn db_start(hear: Channel<Heard>, open: State<'_, Open>) -> Result<Started> {
    let w = away(move || Wire::start(java::database()?, to_page(hear))).await?;
    let (id, pid) = (open.next(), w.pid().unwrap_or(0));
    hold(&open.wires).insert(id, w);
    Ok(Started { id, pid })
}
#[tauri::command]
async fn db_drivers(root: PathBuf, settings: String) -> Result<Vec<String>> { away(move || Ok(java::drivers(&root, &settings))).await }
#[tauri::command]
async fn tomcat_prepare(root: PathBuf, plan: tomcat::Plan) -> Result<tomcat::Ready> { away(move || tomcat::prepare(&root, &plan)).await }
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Project { /** the module with the web folder */ module: String, webapp: String, maven: bool, gradle: bool, scripts: Vec<String>, maven_command: String }
/// Shows a page of a server on this computer in the usual browser.
#[tauri::command]
fn browse(url: String) -> Result<()> {
    if !url.starts_with("http://localhost:") || url.chars().any(|c| c.is_whitespace() || c.is_control() || "\"'<>|^&".contains(c)) { return Err("이 PC에서 실행 중인 주소만 열 수 있습니다.".into()) }
    std::process::Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", &url]).spawn().map(|_| ()).map_err(|e| format!("브라우저를 열지 못했습니다. ({e})"))
}
/// A file as it is, for pictures.
#[tauri::command]
async fn read_bytes(path: PathBuf) -> Result<tauri::ipc::Response> { away(move || files::bytes(&path)).await.map(tauri::ipc::Response::new) }
/// Hands a document to the program Windows has for it, or asks which one (`choose`). Never starts a program itself.
#[tauri::command]
fn open_outside(path: PathBuf, choose: bool) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    let path = files::plain(&path);
    if !path.is_file() { return Err(format!("파일을 찾을 수 없습니다: {}", path.display())) }
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !choose && files::runs(&ext) { return Err("실행되는 파일은 여기서 열지 않습니다. '폴더에서 보기'로 위치를 확인하세요.".into()) }
    if choose {
        use std::os::windows::process::CommandExt;
        // It takes the rest of the line as the name, without quotes.
        return std::process::Command::new("rundll32.exe").raw_arg(format!("shell32.dll,OpenAs_RunDLL {}", path.display())).spawn().map(|_| ()).map_err(|e| format!("프로그램을 고르는 창을 열지 못했습니다. ({e})"));
    }
    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain([0]).collect::<Vec<u16>>();
    let (verb, file) = (wide("open".as_ref()), wide(path.as_os_str()));
    // SAFETY: both texts end with a zero and live through the call.
    let r = unsafe { windows_sys::Win32::UI::Shell::ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(), std::ptr::null(), 1) } as isize;
    if r > 32 { Ok(()) } else if r == 31 { Err("이 형식에 연결된 프로그램이 없습니다. Open With에서 '다른 프로그램으로 열기'를 고르세요.".into()) } else { Err(format!("프로그램으로 열지 못했습니다. (오류 {r})")) }
}
#[tauri::command]
fn show_in_folder(path: PathBuf) -> Result<()> {
    use std::os::windows::process::CommandExt;
    let path = files::plain(&path);
    if !path.exists() { return Err(format!("파일을 찾을 수 없습니다: {}", path.display())) }
    std::process::Command::new("explorer.exe").raw_arg(format!("/select,\"{}\"", path.display())).spawn().map(|_| ()).map_err(|e| format!("탐색기를 열지 못했습니다. ({e})"))
}
/// What can be started here besides classes.
#[tauri::command]
async fn project(root: PathBuf) -> Result<Project> {
    away(move || {
        let has = |n: &str| root.join(n).is_file();
        let scripts = std::fs::read_to_string(root.join("package.json")).ok().and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok()).and_then(|v| Some(v.get("scripts")?.as_object()?.keys().cloned().collect())).unwrap_or_default();
        let on_path = |n: &str| std::env::var_os("PATH").and_then(|p| std::env::split_paths(&p).map(|d| d.join(n)).find(|f| f.is_file())).map(|f| f.to_string_lossy().into_owned());
        let maven_command = if has("mvnw.cmd") { root.join("mvnw.cmd").to_string_lossy().into_owned() } else { on_path("mvn.cmd").unwrap_or_default() };
        let (module, webapp) = tomcat::webapp(&root).unwrap_or_default();
        Ok(Project { module, webapp, maven: has("pom.xml"), gradle: has("build.gradle") || has("build.gradle.kts"), scripts, maven_command })
    }).await
}
#[tauri::command]
async fn lang_find(kind: String) -> Result<&'static str> { away(move || Ok(lang::find(&kind))).await }
#[tauri::command]
async fn lang_start(kind: String, root: PathBuf, hear: Channel<Heard>, open: State<'_, Open>) -> Result<Started> {
    let w = away(move || Wire::start(lang::server(&kind, &root)?, to_page(hear))).await?;
    let (id, pid) = (open.next(), w.pid().unwrap_or(0));
    hold(&open.wires).insert(id, w);
    Ok(Started { id, pid })
}
#[tauri::command]
async fn wire_connect(port: u16, hear: Channel<Heard>, open: State<'_, Open>) -> Result<Started> {
    let w = away(move || Wire::connect(port, to_page(hear))).await?;
    let id = open.next();
    hold(&open.wires).insert(id, w);
    Ok(Started { id, pid: 0 })
}
#[tauri::command]
fn wire_send(id: u32, text: String, open: State<'_, Open>) -> Result<()> { hold(&open.wires).get(&id).ok_or("연결이 끊겼습니다.")?.send(text) }
#[tauri::command]
fn wire_stop(id: u32, open: State<'_, Open>) { let gone = hold(&open.wires).remove(&id); drop(gone) }

#[tauri::command]
fn term_shell() -> Vec<String> { term::shell() }
/// Output comes as bytes, the end as a number.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn term_start(command: Vec<String>, dir: PathBuf, env: HashMap<String, String>, cols: u16, rows: u16, hear: Channel<InvokeResponseBody>, open: State<'_, Open>) -> Result<Started> {
    let t = away(move || Term::start(&command, &dir, &env, cols, rows, Box::new(move |n| { let _ = hear.send(match n { term::News::Bytes(b) => InvokeResponseBody::Raw(b), term::News::End(c) => InvokeResponseBody::Json(c.to_string()) }); }))).await?;
    let (id, pid) = (open.next(), t.pid());
    hold(&open.terms).insert(id, t);
    Ok(Started { id, pid })
}
#[tauri::command]
fn term_write(id: u32, text: String, open: State<'_, Open>) -> Result<()> { hold(&open.terms).get(&id).map_or(Ok(()), |t| t.write(text.into_bytes())) }
#[tauri::command]
fn term_drawn(id: u32, n: usize, open: State<'_, Open>) { if let Some(t) = hold(&open.terms).get(&id) { t.drawn(n) } }
#[tauri::command]
fn term_resize(id: u32, cols: u16, rows: u16, open: State<'_, Open>) -> Result<()> { hold(&open.terms).get(&id).map_or(Ok(()), |t| t.resize(cols, rows)) }
#[tauri::command]
fn term_stop(id: u32, open: State<'_, Open>) { let gone = hold(&open.terms).remove(&id); drop(gone) }

// Branches and merging.
#[tauri::command]
async fn git_branches(root: PathBuf) -> Result<Vec<git::Branch>> { away(move || git::branches(&root)).await }
#[tauri::command]
async fn git_switch(root: PathBuf, name: String) -> Result<()> { away(move || git::switch(&root, &name)).await }
#[tauri::command]
async fn git_create_branch(root: PathBuf, name: String) -> Result<()> { away(move || git::create_branch(&root, &name)).await }
#[tauri::command]
async fn git_merge(root: PathBuf, name: String) -> Result<bool> { away(move || git::merge(&root, &name)).await }
#[tauri::command]
async fn git_pull(root: PathBuf) -> Result<bool> { away(move || git::pull(&root)).await }
#[tauri::command]
async fn git_push(root: PathBuf) -> Result<()> { away(move || git::push(&root)).await }
#[tauri::command]
async fn git_init(root: PathBuf) -> Result<()> { away(move || git::init(&root)).await }
#[tauri::command]
async fn git_conflict(root: PathBuf, path: String) -> Result<git::Conflict> { away(move || git::conflict(&root, &path)).await }
#[tauri::command]
async fn git_resolve(root: PathBuf, path: String, text: Option<String>) -> Result<()> { away(move || git::resolve(&root, &path, text.as_deref())).await }
#[tauri::command]
async fn git_merge_finish(root: PathBuf) -> Result<()> { away(move || git::merge_finish(&root)).await }
#[tauri::command]
async fn git_merge_abort(root: PathBuf) -> Result<()> { away(move || git::merge_abort(&root)).await }

// Agents: one hub hears what the sessions tell, bots are kept by number like terminals.
fn hub(open: &Open) -> Option<Arc<Hub>> { hold(&open.hub).clone() }
/// One hub for the life of the window: running sessions hold on to its port and files.
async fn made_hub(open: &Open) -> Result<Arc<Hub>> {
    if let Some(h) = hub(open) { return Ok(h) }
    let ear = open.ear.clone();
    let h = Arc::new(away(move || Hub::start(Box::new(move |e| { if let Some(c) = &*hold(&ear) { let _ = c.send(e); } }))).await?);
    Ok(hold(&open.hub).get_or_insert(h).clone())
}
#[tauri::command]
async fn agents_listen(hear: Channel<agents::Event>, open: State<'_, Open>) -> Result<()> {
    *hold(&open.ear) = Some(hear);
    made_hub(&open).await.map(|_| ())
}
#[tauri::command]
async fn agents_prepare(ask: agents::Launch, open: State<'_, Open>) -> Result<agents::Ready> {
    let h = made_hub(&open).await?;
    away(move || h.prepare(&ask)).await
}
#[tauri::command]
fn agents_forget(session: String, open: State<'_, Open>) { if let Some(h) = hub(&open) { h.forget(&session) } }
#[tauri::command]
async fn agents_changes(session: String, path: String, open: State<'_, Open>) -> Result<Option<git::Sides>> { let Some(h) = hub(&open) else { return Ok(None) }; away(move || Ok(h.changes(&session, &path))).await }
#[tauri::command]
fn agents_settle(session: String, path: String, base: String, open: State<'_, Open>) { if let Some(h) = hub(&open) { h.settle(&session, &path, &base) } }
#[tauri::command]
async fn agents_tools() -> Result<Vec<agents::Tool>> { away(|| Ok(agents::tools())).await }
#[tauri::command]
async fn agents_account(tool: String, id: String) -> Result<agents::Account> { away(move || agents::account(&tool, &id)).await }
#[tauri::command]
async fn agents_account_add() -> Result<String> { away(agents::account_add).await }
#[tauri::command]
async fn agents_load(name: String) -> Result<String> { away(move || agents::load(&name)).await }
#[tauri::command]
async fn agents_keep(name: String, text: String) -> Result<()> { away(move || agents::keep(&name, &text)).await }
#[tauri::command]
async fn agents_bot(ask: agents::Ask, hear: Channel<agents::News>, open: State<'_, Open>) -> Result<u32> {
    let b = away(move || Bot::start(&ask, Box::new(move |n| { let _ = hear.send(n); }))).await?;
    let id = open.next();
    hold(&open.bots).insert(id, b);
    Ok(id)
}
#[tauri::command]
fn agents_bot_answer(id: u32, ask: String, allow: bool, open: State<'_, Open>) -> Result<()> { hold(&open.bots).get(&id).ok_or("이미 끝난 봇입니다.")?.answer(&ask, allow) }
#[tauri::command]
fn agents_bot_stop(id: u32, open: State<'_, Open>) { let gone = hold(&open.bots).remove(&id); drop(gone) }

/// The folder given on the command line, or "".
#[tauri::command]
fn start_folder() -> String { std::env::args().nth(1).filter(|a| std::path::Path::new(a).is_dir()).unwrap_or_default() }

/// Moves the window with the mouse button that is down. After a very short press on the top line Windows may never report the end of a
/// move, and tao would then refuse every later one; so that end is reported first. Not async: it has to run on the thread of the window.
#[tauri::command]
fn window_drag(window: tauri::Window) -> Result<()> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{SendMessageW, WM_EXITSIZEMOVE};
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    // SAFETY: the window is alive during the call, and the message carries no pointers.
    unsafe { SendMessageW(hwnd.0, WM_EXITSIZEMOVE, 0, 0) };
    window.start_dragging().map_err(|e| e.to_string())
}

#[tauri::command]
async fn setup_look(paths: Vec<PathBuf>) -> Result<Vec<setup::Found>> { away(move || Ok(setup::look_all(&paths))).await }
#[tauri::command]
async fn setup_survey(dir: PathBuf) -> Result<setup::Survey> { away(move || setup::survey(&dir)).await }
#[tauri::command]
async fn setup_facts(jdks: Vec<PathBuf>) -> Result<setup::Facts> { away(move || Ok(setup::facts(&jdks))).await }
#[tauri::command]
async fn setup_create(ask: setup::NewProject) -> Result<setup::Created> { away(move || setup::create(&ask)).await }
#[tauri::command]
async fn setup_tools(ask: setup::ToolsAsk) -> Result<Vec<setup::Tool>> { away(move || Ok(setup::tools(&ask))).await }
#[tauri::command]
async fn setup_register(path: PathBuf) -> Result<(String, String)> { away(move || setup::register(&path)).await }
#[tauri::command]
async fn setup_backup(kind: String, text: String) -> Result<String> { away(move || setup::backup(&kind, &text)).await }
#[tauri::command]
async fn setup_backups(kind: String) -> Result<Vec<setup::Backup>> { away(move || setup::backups(&kind)).await }
#[tauri::command]
async fn setup_times(paths: Vec<PathBuf>) -> Result<Vec<u64>> { away(move || Ok(setup::times(&paths))).await }
#[tauri::command]
async fn setup_changed(roots: Vec<PathBuf>, since: u64) -> Result<Vec<(String, u64)>> { away(move || Ok(setup::changed(&roots, since))).await }
#[tauri::command]
async fn setup_encoding(root: PathBuf) -> Result<String> { away(move || Ok(setup::encoding(&root))).await }
#[tauri::command]
async fn setup_find_text(root: PathBuf, query: search::Query, max: usize, all: bool, run: State<'_, Running>) -> Result<search::TextHits> { let stop = next(&run.text); away(move || setup::find_text(&root, &query, max, all, &stop)).await }
#[tauri::command]
async fn setup_find_files(root: PathBuf, text: String, max: usize, all: bool, run: State<'_, Running>) -> Result<Vec<search::FileHit>> { let stop = next(&run.files); away(move || setup::find_files(&root, &text, max, all, &stop)).await }
#[tauri::command]
fn setup_lombok(on: bool) { setup::lombok(on) }
/// Ends what a program of its own holds, so that nothing just written is lost.
fn close_all(app: &tauri::AppHandle) { hold(&app.state::<Open>().wires).clear(); wire::settle() }
#[tauri::command]
fn setup_restart(app: tauri::AppHandle) { close_all(&app); app.restart() }
#[tauri::command]
async fn perf_measure() -> Result<perf::Report> { away(|| Ok(perf::measure())).await }
#[tauri::command]
fn perf_since_start() -> u32 { perf::since_start() }

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Running::default())
        .manage(Open::default())
        .invoke_handler(tauri::generate_handler![setup_look, setup_survey, setup_facts, setup_create, setup_tools, setup_register, setup_backup, setup_backups, setup_times, setup_changed, setup_encoding, setup_find_text, setup_find_files, setup_lombok, setup_restart, perf_measure, perf_since_start, list, vcs_tools, vcs_run, vcs_stop, git_merged, git_take, svn_working, svn_status, svn_incoming, svn_incoming_diff, svn_diff, svn_update, svn_switch, svn_connect, svn_commit, svn_revert, svn_lock, svn_log, svn_file_diff, svn_conflict, svn_resolve, svn_take, past_list, past_diff, past_restore, read, save, find_files, find_text, endpoints, steps, git_status, git_diff, git_log, git_files, git_file_diff, git_commit, git_restore, http_send, create, rename, remove, java_info, java_start, lang_find, lang_start, db_start, db_drivers, tomcat_prepare, web_modules, web_module, tomcat_look, server_config, server_duplicate, server_port, server_publish, server_clean_work, server_forget, port_listener, project, browse, wire_connect, wire_send, wire_stop, term_shell, term_start, term_write, term_drawn, term_resize, term_stop, start_folder, window_drag, git_branches, git_switch, git_create_branch, git_merge, git_pull, git_push, git_init, git_conflict, git_resolve, git_merge_finish, git_merge_abort, agents_listen, agents_prepare, agents_forget, agents_changes, agents_settle, agents_tools, agents_account, agents_account_add, agents_load, agents_keep, agents_bot, agents_bot_answer, agents_bot_stop, mappers, git_past, read_bytes, open_outside, show_in_folder])
        .build(tauri::generate_context!())
        .expect("Lane을 시작하지 못했습니다")
        .run(|app, e| if matches!(e, RunEvent::Exit) { close_all(app) });
}
