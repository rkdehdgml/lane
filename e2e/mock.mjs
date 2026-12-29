// node e2e/mock.mjs <Lane.exe> <sample project> <folder for pictures>: what the judges found different from the drawings in the real window, on a copy of the project.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { settle, sleep, start } from './drive.mjs'
const [exe, sample, pics] = process.argv.slice(2), top = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-sc-')), root = path.join(top, 'board')
fs.cpSync(sample, root, { recursive: true, filter: f => !/[\\/](target|\.git)$/.test(f) })
const files = []; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); e.isDirectory() ? walk(f) : files.push(f) } }; walk(path.join(root, 'src'))
const file = name => files.find(f => path.basename(f) === name)
// Files of other kinds.
fs.writeFileSync(path.join(root, 'list.csv'), Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from('이름,수량\r\n"가, 나",3\r\n다,10\r\n')]))
fs.writeFileSync(path.join(root, 'read.md'), '# 제목\n\n- 하나\n- 둘\n'); fs.writeFileSync(path.join(root, 'dot.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64'))
fs.writeFileSync(path.join(root, 'paper.hwp'), Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0, 0, 1, 2]))
const git = (...x) => execFileSync('git', x, { cwd: root, stdio: 'pipe' }); git('init', '-q', '-b', 'main'); for (const [k, v] of [['user.name', 'Tester'], ['user.email', 'tester@example.invalid'], ['core.autocrlf', 'false']]) git('config', k, v); git('add', '-A'); git('commit', '-q', '-m', 'first')
if (!fs.existsSync(path.join(path.dirname(path.resolve(exe)), 'runtime'))) process.env.LANE_RUNTIME = path.resolve(import.meta.dirname, '../runtime')
process.env.LANE_DATA = path.join(top, 'data')
const settings = path.join(top, 'settings.xml'); fs.writeFileSync(settings, `<settings><localRepository>${path.resolve(import.meta.dirname, '../../home/.m2/repository')}</localRepository></settings>`)
let bad = 0; const ok = (n, c, more = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : more) }
const a = await start(exe, root), only = process.env.ONLY?.split(',').filter(Boolean)
const text = css => a.js(css => [...document.querySelectorAll(css)].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()), css), shot = n => a.shot(path.join(pics, `mk-${n}.png`))
const long = async (f, ...x) => { for (let i = 0; ; i++) try { return await a.until(f, ...x) } catch (e) { if (i > 11) throw e } }
const part = async (n, f) => { if (only?.length && !only.includes(n)) return; const t = Date.now(); try { await f() } catch (e) { ok(n, false, `${e.message}\n${(await text('.note, .dialog, .popup')).join(' | ').slice(0, 500)}`); await shot(`fail-${n}`); for (let i = 0; i < 3; i++) await a.key('Escape') } console.log('     ', n, Date.now() - t, 'ms') }
const open = async (name, line = 0) => { await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => document.querySelector('.shade input')); await a.type(name); await a.until(n => [...document.querySelectorAll('.shade [role=option]')].some(e => e.textContent.includes(n.replace(/\.java$/, ''))), name); await sleep(250); await a.key('Enter'); await a.until(n => document.querySelector('.tab.on')?.getAttribute('aria-label')?.startsWith(n), name); if (line) { await a.key('Control+KeyL'); await a.until(() => document.activeElement?.tagName === 'INPUT'); await a.type(String(line)); await a.key('Enter'); await a.until(n => document.querySelector('.status').textContent.includes(n + ' : '), line) } }
const lineOf = (name, part) => fs.readFileSync(file(name), 'utf8').split(/\r?\n/).findIndex(l => l.includes(part)) + 1
await a.until(() => document.querySelectorAll('.tree .row').length > 2)
await settle(a, { maven: settings })

