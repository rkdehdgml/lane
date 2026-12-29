// node e2e/screens.mjs <Lane.exe> <sample project> <folder for pictures>: the editor screens of the drawings in the real window, on a copy of the project.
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
const text = css => a.js(css => [...document.querySelectorAll(css)].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()), css), shot = n => a.shot(path.join(pics, `sc-${n}.png`))
const long = async (f, ...x) => { for (let i = 0; ; i++) try { return await a.until(f, ...x) } catch (e) { if (i > 11) throw e } }
const part = async (n, f) => { if (only?.length && !only.includes(n)) return; const t = Date.now(); try { await f() } catch (e) { ok(n, false, `${e.message}\n${(await text('.note, .dialog, .popup')).join(' | ').slice(0, 500)}`); await shot(`fail-${n}`); for (let i = 0; i < 3; i++) await a.key('Escape') } console.log('     ', n, Date.now() - t, 'ms') }
const open = async (name, line = 0) => { await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => document.querySelector('.shade input')); await a.type(name); await a.until(n => [...document.querySelectorAll('.shade [role=option]')].some(e => e.textContent.includes(n.replace(/\.java$/, ''))), name); await sleep(250); await a.key('Enter'); await a.until(n => document.querySelector('.tab.on')?.getAttribute('aria-label')?.startsWith(n), name); if (line) { await a.key('Control+KeyL'); await a.until(() => document.activeElement?.tagName === 'INPUT'); await a.type(String(line)); await a.key('Enter'); await a.until(n => document.querySelector('.status').textContent.includes(n + ' : '), line) } }
const lineOf = (name, part) => fs.readFileSync(file(name), 'utf8').split(/\r?\n/).findIndex(l => l.includes(part)) + 1
await a.until(() => document.querySelectorAll('.tree .row').length > 2)
await settle(a, { maven: settings })

