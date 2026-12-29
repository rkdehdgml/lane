// node e2e/all.mjs <Lane.exe> <sample project> <folder for pictures>: every feature in the real window, on a copy of the project.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { settle, sleep, start } from './drive.mjs'
const [exe, sample, pics] = process.argv.slice(2)
const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-ws-')), 'board')
fs.cpSync(sample, root, { recursive: true, filter: f => !/[\\/](target|\.git)$/.test(f) })
const KR = Buffer.from([0xB0, 0xA1, 0xB3, 0xAA, 0x0D, 0x0A, 0x61, 0x62, 0x0D, 0x0A]) // "가나\r\nab\r\n" in CP949
fs.writeFileSync(path.join(root, 'kr.txt'), KR)
fs.mkdirSync(path.join(root, 'many')); for (let i = 0; i < 3000; i++) fs.writeFileSync(path.join(root, 'many', `f${String(i).padStart(4, '0')}.txt`), '')
let bad = 0; let told = 0; const ok = (name, c, more = '') => { for (; told < a.problems.length; told++) console.log('      page says before', name + ':', a.problems[told].slice(0, 200)); if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', name, c ? '' : more) }
globalThis.src ??= (() => { const find = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name), r = e.isDirectory() ? find(f) : e.name === 'EgovBBSManageController.java' ? f : ''; if (r) return r } return '' }; return fs.readFileSync(find(path.join(root, 'src')), 'utf8').split(/\r?\n/) })()
let ran = 0; const only = process.env.ONLY, part = async (name, f) => { if (only && !only.split(',').some(o => name.includes(o))) return; ran++; const n = a.problems.length; try { await f() } catch (e) { ok(name, false, e.message); await a.shot(path.join(pics, 'fail.png')).catch(() => {}); for (let i = 0; i < 3; i++) await a.key('Escape') } if (a.exited() === null) for (const t of await a.js(() => info_.splice(0)).catch(() => [])) console.log('      editor:', t.slice(0, 1200)); for (const p of a.problems.slice(n)) console.log('      page says in', name + ':', p.slice(0, 300)) }
/* what stands beside the program is what gets shipped */ if (!fs.existsSync(path.join(path.dirname(path.resolve(process.argv[2])), 'runtime'))) process.env.LANE_RUNTIME = path.resolve(import.meta.dirname, '../runtime'); process.env.LANE_DATA = path.join(path.dirname(root), 'data')
const git = (...x) => execFileSync('git', x, { cwd: root, stdio: 'pipe' }); git('init', '-q', '-b', 'main'); for (const [k, v] of [['user.name', 'Tester'], ['user.email', 'tester@example.invalid'], ['core.autocrlf', 'false'], ['commit.gpgsign', 'false']]) git('config', k, v); git('add', '-A'); git('commit', '-q', '-m', 'base')
const a = await start(exe, root); console.log('page after', Math.round(a.startMs), 'ms')
// What the editor looked like when it complained.
await a.js(() => { const w = console.warn; globalThis.info_ = []; console.warn = (...x) => { const c = document.querySelector('.paper .cm-content'), v = (c?.cmTile ?? c?.cmView)?.view ?? (c?.cmTile ?? c?.cmView)?.root?.view; info_.push(x.join(' ') + ' :: ' + (v ? JSON.stringify({ req: v.measureRequests.map(r => (typeof r.key === 'object' ? r.key?.constructor?.name + Object.keys(r.key ?? {}).slice(0, 9) : String(r.key)) + ' ' + String(r.read).slice(0, 90)), h: v.viewState.heightMap.height, vp: v.viewState.viewport, top: v.viewState.scrollTop, target: !!v.viewState.scrollTarget, tips: [...document.querySelectorAll('.cm-tooltip')].map(e => e.className + ' ' + e.textContent.slice(0, 60)), widths: [...document.querySelectorAll('.paper .cm-gutter')].map(e => e.className + e.offsetWidth), dialog: !!document.querySelector('.dialog'), doc: v.state.doc.lines, box: [v.dom.clientWidth, v.dom.clientHeight] }) : 'no view ' + Object.keys(c ?? {}))); w(...x) } })
// Before anything else: a .java file starts Maven, which must not write into the folder of the person.
const home = path.join(process.env.USERPROFILE, '.m2'), had = fs.existsSync(home)
await a.until(() => document.querySelectorAll('.tree .row').length > 2)
const m = path.join(path.dirname(root), 'settings.xml'); fs.writeFileSync(m, `<settings><localRepository>${path.resolve(import.meta.dirname, '../../home/.m2/repository')}</localRepository></settings>`); await settle(a, { maven: m })
const text = css => a.js(css => [...document.querySelectorAll(css)].map(e => e.textContent.trim()), css)
const tab = () => a.js(() => document.querySelector('.tab.on')?.getAttribute('aria-label') ?? '')
const status = () => a.js(() => document.querySelector('.status').textContent)
const line = () => a.js(() => +(document.querySelector('.status').textContent.match(/(\d+) : \d+/)?.[1] ?? 0))
const goFile = async name => { await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => !!document.querySelector('.shade input')); await a.type(name); await a.until(n => [...document.querySelectorAll('.shade [role=option], .shade .hit, .shade .row')].some(e => e.textContent.includes(n.replace(/\.java$/, ''))), name); await sleep(250); await a.key('Enter'); await a.until(n => document.querySelector('.tab.on')?.getAttribute('aria-label')?.startsWith(n), name) }
const toLine = async n => { await a.key('Control+KeyL'); await a.until(() => document.activeElement?.tagName === 'INPUT'); await a.type(String(n)); await a.key('Enter'); await a.until(n => document.querySelector('.status').textContent.includes(n + ' : '), n) }