const wide = css => a.js(css => Math.round(document.querySelector(css)?.getBoundingClientRect().width ?? 0), css), tall = css => a.js(css => Math.round(document.querySelector(css)?.getBoundingClientRect().height ?? 0), css)
const near = (n, v, want) => ok(`${n} ${v}`, Math.abs(v - want) <= 2, `not ${want}`)
const palette = async t => { await a.key('Control+Digit3'); await a.until(() => document.querySelector('.shade input')); await a.type(t); await sleep(350); const r = await text('.shade [role=option], .shade .found'); await a.key('Escape'); await sleep(150); return r }
await part('top', async () => {
  near('search everywhere', await wide('.everywhere'), 232); ok('its keys are seen', (await text('.everywhere kbd')).join() === 'Shift Shift')
  ok('words of the rail', await a.js(() => getComputedStyle(document.querySelector('.rb')).fontSize) === '11px')
  await a.press('.menu', 'File'); await a.until(() => document.querySelector('.menubox')); await a.press('.menu', 'Edit'); await sleep(200); ok('one press goes from File to Edit', await a.js(() => document.querySelector('.menubox')?.getAttribute('aria-label')) === 'Edit'); await shot('menu'); await a.key('Escape')
  await a.press('.vtab', 'JUnit'); await a.until(() => [...document.querySelectorAll('.tests .button')].some(b => b.textContent === '테스트 화면 열기')); await shot('junit-tab'); await a.press('.tests .button', '테스트 화면 열기'); await sleep(400); near('JUnit', await wide('.left'), 336); ok('no Outline beside JUnit', !(await text('.outline')).length); await shot('junit'); await a.press('.vtab', 'Project Explorer')
  await a.key('Control+Shift+KeyT'); await a.until(() => document.querySelector('.shade input')); ok('Open Type is the search', !(await text('.dialog h2')).join().includes('Open Type')); await shot('opentype'); await a.key('Escape')
})
await part('commands', async () => {
  await open('BoardMaster.java'); for (const n of ['Maven: Update Project', 'Toggle Block Selection', 'Commit…', '브랜치 전환', '키 배열 바꾸기', 'Save All']) { const r = await palette(n); ok(n, r.some(t => t.includes(n)), r.slice(0, 5).join(' | ')) }
  await a.key('Alt+Shift+KeyA'); await sleep(200); ok('block selection', await a.js(() => document.body.classList.contains('blockpick'))); await a.key('Alt+Shift+KeyA')
  await a.key('Control+Shift+Digit3'); await a.until(() => document.activeElement?.getAttribute('aria-label') === 'Commit Message'); ok('Ctrl+# goes to the message', true); await a.press('.rb', '프로젝트')
})
await part('files', async () => {
  fs.writeFileSync(path.join(root, '.env'), 'A=1\n# x\n'); await open('list.csv'); await sleep(500); near('Explorer of a file', await wide('.left'), 310); near('panel below', await tall('.bottom'), 190); ok('tabs', (await text('.btab')).join() === 'Terminal,Problems', (await text('.btab')).join()); ok('Terminal first', (await text('.btab.on')).join() === 'Terminal'); console.log('     ', (await text('.anybar .path')).join(), '|', (await text('.anybar .side')).join()); await shot('file')
  await open('BoardMaster.java'); await sleep(500); ok('and back', (await text('.btab')).join() === 'Problems,Console,Servers,Terminal', (await text('.btab')).join()); near('Explorer', await wide('.left'), 300); near('below', await tall('.bottom'), 222); ok('the tree follows', (await text('.tree .row.on, .tree .row[aria-selected=true]')).join().includes('BoardMaster.java'), (await text('.tree .row.on')).join())
  await a.press('.btab', 'Servers'); await a.press('.btab', 'Console'); ok('five tabs stay', (await text('.btab')).length === 5, (await text('.btab')).join())
  await a.js(() => { const p = [...document.querySelectorAll('.menu')][0]; void p })
  await a.press('.menu', 'Help'); await a.press('.mitem', 'Welcome'); await a.until(() => document.querySelector('.su-welcome')); await sleep(600); ok('no button of the rail is on', !(await a.js(() => document.querySelectorAll('.rail [aria-pressed=true]').length))); console.log('     ', (await text('.status')).join()); await shot('welcome')
})
await part('refactor', async () => {
  const name = 'BoardMaster.java', at = lineOf(name, 'private String bbsNm'), l = fs.readFileSync(file(name), 'utf8').split(/\r?\n/)[at - 1]; await open(name, at); await a.key('End'); for (let i = l.length; i > l.indexOf('bbsNm') + 2; i--) await a.key('ArrowLeft')
  await long(() => /JavaSE-\d|오류 \d/.test(document.querySelector('.status').textContent)); await a.key('Alt+Shift+KeyR'); await a.until(() => document.querySelector('.rf-box input')); await a.type('boardTitle'); await long(() => document.querySelectorAll('.rf-left [title], .rf-left label').length > 2); await sleep(1500)
  console.log('     ', (await text('.rf-left label, .rf-left .rf-file')).slice(0, 8).join(' | ')); console.log('      top', await a.js(() => document.querySelector('.rf-box').getBoundingClientRect().top)); await shot('refactor'); await a.press('.rf-foot .button', 'Cancel')
})
await part('assist', async () => {
  await open('EgovBBSManageController.java', lineOf('EgovBBSManageController.java', 'boardVO.setBbsId(')); await a.key('End'); await a.key('Enter'); await a.type('bbsMngService.sel'); await a.key('Escape'); await a.menu('Edit', 'Content Assist'); await long(() => document.querySelectorAll('.cm-tooltip-autocomplete li').length > 0); await a.until(() => document.querySelector('.cm-completionInfo')).catch(() => 0); await sleep(700)
  near('list', await wide('.cm-tooltip-autocomplete'), 322); const box = await a.js(() => { const e = document.querySelector('.cm-completionInfo'); if (!e) return null; const r = e.getBoundingClientRect(), p = document.elementFromPoint(r.left + r.width / 2, r.top + 12); return { w: Math.round(r.width), seen: e.contains(p), left: r.left, list: document.querySelector('.cm-tooltip-autocomplete').getBoundingClientRect().right } }); ok('the box beside it', !!box?.seen, JSON.stringify(box)); console.log('     ', JSON.stringify(box), await a.js(() => document.querySelector('.cm-completionMatchedText')?.textContent)); await shot('assist')
  await a.key('Escape'); for (let i = 0; i < 17; i++) await a.key('Backspace'); await a.type('bbsMngService.selectNone(boardVO);'); await long(() => document.querySelector('.status').textContent.includes('오류')); await a.key('Control+Digit1'); await a.until(() => document.querySelector('.popup')); near('fixes', await wide('.popup'), 440); await shot('fix'); await a.key('Escape')
})
await part('hints', async () => { const n = 'EgovBBSManageController.java'; await open(n, lineOf(n, 'setRecordCountPerPage(')); await sleep(2500); console.log('     ', (await text('.cm-line')).filter(t => /setRecordCountPerPage|setPageSize|setCurrentPageNo/.test(t)).join(' | ')); await shot('hints') })
await part('dark', async () => { await a.js(() => { document.documentElement.dataset.theme = 'dark' }); await sleep(300); await shot('dark') })
ok('nothing complained', !a.problems.length, [...new Set(a.problems)].slice(0, 6).join('\n').slice(0, 1500))
await a.end(); for (let i = 0; i < 5; i++) try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); break } catch { await sleep(1000) }
console.log('failed', bad); process.exit(bad ? 1 : 0)
