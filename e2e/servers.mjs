// node e2e/servers.mjs <Lane.exe> <folder for pictures>: servers, run configurations and tests in the real window, on a small workspace with two web projects made here.
// Needs LANE_RUNTIME when the program has no runtime folder beside it. ONLY=part,part runs some parts. Nothing is downloaded: Maven is told to stay offline.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { settle, sleep, start } from './drive.mjs'
const [exe, pics] = process.argv.slice(2), lab = path.resolve(process.env.LAB ?? path.join(import.meta.dirname, '../..')), top = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-sv-')), root = path.join(top, '업무 공간'), tomcat = path.join(lab, 'tools/apache-tomcat-10.1.63')
const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t) }
const repo = path.join(lab, 'home/.m2/repository'), api = fs.readdirSync(path.join(repo, 'jakarta/servlet/jakarta.servlet-api')).find(v => fs.existsSync(path.join(repo, 'jakarta/servlet/jakarta.servlet-api', v, `jakarta.servlet-api-${v}.jar`)))
const dep = (g, a, v, s) => `<dependency><groupId>${g}</groupId><artifactId>${a}</artifactId><version>${v}</version><scope>${s}</scope></dependency>`
const pom = (id, pack, more) => `<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion>${id === 'all' ? '' : '<parent><groupId>x</groupId><artifactId>all</artifactId><version>1</version></parent>'}<groupId>x</groupId><artifactId>${id}</artifactId><version>1</version><packaging>${pack}</packaging>${more}</project>`
put('pom.xml', pom('all', 'pom', '<modules><module>shop</module><module>admin</module></modules><properties><maven.compiler.source>17</maven.compiler.source><maven.compiler.target>17</maven.compiler.target><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties>'))
const servlet = (pack, says) => `package ${pack};\n\nimport jakarta.servlet.annotation.WebServlet;\nimport jakarta.servlet.http.*;\n\n@WebServlet("/hello")\npublic class ${pack === 'shop' ? 'Hello' : 'Admin'} extends HttpServlet {\n\tprotected void doGet(HttpServletRequest q, HttpServletResponse r) throws java.io.IOException {\n\t\tString who = q.getParameter("who");\n\t\tr.setContentType("text/plain;charset=UTF-8");\n\t\tr.getWriter().print("${says} " + who);\n\t}\n}\n`
for (const [m, says] of [['shop', '가게'], ['admin', '관리']]) { put(`${m}/pom.xml`, pom(m, 'war', `<dependencies>${dep('jakarta.servlet', 'jakarta.servlet-api', api, 'provided')}${dep('org.junit.jupiter', 'junit-jupiter-engine', '5.12.1', 'test')}</dependencies>`)); put(`${m}/src/main/webapp/WEB-INF/web.xml`, '<web-app xmlns="https://jakarta.ee/xml/ns/jakartaee" version="6.0"/>'); put(`${m}/src/main/webapp/a.html`, 'one'); put(`${m}/src/main/java/${m}/${m === 'shop' ? 'Hello' : 'Admin'}.java`, servlet(m, says)) }
put('shop/src/main/java/shop/Main.java', 'package shop;\n\npublic class Main {\n\tpublic static void main(String[] args) {\n\t\tSystem.out.println("인자 " + String.join("|", args));\n\t}\n}\n')
put('shop/src/test/java/shop/주문Test.java', 'package shop;\n\nimport static org.junit.jupiter.api.Assertions.*;\nimport org.junit.jupiter.api.*;\n\nclass 주문Test {\n\t@Test\n\tvoid 더한다() {\n\t\tint sum = 1 + 2;\n\t\tassertEquals(3, sum);\n\t}\n\t@Test\n\tvoid 틀린다() {\n\t\tassertEquals(3, 0);\n\t}\n\t@Test\n\tvoid 터진다() {\n\t\tthrow new IllegalStateException("고장");\n\t}\n\t@Test @Disabled("나중에")\n\tvoid 쉰다() {}\n}\n')
put('admin/src/test/java/admin/AdminTest.java', 'package admin;\n\nimport org.junit.jupiter.api.*;\n\nclass AdminTest {\n\t@Test\n\tvoid fine() {}\n}\n')
// One class with the same name in both projects, with its lines at other places.
for (const [m, gap] of [['shop', ''], ['admin', '\t// one\n\t// two\n']]) put(`${m}/src/main/java/both/Same.java`, `package both;\n\nimport jakarta.servlet.annotation.WebServlet;\nimport jakarta.servlet.http.*;\n\n@WebServlet("/same")\npublic class Same extends HttpServlet {\n${gap}\tprotected void doGet(HttpServletRequest q, HttpServletResponse r) throws java.io.IOException {\n\t\tString of = "${m}";\n\t\tint n = of.length();\n\t\tn++;\n\t\tr.getWriter().print(of + n);\n\t}\n}\n`)
put('package.json', '{"scripts":{"hi":"node -e \\"console.log(\'npm \' + 6*7)\\""}}')
// No Maven is installed where this was written; what is looked at is that the right command starts in the right folder with the right settings.
put('mvnw.cmd', '@echo off\r\necho wrapper %*\r\necho home %JAVA_HOME%\r\n')
const settings = path.join(top, 'settings.xml'); fs.writeFileSync(settings, `<settings><localRepository>${repo}</localRepository><offline>true</offline></settings>`)
if (!fs.existsSync(path.join(path.dirname(path.resolve(exe)), 'runtime'))) process.env.LANE_RUNTIME ??= path.join(lab, 'lane/runtime')
process.env.LANE_DATA = path.join(top, 'data'); process.env.JAVA_HOME = path.join(lab, 'tools/jdk-17.0.21.1+2')
const conf = () => fs.readdirSync(path.join(tomcat, 'conf')).map(f => f + fs.statSync(path.join(tomcat, 'conf', f)).mtimeMs).join(), before = conf()
let bad = 0; const ok = (n, c, more = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : more) }
const a = await start(exe, root), only = process.env.ONLY?.split(',').filter(Boolean)
const pic = n => a.shot(path.join(pics, `servers-${n}.png`))
const part = async (n, f) => { if (only?.length && n !== 'setup' && !only.includes(n)) return; const t = Date.now(); try { await f() } catch (e) { await a.press('.btab', 'Console').catch(() => 0); await sleep(700); console.log('SEEN', await a.js(() => document.visibilityState), 'CONSOLE', await a.js(() => [...document.querySelectorAll('.xterm-rows')].filter(e => e.offsetParent).map(e => [...e.children].map(r => r.textContent).join('\n')).join('\n==\n')).catch(() => '')); ok(n, false, e.message.slice(0, 500) + '\n' + await a.js(() => [...document.querySelectorAll('.toast, .tell, [role=alert], .ju-tree .xnote, .sv-name, .ju-counts')].map(e => e.textContent).join(' | ') + ' || ' + [...document.querySelectorAll('.console .xterm-rows')].map(e => e.textContent.slice(0, 500)).join(' | '))); await pic('fail-' + n); for (let i = 0; i < 3; i++) await a.key('Escape') } console.log('     ', n, Date.now() - t, 'ms') }
const long = async (f, ...x) => { for (let i = 0; ; i++) try { return await a.until(f, ...x) } catch (e) { if (i > 3) throw e } }
const fill = async (label, v) => { const css = `[aria-label="${label}"]`; await sleep(150); await a.press(css); await a.until(c => document.activeElement === document.querySelector(c), css); await a.key('Control+KeyA'); await a.type(v); await a.key('Tab'); await sleep(100); if (await a.js(c => document.querySelector(c)?.value, css) !== v) throw Error('not filled in: ' + label) }
const open = async (name, line) => { await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => document.querySelector('.shade input')); await a.type(name); await a.until(n => [...document.querySelectorAll('.shade [role=option], .shade .hit, .shade .row')].some(e => e.textContent.includes(n.replace(/\.java$/, ''))), name); await sleep(150); await a.key('Enter'); await a.until(n => document.querySelector('.tab.on')?.getAttribute('aria-label')?.startsWith(n), name); await a.key('Control+KeyL'); await a.until(() => document.activeElement?.tagName === 'INPUT'); await a.type(String(line)); await a.key('Enter'); await a.until(n => document.querySelector('.status').textContent.replace(/ /g, '').includes(n + ':'), line) }
const tab = async t => { if (!await a.js(t => [...document.querySelectorAll('.btab')].some(e => e.offsetParent && e.textContent.includes(t)), t)) await a.press('.rb', '프로젝트'); await a.press('.btab', t) }, get = async p => { try { const r = await fetch(`http://localhost:${port}${p}`); return r.ok ? await r.text() : r.status } catch { return 0 } }, soon = async (p, want) => { let got; for (let i = 0; i < 60; i++) { got = await get(p); if (got === want) return got; await sleep(300) } return got }
const state = async t => { for (let i = 0; ; i++) { // the console comes to the front by itself when something starts
  if (!await a.js(() => !!document.querySelector('.sv-name')?.offsetParent)) await tab('Servers')
  const now = await a.js(() => document.querySelector('.sv-name')?.textContent ?? ''); if (now.includes(t)) return
  if (i > 300) throw Error(`the server is ${now}, not ${t}`); await sleep(150) } }, said = t => long(t => [...document.querySelectorAll('.console .xterm-rows')].some(e => e.textContent.replace(/\u00a0/g, ' ').includes(t)), t)
