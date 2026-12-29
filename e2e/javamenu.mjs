// node e2e/javamenu.mjs <Lane.exe> <folder for pictures>: the Java lines of the menus, each judged by the files it leaves behind.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, start } from './drive.mjs'
const [exe, pics] = process.argv.slice(2), lab = path.resolve(import.meta.dirname, '..')
if (!fs.existsSync(path.join(path.dirname(path.resolve(exe)), 'runtime'))) process.env.LANE_RUNTIME = path.join(lab, 'runtime')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-jm-')), home = path.join(process.env.USERPROFILE, '.m2'), had = fs.existsSync(home)
process.env.LANE_DATA = root + '-data'
const put = (f, t) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), t) }, read = f => fs.readFileSync(path.join(root, f), 'utf8')
put('src/shop/Item.java', 'package shop;\n\npublic class Item {\n\tprivate String title;\n\tprivate int price;\n\n\tpublic int sum(int a, int b) {\n\t\tint total = a * 2;\n\t\ttotal += b;\n\t\treturn total;\n\t}\n}\n')
put('src/shop/web/Page.java', 'package shop.web;\n\nimport shop.Item;\n\npublic class Page {\n\tItem item = new Item();\n}\n')
const a = await start(exe, root); let bad = 0; const ok = (n, c, more = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : more) }
const long = async (f, ...x) => { for (let i = 0; ; i++) try { return await a.until(f, ...x) } catch (e) { if (i > 2) throw e } }, notes = () => a.js(() => (globalThis.told_ ?? []).splice(0).join(' | '))
const only = process.env.ONLY, part = async (n, f) => { if (only && !only.split(',').includes(n)) return; try { await f() } catch (e) { ok(n, false, e.message + ' ' + await notes()); await a.shot(path.join(pics, `lane2-fail-${n.replace(' ', '')}.png`)); await a.key('Escape') } }
const open = async n => { await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => document.querySelector('.shade input')); await a.type(n); await a.until(n => [...document.querySelectorAll('.shade [role=option]')].some(e => e.textContent.includes(n.replace(/\.java$/, ''))), n); await sleep(200); await a.key('Enter'); await a.until(n => document.querySelector('.tab.on')?.textContent.includes(n), n) }
const save = async () => { await a.key('Control+KeyS'); await a.until(() => !document.querySelector('.tab.dirty')) }
await a.until(() => document.querySelectorAll('.tree .row').length)
await a.js(() => { globalThis.told_ = []; new MutationObserver(all => { for (const m of all) for (const n of m.addedNodes) if (n.classList?.contains('note')) told_.push(n.textContent) }).observe(document.body, { childList: true, subtree: true }) })
await part('accessors', async () => {
  await open('Item.java'); await long(() => document.querySelectorAll('.otree .fieldmark').length === 2); await a.press('.cm-line', 'private int price')
  await a.menu('Source', 'Generate Getters and Setters…'); await long(() => document.querySelectorAll('.somelist input').length === 2); await a.press('.dialog .button', '만들기'); await a.until(() => document.querySelector('.cm-content').textContent.includes('setPrice(int price)')); await save()
  const t = read('src/shop/Item.java'); ok('Generate Getters and Setters…', ['getTitle()', 'setTitle(String title)', 'getPrice()', 'setPrice(int price)'].every(x => t.split(x).length === 2), t)
})
await part('extract', async () => {
  await a.press('.cm-line', 'int total = a * 2'); await a.key('Home'); await a.key('Shift+ArrowDown'); await a.key('Shift+ArrowDown'); await a.key('Alt+Shift+KeyM'); await long(() => document.querySelector('.rf-box input')?.value.length > 3); await a.key('Control+KeyA'); await a.type('twice'); await long(() => !document.querySelector('.rf-foot .button.main').disabled); await a.press('.rf-foot .button.main')
  await long(() => (document.querySelector('.cm-content').textContent.match(/twice\(/g) ?? []).length === 2); await save(); const t = read('src/shop/Item.java'); ok('Extract Method…', /return twice\(a, b\);|total = twice\(a, b\);/.test(t) && !t.includes('getTotal'), t); ok('the count of what is picked is never below zero', !/-\d+자/.test(await a.js(() => document.querySelector('.status').textContent)))
})
await part('open type', async () => { await a.key('Control+Shift+KeyT'); await a.until(() => document.querySelector('.shade input')); await a.type('Page'); await a.until(() => document.querySelector('.shade [role=option]')); await sleep(600); await a.key('Enter'); await long(() => document.querySelector('.popup') || document.querySelector('.tab.on')?.textContent.includes('Page')); if (await a.js(() => !!document.querySelector('.popup'))) { ok('own classes first', (await a.js(() => document.querySelector('.pitem').textContent)).includes('shop.web')); await a.key('Enter') } await a.until(() => document.querySelector('.tab.on')?.textContent.includes('Page.java')); ok('Open Type…', true) })
await part('move', async () => {
  await open('Item.java'); await a.key('Alt+Shift+KeyV'); await long(() => document.querySelector('.popup')); await a.press('.pitem', 'shop.web'); await a.until(() => document.querySelector('.notes')?.textContent.includes('옮기고')); await sleep(400)
  ok('Move…', fs.existsSync(path.join(root, 'src/shop/web/Item.java')) && !fs.existsSync(path.join(root, 'src/shop/Item.java')) && read('src/shop/web/Item.java').startsWith('package shop.web;'), await notes())
  ok('the tab follows', await a.js(() => /web.Item\.java/.test(document.querySelector('.tab.on').title)), await a.js(() => document.querySelector('.status').textContent))
})
await part('clean', async () => { if (await a.js(() => !!document.querySelector('.tab.dirty'))) await save().catch(() => 0); await a.menu('Project', 'Clean…'); if (await a.js(() => !!document.querySelector('.dialog'))) await a.press('.dialog .button', '저장'); await long(() => document.querySelector('.notes')?.textContent.includes('다시 컴파일했습니다. 오류가 없습니다.')); ok('Clean…, and what was moved still compiles', true) })
await part('switch', async () => { const on = () => a.js(() => JSON.parse(localStorage.getItem('lane')).settings.auto); await a.menu('Project', 'Build Automatically'); await sleep(100); const x = await on(); await a.menu('Project', 'Build Automatically'); await sleep(100); ok('Build Automatically', x === false && await on() === true) })
await part('windows', async () => {
  await a.menu('Project', 'Properties'); await a.until(() => document.querySelector('.facts')); ok('Properties', (await a.js(() => document.querySelector('.facts').textContent)).includes(root)); await a.key('Escape')
  await a.menu('Help', 'About'); await a.until(() => document.querySelector('.facts')); ok('About', (await a.js(() => document.querySelector('.facts').textContent)).includes('2.0.0')); await a.key('Escape')
  await a.menu('Help', 'Welcome'); await a.until(() => document.querySelector('.su-welcome')?.offsetParent); ok('Welcome hides the panels', await a.js(() => ['.left', '.outline', '.bottom'].every(s => !document.querySelector(s).offsetParent))); await a.shot(path.join(pics, 'lane2-welcome.png')); await a.press('.rb', '프로젝트'); ok('and the project comes back', await a.js(() => !!document.querySelector('.tree').offsetParent))
})
ok('no errors on the page', !a.problems.length, a.problems.join(' | ').slice(0, 600)); ok('nothing written to the folder of the person', fs.existsSync(home) === had)
await a.end(); for (const d of [root, root + '-data']) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }) } catch { console.log('      left behind', d) }
console.log('failed', bad); process.exit(bad ? 1 : 0)
