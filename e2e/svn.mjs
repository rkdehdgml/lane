// Synchronize, History and external modules in the real window: `node e2e/svn.mjs <Lane.exe> [folder for pictures]`. Needs svn and svnadmin; the repository is a temporary folder and no server is spoken to.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, start } from './drive.mjs'

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-svn-'))), one = path.join(dir, 'shop'), two = path.join(dir, 'other'), up = path.join(dir, 'upload'), pics = process.argv[3]
const run = (cwd, exe, ...a) => { const r = spawnSync(exe, a, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, a + r.stderr + r.error) }, svn = (cwd, ...a) => run(cwd, 'svn', ...a)
const put = (d, n, t) => { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), t) }
process.env.LANE_DATA = path.join(dir, 'data')
run(dir, 'svnadmin', 'create', 'repo'); const url = 'file:///' + dir.replaceAll('\\', '/') + '/repo'
svn(dir, 'mkdir', '-m', 'start', url + '/trunk'); svn(dir, 'checkout', '-q', url + '/trunk', one)
const java = 'src/main/java/klic/board/', web = 'src/main/webapp/WEB-INF/'
put(one, java + 'Board.java', 'class Board {\n  int size = 10;\n}\n'); put(one, java + 'Page.java', 'class Page {}\n'); put(one, web + 'web.xml', '<web-app/>\n'); put(one, 'pom.xml', '<project/>\n')
svn(one, 'add', '-q', 'src', 'pom.xml'); svn(one, 'commit', '-qm', 'first'); svn(dir, 'checkout', '-q', url + '/trunk', two)
put(two, java + 'Board.java', 'class Board {\n  int size = 20;\n}\n'); svn(two, 'commit', '-qm', 'size 20'); put(two, java + 'Page.java', 'class Page { int n; }\n'); put(two, web + 'list.jsp', 'list\n'); svn(two, 'add', '-q', web + 'list.jsp'); svn(two, 'commit', '-qm', 'page and list')
put(one, java + 'Page.java', 'class Page { int mine; }\n'); put(one, 'pom.xml', '<project>1</project>\n'); put(one, java + 'New.java', 'class New {}\n'); put(up, 'a.txt', 'a\n')
const home = path.join(dir, 'tomcat'); for (const f of ['bin/bootstrap.jar', 'lib/catalina.jar']) put(home, f, ''); put(home, 'RELEASE-NOTES', 'Apache Tomcat Version 10.1.63\n')

const w = await start(process.argv[2] ?? 'target/release/lane.exe', one)
const shows = (css, text = '') => w.until((c, t) => [...document.querySelectorAll(c)].some(e => e.getClientRects().length && e.textContent.includes(t)), css, text)
const shot = async n => { if (pics) { await sleep(300); await w.shot(path.join(pics, `svn-${n}.png`)) } }
const fill = async (label, text) => { await w.press(`.dialog [aria-label="${label}"]`); await w.key('Control+KeyA'); await w.type(text) }
try {
  await w.until(() => document.querySelector('.tree .row'))
  await w.menu('Project', '변경과 커밋'); await shows('.vc-project.on', 'SVN'); await shows('.vc-node', 'New.java'); await shot('outgoing')
  await w.press('[aria-label="Synchronize"] [aria-label^="Incoming/Outgoing"]'); await shows('.vc-node', 'list.jsp'); await w.press('.vc-node .name', 'Page.java'); await shows('.vc-diff .cm-merge-b', 'mine')
  const lines = await w.js(() => [...document.querySelectorAll('.vc-node')].map(r => (r.querySelector('.vc-way')?.textContent ?? '') + r.querySelector('.name').textContent)); assert.deepEqual(lines, ['shop', 'src/main', 'java/klic/board', '←Board.java', '→New.java', '↔Page.java', 'webapp/WEB-INF', '←list.jsp', '→pom.xml']); console.log('ok what goes out, comes in and was changed on both sides')
  await w.press('.vc-node .name', 'Board.java'); await shows('.vc-sides', 'HEAD'); await shows('.vc-diff .cm-merge-b', 'size = 20')
  await w.press('.vc-node .name', 'Board.java', 1, 'right'); await shot('menu'); await w.press('.pitem', 'Show History'); await shows('.vc-of', 'Board.java'); await shows('.vc-below .vc-tr', 'size 20'); assert.equal(await w.js(() => document.querySelectorAll('.vc-below .vc-tr.svn:not(.vc-th)').length), 2)
  await w.press('.vc-below .vc-tr', 'size 20'); await shows('.vc-sides', '리비전 3'); await shows('.vc-diff .cm-merge-a', 'size = 10'); await shot('history'); console.log('ok the history of one file')
  const at = await w.js(() => ['.vc-left', '.vc-compare', '.vc-below'].map(c => { const r = document.querySelector(c).getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom].map(Math.round) })); assert.ok(at[0][2] < at[1][0] && at[1][3] < at[2][1] && at[1][0] === at[2][0], JSON.stringify(at))
  await w.press('.vc-below .button', '프로젝트 전체 이력'); await shows('.vc-below .vc-tr', 'page and list')
  // A server with a project and a folder for uploads.
  await w.press('.rb', '프로젝트'); await w.press('.btab', 'Servers'); await w.press('.sv-list button'); await w.press('.dialog footer button', 'Next'); await shows('.dialog h2', 'New Server Runtime Environment')
  await fill('Tomcat installation directory', home); await shows('.sv-frame [role=status]', 'Apache Tomcat 10.1.63'); await w.press('[aria-label="New Server Runtime Environment"] footer button', 'Next'); await w.press('[aria-label="Available"] .sv-leaf', 'shop'); await w.press('.dialog button', 'Add >'); await w.press('.dialog footer button', 'Finish')
  await shows('.sv-name'); await w.press('.sv-name', '', 2); await w.press('.sv-tabs button', 'Modules'); await w.press('.sv-steps button', 'Add External'); await fill('Document base', up); await w.until(() => document.querySelector('.dialog [aria-label="Path"]').value === '/upload'); await shot('external'); await w.press('.dialog footer button', 'OK')
  await shows('.sv-table td', '/upload'); await shows('.sv-table td', up); await w.press('.sv-table td', '/upload'); await w.press('.sv-steps button', 'Edit…'); assert.equal(await w.js(() => document.querySelector('.dialog [aria-label="Document base"]').disabled), false); await w.press('.dialog footer button', 'Cancel'); await shot('modules'); console.log('ok a folder without WEB-INF is an external module')
  assert.deepEqual(w.problems, [])
} catch (e) { await w.shot(path.join(pics ?? os.tmpdir(), 'svn-fail.png')).catch(() => {}); console.log('PAGE', await w.js(() => document.body.innerText.slice(0, 1500)).catch(() => ''), w.problems); throw e } finally { await w.end(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) }