await part('tree', async () => {
  await a.until(() => document.querySelectorAll('.tree .row').length > 3); ok('project opens from the command line', (await text('.tree .row'))[0].startsWith('board'))
  await a.press('.tree .row', 'many'); await a.until(() => [...document.querySelectorAll('.tree .row')].some(e => e.textContent.includes('f0005.txt')))
  ok('3000 files, few rows drawn', await a.js(() => document.querySelectorAll('.tree .row').length) < 120); await a.press('.tree .row', 'many')
})
await part('search', async () => {
  await goFile('EgovBBSManageController.java'); ok('double Shift opens a file', (await tab()).startsWith('EgovBBSManageController.java'))
  const src = fs.readFileSync(path.join(root, (await a.js(() => document.querySelector('.tab.on').title)).slice(root.length + 1)), 'utf8').split(/\r?\n/); globalThis.src = src
  ok('the text is the text of the file', (await a.js(() => document.querySelector('.cm-line').textContent)) === src[0])
  await a.until(() => document.querySelectorAll('.cm-line span[class]').length > 3); ok('Java is coloured', true)
})
await part('route', async () => {
  const n = src.findIndex(l => l.includes('selectBoardList.do")')) + 1
  await toLine(n + 1); await a.until(() => document.querySelectorAll('.route .step').length >= 4); const s = await text('.route .step'); console.log('     ', s.join(' > ')); ok('request line from URL to JSP', s.length >= 5 && s[0].includes('/cop/bbs/selectBoardList.do') && s.at(-1).includes('.jsp'))
  await a.shot(path.join(pics, 'lane2-route.png'))
  await goFile(path.basename(s.at(-1).includes('.jsp') ? s.at(-1).match(/[\w./-]+\.jsp/)[0].replace(/^P(?=E)/, '') : 'EgovNoticeList.jsp')); await a.until(() => document.querySelector('.tab.on').textContent.includes('.jsp')); await a.until(() => document.querySelectorAll('.route .step').length >= 4); await sleep(700); ok('from the JSP back to the same request', (await text('.route .step'))[0] === s[0], (await text('.route .step')).join())
  await a.key('Control+Alt+ArrowLeft'); await a.until(() => document.querySelector('.tab.on').textContent.includes('Controller')); ok('back to where I was', await line() === n + 1, await status())
  await a.key('Control+Alt+ArrowRight'); await a.until(() => document.querySelector('.tab.on').textContent.includes('.jsp')); ok('and forward', true)
  await a.key('Control+Tab'); ok('Ctrl+Tab changes the tab', !(await tab()).includes('.jsp'))
})
await part('content', async () => {
  await a.key('Control+KeyH'); await a.until(() => !!document.querySelector('.shade input')); await a.js(() => { document.querySelector('.shade input').select() }); await a.type('selectBoardArticleList'); await a.until(() => /\d+/.test(document.querySelector('.shade').textContent) && document.querySelectorAll('.shade mark').length > 0); await sleep(300)
  await a.shot(path.join(pics, 'lane2-find.png')); ok('content search finds and shows', (await a.js(() => document.querySelector('.shade').textContent)).includes('selectBoardArticleList')); await a.key('Enter'); await a.until(() => !document.querySelector('.shade')); await a.until(() => document.querySelector('.cm-activeLine')?.textContent.includes('selectBoardArticleList')).catch(() => 0); ok('opens the hit', (await a.js(() => document.querySelector('.cm-activeLine')?.textContent ?? '')).includes('selectBoardArticleList'), await status())
})
await part('save', async () => {
  const f = path.join(root, 'kr.txt'); await goFile('kr.txt'); ok('CP949 is recognised', (await status()).includes('MS949'), await status()); ok('CRLF is recognised', await a.js(() => [...document.querySelectorAll('.status span')].some(e => e.title.includes('CRLF'))))
  await toLine(1); await a.key('End'); await a.type('다'); await a.until(() => document.querySelector('.tab.on.dirty')); ok('the dot appears', true); await a.key('Control+KeyS'); await a.until(() => !document.querySelector('.tab.on.dirty'))
  ok('saves in CP949 with CRLF', fs.readFileSync(f).equals(Buffer.concat([KR.subarray(0, 4), Buffer.from([0xB4, 0xD9]), KR.subarray(4)])), fs.readFileSync(f).toString('hex'))
  await a.type('한글'); await a.key('Control+KeyZ'); await a.until(() => !document.querySelector('.tab.on.dirty')); ok('undo returns to saved', true)
  await a.type('😀'); await a.key('Control+KeyS'); await a.until(() => document.querySelector('.notes')?.textContent.length > 5); ok('a character CP949 lacks is refused with a reason, file unharmed', fs.readFileSync(f).length === 12, (await text('.note')).join()); console.log('     ', (await text('.note')).join(' | ').slice(0, 160)); await a.key('Control+KeyZ')
  await a.type('나'); fs.writeFileSync(f, 'other\r\n'); await a.key('Control+KeyS'); await a.until(() => document.querySelector('.dialog')); ok('conflict asks', (await text('.dialog')).join().includes('다시 읽')); ok('and does not overwrite', fs.readFileSync(f, 'latin1') === 'other\r\n'); await a.press('.dialog button', '다시 읽기'); await a.until(() => document.querySelector('.cm-line').textContent === 'other'); ok('reads again', true)
  fs.writeFileSync(f, 'third\r\n'); await a.js(() => window.dispatchEvent(new Event('focus'))); await a.until(() => document.querySelector('.cm-line').textContent === 'third'); ok('an unedited file follows the disk', true)
})
await part('find here', async () => {
  await goFile('pom.xml'); await a.key('Control+KeyF'); await a.until(() => document.querySelector('.cm-search input')); await a.type('dependency'); await a.key('Enter'); await a.until(() => document.querySelectorAll('.cm-searchMatch').length > 1); ok('find in file, Korean panel', /[가-힣]/.test(await a.js(() => document.querySelector('.cm-search').textContent))); await a.key('Escape')
})
await part('wide', async () => { await a.key('Alt+Digit1'); await sleep(200); await a.key('Alt+Digit1'); await a.key('Escape'); ok('panel toggles', await a.js(() => !document.querySelector('.left').hidden)) })
await part('reload keys', async () => { const n = (await text('.tab')).length; await a.key('F5'); await a.key('Control+KeyR'); await sleep(500); ok('F5 and Ctrl+R do not reload', (await text('.tab')).length === n) })
await part('layout', async () => {
  await goFile('EgovBBSManageController.java'); for (let i = 0; i < 6; i++) try { await a.until(() => document.querySelectorAll('.otree .row .method').length > 3); break } catch (e) { if (i === 5) throw e } const r = await a.js(() => Object.fromEntries(['.top', '.rail', '.left', '.center-panel', '.outline', '.bottom', '.status'].map(s => [s, document.querySelector(s).getBoundingClientRect().toJSON()])))
  const near = (x, y) => Math.abs(x - y) <= 2; ok('sizes of the mockup', near(r['.top'].height, 48) && near(r['.rail'].width, 64) && near(r['.left'].width, 300) && near(r['.outline'].width, 256) && near(r['.bottom'].height, 222) && near(r['.status'].height, 30), JSON.stringify(r))
  ok('tabs below', (await text('.btab')).join() === 'Problems,Console,Servers,Terminal', (await text('.btab')).join()); await toLine(src.findIndex(l => l.includes('/selectBoardList.do')) + 2); await a.until(() => document.querySelector('.otree .row.on')); ok('the outline follows the cursor', true); await a.shot(path.join(pics, 'lane2-main.png'))
  await a.press('.otree .row:has(.method)'); await sleep(200); ok('a method in the outline moves the cursor', src[await line() - 1]?.includes('('), await status()); await a.press('.vtab', 'Task List'); await a.until(() => document.querySelector('.task, .outline .otree:not([hidden]) .xnote')?.textContent.length > 8); ok('task list', true); await a.press('.vtab', 'Outline')
})
await part('smooth', async () => {
  await goFile('EgovBBSManageController.java'); await a.cdp('Runtime.evaluate', { expression: `window.frames_ = []; window.on_ = true; (function f(t) { frames_.push(t); if (on_) requestAnimationFrame(f) })(performance.now())` })
  const [x, y] = await a.at('.cm-scroller'); for (let i = 0; i < 80; i++) await a.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: i < 40 ? 240 : -240 })
  const f = await a.js(() => { on_ = false; return frames_.slice(1).map((t, i) => t - frames_[i]).sort((a, b) => a - b) }); const q = p => Math.round(f[Math.floor(f.length * p)]); console.log(`      scrolling: frame ms median ${q(.5)}, 95% ${q(.95)}, worst ${Math.round(f.at(-1))}, ${f.length} frames`); ok('scrolling stays smooth', q(.95) <= 50)
  await toLine(5); await a.js(() => { window.lat_ = []; document.querySelector('.cm-content').addEventListener('beforeinput', () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => lat_.push(performance.now() - t))) }) }); for (let i = 0; i < 40; i++) { await a.type('가'); await sleep(25) }
  const l = (await a.js(() => lat_)).sort((a, b) => a - b); console.log(`      typing: key to drawn ms median ${Math.round(l[l.length >> 1])}, worst ${Math.round(l.at(-1))}`); ok('typing is quick', l.length > 30 && l[Math.floor(l.length * .95)] < 50, l.length); for (let i = 0; i < 10 && await a.js(() => !!document.querySelector('.tab.on.dirty')); i++) await a.key('Control+KeyZ'); ok('and can be undone', !(await a.js(() => !!document.querySelector('.tab.on.dirty'))))
})
await part('menu', async () => {
  await a.menu('Run', 'HTTP 요청 보내기'); await a.until(() => document.querySelectorAll('.utree .req').length > 5); await a.shot(path.join(pics, 'lane2-requests.png'))
  await a.press('.hurls .sift input'); await a.type('selectBoardList.do'); await a.until(() => document.querySelectorAll('.req').length < 4); await a.key('Enter'); await a.until(() => document.querySelector('.tab.on').textContent.includes('Controller')); ok('request list opens the method', src[await line() - 1]?.includes('selectBoardArticles') || src[await line() - 1]?.includes('selectBoardList'), await status())
  await a.press('.rb', '프로젝트'); ok('again hides the panel', await a.js(() => document.querySelector('.left').hidden)); await a.press('.rb', '프로젝트'); ok('project is back', await a.js(() => document.querySelectorAll('.tree .row').length > 3))
})
await part('window', async () => {
  const size = () => a.js(() => [innerWidth, innerHeight, outerWidth, outerHeight]), s0 = await size(); ok('no title bar of Windows', s0[3] - s0[1] < 20, s0.join())
  await a.press('.winbuttons [title="최대화"]'); await a.until(() => document.querySelector('.winbuttons [title="이전 크기로"]')); const s1 = await size(); ok('fills the screen', s1[0] >= s0[0] && await a.js(() => innerWidth <= screen.width && innerHeight <= screen.height), s1.join())
  await a.js(() => { document.querySelector('.top').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, detail: 2 })) }); await a.until(() => document.querySelector('.winbuttons [title="최대화"]')); await sleep(200); ok('double click goes back', (await size()).join() === s0.join())
})
await part('files', async () => {
  await a.press('.rb', '프로젝트'); if (await a.js(() => document.querySelector('.left').hidden)) await a.press('.rb', '프로젝트')
  await a.js(() => { document.querySelector('.tree').scrollTop = 0 }); await sleep(200); await a.press('.tree .row', 'many', 1, 'right'); await a.until(() => document.querySelector('.popup')); ok('right click opens a menu', (await text('.pitem .name')).includes('새 파일')); await a.key('Escape')
  await a.press('.tree .row', 'DATABASE'); await a.key('Control+Alt+KeyN'); await a.until(() => document.querySelector('.dialog input')); await a.type('sub/note.py'); await a.key('Enter'); await a.until(() => document.querySelector('.tab.on')?.textContent.includes('note.py')); ok('new file with a folder', fs.existsSync(path.join(root, 'DATABASE/sub/note.py')))
  await a.press('.cm-content'); await a.type('def calculate_total(rows):'); await a.key('Enter'); await a.type('calc'); await a.until(() => document.querySelector('.cm-tooltip-autocomplete')?.textContent.includes('calculate_total')); ok('Python completes names', true); await sleep(150); await a.key('Enter'); await a.until(() => document.querySelector('.cm-content').textContent.split('calculate_total').length === 3)
  await a.key('Enter'); await a.type('retu'); await a.until(() => document.querySelector('.cm-tooltip-autocomplete')?.textContent.includes('return')); ok('and keywords', true); await a.key('Escape'); await a.key('Control+KeyS'); await sleep(300)
  await a.press('.tree .row', 'note.py'); await a.key('F2'); await a.until(() => document.querySelector('.dialog input')); await a.type('memo'); await a.key('Enter'); await a.until(() => document.querySelector('.tab.on')?.textContent.includes('memo.py')); ok('rename follows into the tab', fs.existsSync(path.join(root, 'DATABASE/sub/memo.py')) && !fs.existsSync(path.join(root, 'DATABASE/sub/note.py')))
})
await part('terminal', async () => {
  await a.key('Control+Backquote'); await a.until(() => document.querySelector('.console .xterm-rows')?.textContent.includes('PS ')); await sleep(400); await a.type("echo ('한'+'글' + (6*7))"); await a.key('Enter'); await a.until(() => document.querySelector('.console .xterm-rows').textContent.includes('한글42')); ok('terminal runs a command', true); await a.shot(path.join(pics, 'lane2-term.png'))
  ok('one shell for one press', (await text('.gtab')).length === 1, (await text('.gtab')).join()); await a.press('.gtab .x'); await a.until(() => !document.querySelector('.console')); ok('and closes', true)
})
await part('java', async () => {
  const t0 = Date.now(); await goFile('EgovBBSManageController.java'); for (let i = 0; i < 6; i++) try { await a.until(() => /JavaSE-\d|오류 \d|분석 실패/.test(document.querySelector('.status').textContent)); break } catch { /* a large project takes a while */ }
  console.log('      Java ready after', Math.round((Date.now() - t0) / 1000), 's:', await status()); await sleep(2500); ok('no false errors', !(await status()).includes('오류'), await status())
  const n = src.findIndex(l => l.includes('boardVO.setBbsId(')) + 1; await toLine(n); await a.key('End'); await a.key('Enter'); await a.type('boardVO.setB'); await a.until(() => document.querySelector('.cm-tooltip-autocomplete')?.textContent.includes('setBbsNm')); ok('completes methods', true); await a.shot(path.join(pics, 'lane2-java.png'))
  await sleep(150); await a.key('Escape'); await a.until(() => document.querySelector('.status').textContent.includes('오류')); ok('shows errors while typing', true); await a.key('Alt+Digit6'); await a.until(() => document.querySelector('.spots .line')); ok('problem list', true); await a.press('.cm-content'); await toLine(n + 1); await a.key('Control+Shift+KeyK'); await a.until(() => !document.querySelector('.status').textContent.includes('오류')); ok('and they go away', true)
  await toLine(n); await a.press('.cm-line', 'boardVO.setBbsId('); await a.js(() => 0); await a.key('Home'); for (let i = 0; i < 10; i++) await a.key('ArrowRight'); await a.key('F3'); await a.until(() => /Board(VO)?\.java/.test(document.querySelector('.tab.on').textContent)); ok('goes to the definition', true)
  await goFile('BoardVO.java'); console.log('memory', JSON.stringify((await status())))
})
await part('java tools', async () => {
  const java = f => { const all = []; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(path.join(d, e.name)) : f.test(e.name) && all.push(path.join(d, e.name)) }; walk(path.join(root, 'src')); return all }
  await goFile('EgovBBSManageController.java'); await toLine(src.findIndex(l => l.includes('/selectBoardList.do')) + 1); await a.key('Control+Alt+KeyL'); await a.until(() => document.querySelectorAll('.ltable tbody tr').length > 3); ok('names of the page against the SQL', (await text('.ltable td:first-child')).includes('맞음')); await a.shot(path.join(pics, 'lane2-links.png')); await a.key('Control+KeyW')
  await a.key('Control+Alt+KeyG'); await a.until(() => document.querySelector('.popup')); await a.press('.pitem', 'LETTNBBSMASTEROPTN'); await a.until(() => /새 파일 \d/.test(document.querySelector('.gfoot .side')?.textContent ?? '')); await a.press('.gnav button', '3'); await a.until(() => document.querySelector('.cright .cm-content') && !document.querySelector('.gfoot .finish').disabled); await a.shot(path.join(pics, 'lane2-crud.png'))
  const n = Number((await text('.gfoot .side'))[0].match(/\d+/)[0]); await a.press('.gfoot .finish'); await a.until(() => [...document.querySelectorAll('.note')].some(e => e.textContent.includes('만들었습니다'))); const made = java(/Lettnbbsmasteroptn/i); ok('writes the code for a table', made.length >= 4, `${n} ${made}`)
  await a.key('Control+KeyW'); await sleep(12000); await goFile(path.basename(made.find(f => /Controller\.java$/.test(f)))); await sleep(4000); ok('and it compiles', !(await status()).includes('오류'), await a.js(() => { document.querySelector('.sbtn').click(); return document.querySelector('.spots')?.textContent.slice(0, 900) }))
  const vo = java(/^BoardMasterVO\.java$/)[0] ?? java(/^BoardMaster\.java$/)[0], owner = java(/^BoardMaster\.java$/)[0]; const lines = fs.readFileSync(owner, 'utf8').split(/\r?\n/), at = lines.findIndex(l => /private String bbsNm\b/.test(l)); await goFile('BoardMaster.java'); await toLine(at + 1); await a.key('End'); for (let i = lines[at].length; i > lines[at].indexOf('bbsNm') + 2; i--) await a.key('ArrowLeft')
  await a.key('Alt+Shift+KeyR'); await a.until(() => document.querySelector('.rf-box input')); await a.key('Control+KeyA'); await a.type('boardTitle'); for (let i = 0; i < 6; i++) try { await a.until(() => !document.querySelector('.rf-foot .button.main').disabled); break } catch { /* a large project takes a while */ } await a.shot(path.join(pics, 'lane2-rename.png')); await a.press('.rf-foot .button.main')
  for (let i = 0; i < 100 && !(await text('.note')).some(t => t.includes('바꿨습니다')); i++) await sleep(150); const xml = java(/^EgovBBSMaster_SQL_oracle\.xml$/)[0]; for (let i = 0; i < 40 && !fs.readFileSync(xml, 'utf8').includes('property="boardTitle"'); i++) await sleep(250); ok('a rename reaches the mapper', fs.readFileSync(xml, 'utf8').includes('property="boardTitle"')); ok('and the pages', java(/\.jsp$/).some(f => fs.readFileSync(f, 'utf8').includes('boardTitle')))
  await sleep(6000); const still = !(await status()).includes('오류'); if (!still) { await a.key('Alt+Digit6'); await sleep(700); for (const f of java(/\.java$/)) fs.readFileSync(f, 'utf8').split('\n').forEach((l, n) => { if (/BbsNm\(|BoardTitle\(/.test(l)) console.log('        ', path.basename(f), n + 1, l.trim()) }); console.log('      problems:', await a.js(() => [...document.querySelectorAll('.spots')].filter(e => e.offsetParent).map(e => e.textContent.slice(0, 700)))); await a.shot(path.join(pics, 'fail-still.png')) } ok('and Java still compiles', still, await status())
})
await part('dark', async () => { await a.menu('Window', 'Appearance: 어두운 화면'); await sleep(200); ok('dark theme', await a.js(() => document.documentElement.dataset.theme) === 'dark'); await a.shot(path.join(pics, 'lane2-dark.png')) })
await part('memory', async () => { await sleep(3000); console.log(execFileSync('python', ['e2e/mem.py', String(a.child.pid)], { encoding: 'utf8' }).trim()) })
await part('close', async () => {
  await goFile('kr.txt'); await a.type('x'); await a.until(() => document.querySelector('.tab.on.dirty')); const ask = () => execFileSync('taskkill', ['/PID', String(a.child.pid)])
  ask(); await a.until(() => document.querySelector('.dialog')); ok('closing with unsaved text asks', true); await a.press('.dialog button', '취소'); await sleep(300); ok('cancel keeps the window', a.exited() === null)
  const seen = [...a.problems]; ask(); await a.until(() => document.querySelector('.dialog')); await a.press('.dialog button', '저장').catch(() => {}); for (let i = 0; i < 60 && a.exited() === null; i++) await sleep(50)
  ok('save and close', a.exited() === 0 && fs.readFileSync(path.join(root, 'kr.txt'), 'latin1').includes('x'), `exit ${a.exited()}`); ok('no error or warning in the page', !seen.length, seen.join('\n'))
})
await a.end(); fs.rmSync(path.dirname(root), { recursive: true, force: true, maxRetries: 5 }); if (!had && fs.existsSync(home)) { bad++; console.log('FAIL Maven wrote into', home) } if (!ran) { bad++; console.log('FAIL nothing ran') } console.log('failed', bad); process.exit(bad ? 1 : 0)
