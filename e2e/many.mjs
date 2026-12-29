// node e2e/many.mjs <Lane.exe> <folder for pictures>: several projects open together; Java has to work in each, whichever was opened first.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { settle, sleep, start } from './drive.mjs'
const [exe, pics] = process.argv.slice(2), lab = path.resolve(import.meta.dirname, '../..'), top = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lane-many-'))), root = path.join(top, 'space')
const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t) }
const pom = id => `<project xmlns="http://maven.apache.org/POM/4.0.0"><modelVersion>4.0.0</modelVersion><groupId>x</groupId><artifactId>${id}</artifactId><version>1</version><properties><maven.compiler.source>17</maven.compiler.source><maven.compiler.target>17</maven.compiler.target></properties></project>`
for (const id of ['shop', 'admin']) { put(`${id}/pom.xml`, pom(id)); put(`${id}/src/main/java/${id}/One.java`, `package ${id};\n\npublic class One {\n\tprivate String name = 1;\n\tpublic String getName() { return name; }\n}\n`) }
put('util/src/Dates.java', 'public class Dates {\n\tint a = "x";\n}\n'); put('batch/merge.py', 'print(1)\n'); put('docs/plan.md', '# plan\n')
process.env.LANE_DATA = path.join(top, 'data'); process.env.LANE_RUNTIME = path.join(lab, 'lane/runtime')
const settings = path.join(top, 'settings.xml'); fs.writeFileSync(settings, `<settings><localRepository>${path.join(lab, 'home/.m2/repository')}</localRepository><offline>true</offline></settings>`)
let bad = 0; const ok = (n, c, more = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : more) }
put('docs/a/b.md', 'x\n'); put('docs/c.md', 'x\n')
for (const first of ['docs', 'util', 'shop']) {
  const a = await start(exe, path.join(root, first)); const text = css => a.js(css => [...document.querySelectorAll(css)].filter(e => e.offsetParent !== null).map(e => e.textContent.trim()), css)
  try {
    await a.until(() => document.querySelectorAll('.tree .row').length > 0); await sleep(300); await settle(a, { maven: settings }); await sleep(800)
    await a.menu('File', '폴더 또는 프로젝트 열기…'); await a.until(() => document.querySelectorAll('.su-list td').length > 3); await sleep(400); await a.press('.su-buttons .button', '열기'); await a.until(() => !document.querySelector('.su-frame')); await sleep(1500)
    console.log(first, 'first:', (await text('.tree .row')).join(' | '))
    for (const f of ['shop/src/main/java/shop/One.java', 'admin/src/main/java/admin/One.java', 'util/src/Dates.java']) {
      await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => document.querySelector('.shade input')); await a.type(path.basename(f)); await a.until(p => [...document.querySelectorAll('.shade [role=option]')].some(e => (e.title + e.textContent).replaceAll('\\', '/').includes(p)), f.split('/')[0]).catch(() => 0); await sleep(300)
      const hit = await a.js(p => { const e = [...document.querySelectorAll('.shade [role=option]')].find(e => (e.title + e.textContent).replaceAll('\\', '/').includes(p)); if (!e) return null; const r = e.getBoundingClientRect(); return [r.x + 60, r.y + r.height / 2] }, f.split('/')[0]); if (!hit) { ok(`${first}: found ${f}`, false, (await text('.shade [role=option]')).join(' | ')); await a.key('Escape'); continue }
      await a.click(...hit); let marks = 0; for (let i = 0; i < 90 && !marks; i++) { await sleep(1000); marks = await a.js(() => document.querySelectorAll('.cm-lintRange-error, .cm-lint-marker-error').length) }
      ok(`${first} first, the error of ${f}`, marks > 0, (await text('.status, .note')).join(' | '))
    }
    console.log('     ', (await text('.spots .line')).slice(0, 6).join(' | ')); ok('no file without a project', !(await text('.spots .line')).join().includes('non-project')); await a.shot(path.join(pics, `many-${first}.png`)); ok('nothing complained', !a.problems.length, [...new Set(a.problems)].slice(0, 4).join('\n').slice(0, 900))
  } catch (e) { ok(first, false, e.message.slice(0, 300)); await a.shot(path.join(pics, `many-fail-${first}.png`)) } finally { await a.end(); await sleep(1500) }
}
// What Java kept is broken on purpose: it has to be made anew without a word to the person.
{ const kept = path.join(top, 'data/java'), names = fs.readdirSync(kept), own = names.find(n => n.startsWith('shop-')) ?? (console.log('kept', names.join()), names[0]), tree = path.join(kept, own, 'data/.metadata/.plugins/org.eclipse.core.resources')
  for (const f of fs.readdirSync(tree, { recursive: true })) { const p = path.join(tree, f); if (fs.statSync(p).isFile()) fs.writeFileSync(p, 'broken') }
  const a = await start(exe, path.join(root, 'shop'))
  try {
    await a.until(() => document.querySelectorAll('.tree .row').length > 0); await sleep(300); await settle(a, { maven: settings }); await sleep(800)
    await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => document.querySelector('.shade input')); await a.type('One.java'); await a.until(() => document.querySelector('.shade [role=option]')); await sleep(400); await a.key('Enter')
    let marks = 0; for (let i = 0; i < 90 && !marks; i++) { await sleep(1000); marks = await a.js(() => document.querySelectorAll('.cm-lintRange-error, .cm-lint-marker-error').length) }
    ok('broken notes of Java are made anew', marks > 0, await a.js(() => document.querySelector('.status').textContent)); await a.shot(path.join(pics, 'many-anew.png'))
  } catch (e) { ok('broken notes of Java', false, e.message.slice(0, 300)) } finally { await a.end(); await sleep(1500) } }
for (let i = 0; i < 5; i++) try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); break } catch { await sleep(1000) }
console.log('failed', bad); process.exit(bad ? 1 : 0)
