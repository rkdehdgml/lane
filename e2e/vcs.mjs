// Version control in the real window: `node e2e/vcs.mjs <Lane.exe> [folder for pictures]`. Repositories and the remote are temporary folders; no server is spoken to.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, start } from './drive.mjs'

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-vcs-'))), shop = path.join(dir, 'shop'), plain = path.join(dir, 'batch'), old = path.join(dir, 'util'), bare = path.join(dir, 'remote.git'), pics = process.argv[3]
const exe = process.argv[2] ?? 'target/release/lane.exe'
for (const d of [shop, plain, path.join(old, '.svn')]) fs.mkdirSync(d, { recursive: true })
process.env.LANE_DATA = path.join(dir, 'data')
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, a + r.stderr); return r.stdout.trim() }
const put = (d, n, t) => { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), t) }
const body = (x, n = 40) => Array.from({ length: n }, (_, i) => i === 20 ? x : `    int line${i} = ${i};`).join('\r\n') + '\r\n'
git(dir, 'init', '-q', '--bare', '-b', 'main', bare); git(shop, 'init', '-q', '-b', 'main')
for (const [k, v] of [['user.name', 'Tester'], ['user.email', 'tester@example.invalid'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(shop, 'config', k, v)
put(shop, 'src/Board.java', body('    int size = 10;')); put(shop, 'local.properties', 'a=1\n'); git(shop, 'add', '.'); git(shop, 'commit', '-qm', '첫 커밋'); git(shop, 'remote', 'add', 'origin', bare); git(shop, 'push', '-qu', 'origin', 'main')
git(shop, 'switch', '-qc', 'develop'); put(shop, 'src/Board.java', body('    int size = 30;')); put(shop, 'pom.xml', '<project/>\n'); git(shop, 'add', '.'); git(shop, 'commit', '-qm', '30개씩'); git(shop, 'switch', '-q', 'main')
put(shop, 'src/Board.java', body('    int size = 20;')); put(shop, 'local.properties', 'a=2\n'); put(shop, 'new.txt', 'new\n')

let w
const shows = (css, text = '') => w.until((c, t) => [...document.querySelectorAll(c)].some(e => e.getClientRects().length && e.textContent.includes(t)), css, text)
const press = async (css, text) => { await w.until((c, t) => [...document.querySelectorAll(c)].some(e => e.offsetParent !== null && e.textContent.trim().includes(t) && !e.disabled), css, text); await w.press(css, text) }
/** The box of a file in the list. */
const tick = async name => { const at = await w.until(n => { const e = [...document.querySelectorAll('.vc-file')].find(e => e.querySelector('.name').textContent === n)?.querySelector('.tick'); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + 8, r.y + 8] }, name); await w.click(...at) }
const shot = async n => { if (pics) { await sleep(250); await w.shot(path.join(pics, `vcs-${n}.png`)) } }
const run = async (folder, job) => {
  w = await start(exe, folder)
  try { await w.until(() => document.querySelector('.tree .row')); await job(); assert.deepEqual(w.problems, []) } catch (e) { await w.shot(path.join(pics ?? os.tmpdir(), 'vcs-fail.png')).catch(() => {}); console.log('PAGE', await w.js(() => document.querySelector('.vc-page')?.innerText.slice(0, 1500)).catch(() => ''), w.problems); throw e } finally { await w.end() }
}
try {
  await run(shop, async () => {
    await w.menu('Project', '변경과 커밋'); await shows('.vc-project.on', 'Git'); await shows('.vc-tool-line', 'main'); await press('.vc-file .name', 'Board.java'); await shows('.vc-diff .cm-merge-b', 'size = 20'); await shows('.vc-diff .cm-merge-a', 'size = 10')
    const at = await w.js(() => ['.vc-left', '.vc-below', '.vc-compare'].map(c => { const r = document.querySelector(c).getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] })); assert.ok(at[0][0] >= 340 && at[0][0] <= 640 && at[1][1] >= 180, at); assert.ok(at[2][0] > 600 && at[2][1] > 300, at)
    assert.ok(await w.js(() => { const r = document.querySelector('.vc-compare').getBoundingClientRect(), a = document.querySelector('.cm-merge-a').getBoundingClientRect(), b = document.querySelector('.cm-merge-b').getBoundingClientRect(); return a.x >= r.x && b.right <= r.right + 1 && Math.abs(a.width - b.width) < 3 }), 'both sides stand beside each other')
    await tick('local.properties'); await w.press('.vc-foot textarea'); await w.type('20개씩'); await shot('git'); await press('.vc-foot .button.main', 'Commit'); await shows('.vc-info', '커밋했습니다'); await shows('.vc-below .vc-tr', '20개씩')
    assert.equal(git(shop, 'show', '--name-only', '--format=%s', 'HEAD').replace(/\s+/g, ' '), '20개씩 src/Board.java'); console.log('ok only what was ticked is committed')
    await press('.vc-below .vc-tr', '첫 커밋'); await shows('.vc-deep', 'local.properties'); console.log('ok the files of a commit')
    await press('.vc-left .button', 'develop 병합'); await shows('.vc-says', 'Board.java'); await shows('.vc-result .cm-content', 'size = 30'); await shows('.vc-merged', '자동 병합됨')
    assert.equal(await w.js(() => document.querySelector('.vc-git')), null); assert.equal(await w.js(() => { const w = [...document.querySelectorAll('.vc-three > section')].map(e => Math.round(e.getBoundingClientRect().width)); return Math.max(...w) - Math.min(...w) < 2 }), true); await shot('merge')
    const has = async (yes, no) => w.until((yes, no) => { const t = document.querySelector('.vc-result .cm-content').textContent; return yes.every(x => t.includes(x)) && no.every(x => !t.includes(x)) }, yes, no)
    await has(['size = 20', 'size = 30'], ['<<<<']); await press('.vc-how', '내 것'); await has(['size = 20'], ['size = 30']); await press('.vc-how', '상대 것'); await has(['size = 30'], ['size = 20'])
    await w.press('.vc-result .cm-line', 'size = 30'); await w.key('End'); await w.type(' // 손으로'); await has(['// 손으로'], [])
    await press('.vc-bar .button', '해결 완료'); await shows('.vc-info', '병합을 마쳤습니다')
    assert.match(fs.readFileSync(path.join(shop, 'src/Board.java'), 'utf8'), /size = 30; \/\/ 손으로\r\n/); assert.equal(git(shop, 'rev-list', '--parents', '-n1', 'HEAD').split(' ').length, 3); console.log('ok a conflict is solved by hand and the merge ends')
    await tick('new.txt'); await w.press('.vc-foot textarea'); await w.type('새 파일'); await press('.vc-foot .button', 'Commit and Push'); await press('.dialog .button', '커밋하고 올리기'); await shows('.vc-info', '올렸습니다')
    assert.equal(git(bare, 'rev-parse', 'main'), git(shop, 'rev-parse', 'HEAD')); console.log('ok push to a folder')
    await press('.vc-left .button', '브랜치 전환'); await press('.pitem', 'develop'); await shows('.vc-tool-line', 'develop'); assert.equal(git(shop, 'branch', '--show-current'), 'develop'); assert.equal(fs.readFileSync(path.join(shop, 'local.properties'), 'utf8'), 'a=2\n'); console.log('ok another branch, and the own change came along')
  })
  put(plain, 'merge.txt', 'one\n')
  await run(plain, async () => {
    await w.press('.tree .row', 'merge.txt', 2); await shows('.cm-content', 'one'); await w.press('.cm-line', 'one'); await w.key('End'); await w.type(' two'); await w.key('Control+KeyS'); for (let i = 0; i < 100 && fs.readFileSync(path.join(plain, 'merge.txt'), 'utf8') !== 'one two\n'; i++) await sleep(50)
    assert.equal(fs.readFileSync(path.join(plain, 'merge.txt'), 'utf8'), 'one two\n')
    await w.menu('Project', '변경과 커밋'); await shows('.vc-tool-line', '형상관리 없음'); await shows('.vc-file', '1번 저장'); await shows('.vc-below .vc-tr', 'merge.txt'); await press('.vc-below .vc-tr', 'merge.txt'); await shows('.vc-sides', '저장'); await shot('none')
    await tick('merge.txt'); await press('.button', '이전 내용으로'); await press('.pitem', 'merge.txt'); await press('.dialog .button', '되돌리기'); await shows('.vc-info', '되돌렸습니다'); assert.equal(fs.readFileSync(path.join(plain, 'merge.txt'), 'utf8'), 'one\n'); console.log('ok Local History goes back')
    await press('.vc-projects .button', '형상관리에 연결'); await shows('.vc-tool', 'Lane에서 바로 사용'); await shows('.vc-share', '새 저장소를 만듭니다'); await shot('share'); await press('.vc-tool', '그 밖의 도구'); await w.press('.vc-field input'); await w.type('git init -q .'); await press('.vc-share .button', 'Finish')
    await shows('.vc-tool-line', '명령줄로 연결'); await sleep(400); assert.equal(fs.existsSync(path.join(plain, '.git')), false, 'nothing runs by itself'); await shot('command'); await press('.vc-left .button', '상태 새로 고침'); await shows('.vc-info', '실행했습니다'); assert.equal(fs.existsSync(path.join(plain, '.git')), true); console.log('ok a command of the user runs when its button is pressed')
  })
  await run(old, async () => { await w.menu('Project', '변경과 커밋'); await shows('.vc-project.on', 'SVN'); await shows('.vc-info', 'svn 명령줄 도구를 찾지 못했습니다'); await shot('svn'); console.log('ok SVN without its program says what to do') })
} finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }
console.log('all well')