/** A button in the head of the view, which only stands there while the view is in front. */
const tool = async t => { await tab('Servers'); await a.press('.sv-tools button[title^="' + t + '"]') }
/** Lines of the menu of the server, through its smaller menus. */
const menu = async (...lines) => { await tab('Servers'); await a.press('.sv-name'); for (const l of lines) await a.press('.sv-menu .mitem', l) }
const head = t => a.until(t => [...document.querySelectorAll('.dialog h2')].at(-1)?.textContent === t, t), DIR = '[aria-label="Tomcat installation directory"]', write = async v => { await a.press(DIR); await a.key('Control+KeyA'); await a.type(v) }
const DOT = '.cm-breaks .cm-gutterElement:not([style*=hidden]) .bp', RUN = 'Start the server (', FINISH = ['.dialog footer button', 'Finish']
let port = 0

await part('setup', async () => {
  await a.until(() => document.querySelectorAll('.tree .row').length > 2)
  await settle(a, { maven: settings })
  // The window that picks a folder belongs to Windows and cannot be driven here, so the folder is written.
  await tab('Servers'); await a.until(() => document.querySelector('.sv-list').textContent.includes('등록한 서버가 없습니다')); ok('says what to do without a server', true)
  await a.press('.sv-list button'); await head('Define a New Server'); await pic('new'); ok('no Finish without a Tomcat', await a.js(() => [...document.querySelectorAll('.dialog footer button')].find(b => b.textContent === 'Finish').disabled)); await a.press('.dialog footer button', 'Next'); await head('New Server Runtime Environment')
  await write(root); await a.until(() => document.querySelector('.dialog .red')?.textContent.includes('Tomcat 폴더가 아닙니다')); ok('says that a folder has no Tomcat', true); await pic('runtime-wrong')
  await write(tomcat); await a.until(() => document.querySelector('.sv-frame [role=status]')?.textContent.includes('Apache Tomcat 10.1.63')); await a.until(() => document.querySelectorAll('[aria-label="JRE"] option').length > 1); await pic('runtime'); await a.press('[aria-label="New Server Runtime Environment"] footer button', 'Next'); await a.until(() => document.querySelectorAll('[aria-label="Available"] .sv-leaf').length === 2); await a.press('[aria-label="Available"] .sv-leaf', 'shop'); await a.press('.sv-steps button', 'Add >'); await pic('addremove'); await a.press(...FINISH)
  await state('[Stopped, Republish]'); await tab('Properties'); port = await a.until(() => Number(/HTTP\/1\.1 (\d+)/.exec(document.querySelector('.ltable')?.textContent ?? '')?.[1] ?? 0)); ok('a port nobody uses', port !== 18080 && port !== 18005 && await get('/') === 0, String(port)); console.log('      port', port)
})
await part('runtimes', async () => {
  const jdk = path.join(lab, 'tools/jdk-17.0.21.1+2'), row = () => a.js(() => document.querySelector('.sv-runtimes tbody tr')?.textContent ?? ''), foot = async t => { await a.press('.sv-frame footer button', t); await a.until(() => !document.querySelector('.sv-frame')) }
  await a.menu('Window', 'Preferences'); await a.press('.su-leaf', 'Server'); await a.press('.su-row .button', 'Runtime Environments 열기'); await a.until(() => document.querySelector('.sv-runtimes tbody tr')?.textContent.includes('Apache Tomcat v10.1')); await pic('runtimes')
  await a.press('.sv-runtimes tbody tr'); await a.press('.sv-runtimes button', 'Remove'); await sleep(300); ok('one in use is not taken off', (await row()).includes('Apache Tomcat v10.1'))
  await a.press('.sv-runtimes button', 'Edit…'); await head('Edit Server Runtime Environment'); await a.until(() => document.querySelectorAll('[aria-label="JRE"] option').length > 1)
  await a.js(p => { const e = document.querySelector('[aria-label="JRE"]'); e.value = [...e.options].find(o => o.value.toLowerCase() === p.toLowerCase())?.value ?? ''; e.dispatchEvent(new Event('change', { bubbles: true })) }, jdk); ok('a JDK is chosen', !!await a.js(() => document.querySelector('[aria-label="JRE"]').value))
  await a.press('.sv-frame [aria-label="Name"]'); await a.key('Control+KeyA'); await a.type('업무 톰캣'); await pic('runtime-edit'); await foot('Finish'); await sleep(200); ok('the new name is on the list', (await row()).includes('업무 톰캣')); await pic('runtimes-named')
  await a.press('.su-buttons .button', 'Apply and Close'); await menu('Open'); await a.until(() => document.querySelector('[aria-label="Runtime Environment"]')?.selectedOptions[0]?.textContent === '업무 톰캣'); ok('and in the settings of the server', true); await pic('editor-runtime'); await a.key('Control+KeyW')
})
await part('run', async () => {
  await tool(RUN); await state('[Started, Synchronized]'); ok('starts', true)
  ok('the project answers', await soon('/shop/hello?who=a', '가게 a') === '가게 a')
  put('shop/src/main/webapp/a.html', 'two'); await sleep(300); await a.js(() => { window.dispatchEvent(new Event('focus')) }); ok('a page changed outside of Lane is on the server after coming back', await soon('/shop/a.html', 'two') === 'two')
  const move = async (from, name, way) => { await menu('Add and Remove'); await a.press(`[aria-label="${from}"] .sv-leaf`, name); await a.press('.sv-steps button', way); await a.press(...FINISH); await sleep(300) }
  await move('Available', 'admin', 'Add >'); ok('another goes in while it runs', await soon('/admin/hello?who=b', '관리 b') === '관리 b' && await get('/shop/hello?who=a') === '가게 a'); await state('[Started, Synchronized]'); await pic('started')
  await move('Configured', 'admin', '< Remove'); ok('and out again', await soon('/admin/a.html', 404) === 404 && await get('/shop/a.html') === 'two'); await state('[Started, Synchronized]')
  await move('Available', 'admin', 'Add >'); ok('and in again', await soon('/admin/hello?who=b', '관리 b') === '관리 b')
  // What was there at the start stands in server.xml, which Tomcat reads once.
  await move('Configured', 'shop', '< Remove'); await state('[Started, Restart]'); ok('one from the start asks for a new start', true); await move('Available', 'shop', 'Add >')
  await menu('Monitoring', 'Threads'); await said('JNI global refs'); ok('threads by jcmd', true); await pic('threads')
  await tool('Stop'); await state('[Stopped'); ok('stops and frees the port', await soon('/', 0) === 0)
})
await part('debug', async () => {
  await open('Hello.java', 10); await a.key('Control+Shift+KeyB'); await tool('Start the server in debug'); await state('[Debugging'); const answer = get('/shop/hello?who=철수'); await long(() => document.querySelector('.cm-now')?.textContent.includes('setContentType')); ok('a request stops in the servlet', true); await pic('debug'); await a.press(DOT); await a.key('F8'); ok('and goes on', await answer === '가게 철수')
  await tool('Stop'); await state('[Stopped')
})
await part('twins', async () => {
  // Both projects have both.Same: the file of the project whose request it is has to be shown, at every step.
  const at = () => a.js(() => { const t = document.querySelector('.tab.on')?.title ?? '', l = document.querySelector('.cm-now')?.textContent ?? ''; return l && `${/[\\/](shop|admin)[\\/]src/.exec(t)?.[1]} ${l.trim()}` }), stands = async (n, want) => { let v; for (let i = 0; i < 400; i++) { v = await at(); if (v?.startsWith(want)) break; await sleep(50) } ok(n, !!v?.startsWith(want), String(v)) }
  if (!await a.js(() => [...document.querySelectorAll('.sv-mod')].some(e => e.textContent.includes('admin')))) { await menu('Add and Remove'); await a.press('[aria-label="Available"] .sv-leaf', 'admin'); await a.press('.sv-steps button', 'Add >'); await a.press(...FINISH); await sleep(300) }
  const same = async (m, line) => {
    await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => document.querySelector('.shade input')); await a.type('Same.java')
    const end = `${m}/src/main/java/both/same.java`
    await sleep(700); await a.click(...await a.until(end => { const e = [...document.querySelectorAll('.shade [role=option]')].find(e => e.title.replaceAll('\\', '/').toLowerCase().endsWith(end)); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }, end))
    await a.until(f => document.querySelector('.tab.on')?.title.replaceAll('\\', '/').toLowerCase().endsWith(f), end); await a.key('Control+KeyL'); await a.until(() => document.activeElement?.tagName === 'INPUT'); await a.type(String(line)); await a.key('Enter'); await sleep(300); await a.key('Control+Shift+KeyB')
  }
  await same('shop', 9); await same('admin', 11)
  await tool('Start the server in debug'); await state('[Debugging')
  let answer = get('/admin/same'); await stands('the request of the second project stops in its own file', 'admin String of = "admin";'); await pic('twins'); await a.key('F6'); await stands('a step stays there', 'admin int n = of.length();'); await a.key('F8'); ok('and goes on', await answer === 'admin6')
  answer = get('/shop/same'); await stands('the request of the first in the other', 'shop String of = "shop";'); for (const l of ['int n = of.length();', 'n++;', 'r.getWriter().print(of + n);']) { await a.key('F6'); await stands('step to ' + l, 'shop ' + l) } await a.key('F8'); ok('and goes on too', await answer === 'shop5')
  await tool('Stop'); await state('[Stopped')
})
await part('profile', async () => {
  await tool('Start the server in profile'); await state('[Profiling'); for (let i = 0; i < 300; i++) await get('/shop/hello?who=' + i); await tool('Stop'); await state('[Stopped'); 
  await sleep(1500); await tab('Console')
  await long(() => { const t = [...document.querySelectorAll('.console .xterm-rows')].at(-1)?.textContent.replace(/\u00a0/g, ' ') ?? ''; return /\d%\s+[\w.$]+\(\)/.test(t) && t.includes('[끝났습니다: 0]') }); await pic('profile'); ok('says where the time went', fs.readdirSync(top, { recursive: true }).some(f => String(f).endsWith('.jfr') && fs.statSync(path.join(top, String(f))).size > 10_000))
})
await part('editor', async () => {
  await menu('Open'); await a.until(() => document.querySelector('.sv-editor h2')); await pic('editor'); ok('shows the port', Number(await a.js(() => document.querySelector('[aria-label="HTTP/1.1 포트"]').value)) === port)
  await fill('HTTP/1.1 포트', String(port + 7)); await fill('Start (in seconds)', '60'); port += 7; await a.key('Control+KeyW'); await tool(RUN); await state('Started'); ok('answers on the new port', await soon('/shop/hello?who=a', '가게 a') === '가게 a'); await tool('Stop'); await state('[Stopped')
  await menu('Open'); await a.press('.sv-tabs button', 'Modules'); await a.until(() => document.querySelectorAll('.sv-mods tbody tr').length === 2); await pic('modules'); await a.key('Control+KeyW')
})
await part('window', async () => {
  await open('Hello.java', 9); await a.menu('Run', 'Run on Server'); await a.until(() => document.querySelector('.dialog h2')?.textContent === 'Run On Server'); await pic('runon'); await a.press(...FINISH); await state('Started'); ok('Run on Server starts it', await soon('/shop/hello?who=a', '가게 a') === '가게 a'); await tool('Stop'); await state('[Stopped')
})
const counts = t => long(t => !document.querySelector('.ju-buttons')?.textContent.includes('멈추기') && document.querySelector('.ju-counts')?.textContent === t, t)
await part('junit', async () => {
  await open('주문Test.java', 9); await a.until(() => document.querySelectorAll('.ju-lens').length === 4); await a.menu('Run', 'JUnit Test'); await counts('Runs: 4/4 (1 skipped)Errors: 1Failures: 1'); ok('one of each kind', true); await sleep(200); await pic('junit')
  await a.until(() => document.querySelector('.cm-content').textContent.includes('마지막 결과: 실패') && document.querySelectorAll('.ju-badline').length === 2); ok('says so in the editor', true); ok('trace', await a.js(() => /expected: <3> but was: <0>|고장/.test(document.querySelector('.ju-trace').textContent)))
  await a.press('.ju-buttons button', '실패만'); await counts('Runs: 2/2Errors: 1Failures: 1'); ok('only what failed', true)
  await a.press('.ju-lens .link', '실행'); await counts('Runs: 1/1Errors: 0Failures: 0'); ok('one method', true)
  await open('주문Test.java', 10); await a.key('Control+Shift+KeyB'); await a.press('.ju-lens .link', '디버그'); await long(() => document.querySelector('.cm-now')?.textContent.includes('assertEquals(3, sum)')); ok('a test stops at a breakpoint', true); await pic('junit-debug'); await a.press(DOT); await a.key('F8'); await counts('Runs: 1/1Errors: 0Failures: 0'); ok('and goes on to its end', true)
  if (!await a.js(() => !!document.querySelector('.vtab')?.offsetParent)) await a.press('.rb', '프로젝트'); await a.press('.vtab', 'JUnit'); await sleep(200); if (!await a.js(() => !!document.querySelector('.ju-tree')?.offsetParent)) await a.press('.tests .button', '테스트 화면 열기'); await a.press('.ju-tree .sv-row', undefined, 1, 'right'); await a.press('.sv-menu .mitem', '모든 테스트'); await counts('Runs: 5/5 (1 skipped)Errors: 1Failures: 1'); ok('all tests of both projects', true)
})
await part('config', async () => {
  const make = async (kind, fields) => { await a.menu('Run', 'Run Configurations…'); await a.press('.sv-branch', kind); await sleep(200); await a.press('[aria-label="새 구성"]'); await sleep(500); await a.until(() => document.querySelector('[aria-label="Name"]')); for (const [k, v] of Object.entries(fields)) await fill(k, v) }, run = () => a.press('.dialog footer button', 'Run')
  await make('Java Application', { 'Program arguments': 'a "나 다"' }); await pic('config'); await run(); await said('인자 a|나 다'); ok('Java Application', true)
  await make('npm', {}); await run(); await said('npm 42'); ok('npm', true)
  await make('외부 프로그램', { Name: '밖', Location: 'cmd.exe', Arguments: '/c echo 밖의 말' }); await run(); await said('밖의 말'); ok('외부 프로그램', true)
  await make('Maven Build', { Goals: '--version' }); await run(); await said('--version'); ok('Maven Build starts mvnw.cmd (no real Maven)', true)
  await make('JUnit', { 'Test class': 'admin.AdminTest' }); await run(); await counts('Runs: 1/1Errors: 0Failures: 0'); ok('JUnit', true)
})
ok('no error or warning in the page', !a.problems.length, a.problems.join('\n'))
ok('the Tomcat folder is as it was', conf() === before); console.log('      in the workspace:', fs.readdirSync(root).join(), '| shop:', fs.readdirSync(path.join(root, 'shop')).join())
await a.end(); await sleep(800); ok('nothing listens after the end', await get('/') === 0)
try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) } catch (e) { console.log('left', top, e.code) } console.log('failed', bad); process.exit(bad ? 1 : 0)