await part('any', async () => {
  await open('list.csv'); await a.until(() => document.querySelector('.anyview table, .anyview .grid')); const t = (await text('.anyview')).join(); ok('a csv is a table', t.includes('가, 나') && t.includes('수량'), t); ok('open with stands above', (await text('.anybar')).join().length > 5, (await text('.anybar')).join()); await shot('any-csv')
  await open('dot.png'); await a.until(() => document.querySelector('.picture img, img.picture')?.naturalWidth === 10); ok('a picture is shown', true)
  await open('read.md'); await a.until(() => document.querySelector('.anyview .mdview h1')?.textContent === '제목'); ok('markdown is read', true)
  await open('paper.hwp'); await a.until(() => document.querySelector('.anyview')?.textContent.length > 5); ok('other files say what opens them', true); await shot('any-hwp'); console.log('     ', (await text('.anyview')).join().slice(0, 200))
})
await part('mapper', async () => {
  const name = 'EgovBBSMaster_SQL_mysql.xml'; await open(name, lineOf(name, 'id="selectBBSMasterInf"')); await long(() => [...document.querySelectorAll('.cm-lens')].some(e => e.textContent.includes('SQL 실행'))); console.log('     ', [...new Set(await text('.cm-lens'))].join(' / ')); await shot('mapper')
  await a.key('Alt+Digit6'); await long(() => [...document.querySelectorAll('.spots .line')].some(e => e.textContent.includes('매퍼 검사'))); ok('problems of the mapper files', (await text('.spots .line')).some(t => t.includes('USE_AT') && t.includes(name)), (await text('.spots .line')).slice(0, 3).join(' | '))
})
await part('above', async () => {
  const name = 'EgovBBSManageController.java', n = lineOf(name, 'selectBoardList.do"'); await open(name, n + 2)
  for (let i = 0; i < 9; i++) try { await a.until(() => /JavaSE-\d|오류 \d|분석 실패/.test(document.querySelector('.status').textContent)); break } catch { /* a large project takes a while */ }
  await long(() => /참조 [\d,]+개/.test(document.querySelector('.paper .cm-content').textContent) && [...document.querySelectorAll('.cm-lens')].some(e => /URL \/cop\/bbs\/selectBoardList\.do.*참조 \d/.test(e.textContent))); const all = await text('.paper .cm-content .lens, .paper .cm-content [class*=lens]'); console.log('     ', all.slice(0, 4).join(' || ')); ok('url, uses and who above a method', all.some(t => t.includes('URL /cop/bbs/selectBoardList.do') && t.includes('최근 수정: 나') && /참조 \d/.test(t)), all.join(' || '))
  await long(() => document.querySelector('.cm-hint')); console.log('     ', [...new Set(await text('.cm-hint'))].slice(0, 6).join(' / ')); ok('names before arguments', true)
  await a.key('Control+KeyL'); await a.until(() => document.activeElement?.tagName === 'INPUT'); await a.type(String(n + 2)); await a.key('Enter'); await sleep(200); await a.key('End'); await a.key('Enter'); await a.type('// new'); await a.until(() => document.querySelector('.cm-bar.add')); ok('a green bar at a new line', true); await shot('above')
  await a.key('Control+Shift+KeyK'); await a.key('Control+KeyS'); ok('the project is chosen on the rail', await a.js(() => [...document.querySelectorAll('.rail [aria-pressed=true]')].map(e => e.textContent).join()) === '프로젝트')
})
await part('pair', async () => {
  const name = 'EgovBBSManageController.java', n = lineOf(name, 'selectBoardList.do"'); await open(name, n + 2); await a.until(() => document.querySelectorAll('.route .step').length >= 4); console.log('     ', (await text('.route .step')).join(' > '))
  await a.key('Control+Alt+KeyM'); await long(() => document.querySelector('.linkbox')?.offsetParent && /[가-힣]/.test(document.querySelector('.linkbox').textContent) && document.querySelectorAll('.middle.pair .cm-editor').length >= 2); await sleep(1500); await shot('pair'); console.log('     ', (await text('.linkbox')).join().slice(0, 400)); ok('controller or mapper beside the page, with the check', true)
  await a.press('.rb', '프로젝트'); await a.until(() => !document.querySelector('.middle.pair')); ok('the rail goes back', true)
})
await part('refactor', async () => {
  const name = 'BoardMaster.java', at = lineOf(name, 'private String bbsNm'), l = fs.readFileSync(file(name), 'utf8').split(/\r?\n/)[at - 1]; await open(name, at); await a.key('Home'); await a.key('Home'); await sleep(100); await a.js(() => 0)
  await a.key('End'); for (let i = l.length; i > l.indexOf('bbsNm') + 2; i--) await a.key('ArrowLeft'); await long(() => /JavaSE-\d|오류 \d/.test(document.querySelector('.status').textContent) && !/준비 중/.test(document.querySelector('.status').textContent))
  await a.key('Alt+Shift+KeyR'); await a.until(() => document.querySelector('.rf-box input')); await a.press('[aria-label="New name"]'); await a.key('Control+KeyA'); await a.type('boardTitle'); await long(() => document.querySelectorAll('.rf-files [type=checkbox], .rf-files .row, .rf-files label').length > 3); await sleep(1500); await shot('refactor'); console.log('     ', (await text('.rf-files')).join().slice(0, 300))
  await a.press('.rf-foot .button.main'); for (let i = 0; i < 60 && !fs.readFileSync(file('EgovBBSMaster_SQL_oracle.xml'), 'utf8').includes('property="boardTitle"'); i++) await sleep(250); ok('the new name reaches the mapper', fs.readFileSync(file('EgovBBSMaster_SQL_oracle.xml'), 'utf8').includes('property="boardTitle"')); await sleep(5000); ok('and Java still compiles', !(await text('.status')).join().includes('오류'), (await text('.status')).join())
})
await part('assist', async () => {
  const name = 'EgovBBSManageServiceImpl.java'; await open('EgovBBSManageController.java', lineOf('EgovBBSManageController.java', 'boardVO.setBbsId(')); await a.key('End'); await a.key('Enter'); await a.type('bbsMngService.selectBoard'); await a.until(() => document.querySelector('.cm-tooltip-autocomplete .cm-foot')); await sleep(700); console.log('     ', (await text('.cm-tooltip-autocomplete .cm-foot, .jdoc')).join(' || ')); await shot('assist'); ok('says what Enter puts in', (await text('.cm-foot')).join().includes('Enter로 입력'))
  await a.key('Escape'); for (let i = 0; i < 25; i++) await a.key('Backspace'); await a.type('java.util.List<BoardVO> rows = bbsMngService.selectTopArticles(boardVO);'); await sleep(200); await a.key('Escape'); await long(() => document.querySelector('.status').textContent.includes('오류')); await a.key('Control+Digit1'); await a.until(() => document.querySelector('.popup')); const got = await text('.popup .pitem'); console.log('     ', got.join(' | ')); await shot('fix'); ok('offers the layers', got.some(t => t.includes('새 메서드 만들기')), got.join())
  const make = got.find(t => t.includes('새 메서드 만들기')); if (make) { await a.press('.pitem', make); await a.until(() => [...document.querySelectorAll('.note')].some(e => e.textContent.includes('만들었습니다'))); await a.key('Control+Shift+KeyS'); await sleep(6000); ok('and it compiles then', !(await text('.status')).join().includes('오류'), (await text('.status')).join()) } void name
})
await part('dark', async () => { await a.js(() => { document.documentElement.dataset.theme = 'dark' }); await sleep(300); await shot('dark') })
ok('nothing complained', !a.problems.length, [...new Set(a.problems)].slice(0, 6).join('\n').slice(0, 1500))
await a.end(); for (let i = 0; i < 5; i++) try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); break } catch { await sleep(1000) }
console.log('failed', bad); process.exit(bad ? 1 : 0)
