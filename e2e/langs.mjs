// node e2e/langs.mjs <Lane.exe> <folder for pictures>: servers of other languages (from ../tools/langservers) and what happens with one that does not work.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, start } from './drive.mjs'
const [exe, pics] = process.argv.slice(2), top = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-ws-')), root = path.join(top, '여러 언어'), bin = path.join(top, 'bin')
fs.mkdirSync(root); fs.mkdirSync(bin); fs.writeFileSync(path.join(bin, 'gopls.cmd'), '@echo broken 1>&2\r\n@exit /b 1\r\n')
const put = (f, t) => fs.writeFileSync(path.join(root, f), t)
put('shop.py', 'import os\n\nclass Cart:\n    def total_price(self) -> int:\n        return 1\n\ncart = Cart()\n'); put('app.ts', 'interface User { nickname: string }\nconst user: User = { nickname: "a" }\n'); put('page.css', 'a {\n\n}\n'); put('main.go', 'package main\n\nfunc calculate() {}\n')
process.env.PATH = [path.resolve(import.meta.dirname, '../../tools/langservers/node_modules/.bin'), bin, process.env.PATH].join(';')
let bad = 0; const ok = (n, c, more = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : more) }
const a = await start(exe, root, 9555)
const part = async (n, f) => { if (process.env.ONLY && process.env.ONLY !== n) return; try { await f() } catch (e) { ok(n, false, e.message + '\n' + await a.js(() => document.querySelector('.status').textContent)); await a.shot(path.join(pics, `fail-${n}.png`)); for (let i = 0; i < 3; i++) await a.key('Escape') } }
const long = async (f, ...x) => { for (let i = 0; ; i++) try { return await a.until(f, ...x) } catch (e) { if (i > 1) throw e } }
const open = async (name, server) => { await a.press('.tree .row', name); await a.press('.tree .row', name, 2); await a.until(n => document.querySelector('.tab.on')?.getAttribute('aria-label')?.startsWith(n), name); if (server) await long(s => [...document.querySelectorAll('.status span')].some(e => e.textContent === s), server) }
const end = async t => { await a.press('.paper .cm-content'); await a.key('Control+End'); await a.type(t) }
const offers = t => long(t => document.querySelector('.cm-tooltip-autocomplete')?.textContent.includes(t), t)
await part('python', async () => { await open('shop.py', 'pyright-langserver'); await end('cart.to'); await offers('total_price'); ok('Python: members of an object', true); await a.shot(path.join(pics, 'lane2-python.png')); await sleep(150); await a.key('Enter'); await a.until(() => document.querySelector('.cm-content').textContent.includes('cart.total_price')); await a.type('()\nnothing_here'); await a.key('Escape'); await long(() => document.querySelector('.status').textContent.includes('오류 1')); ok('Python: errors', true)
  await a.press('.cm-line', 'cart.total_price'); await a.key('End'); for (let i = 0; i < 5; i++) await a.key('ArrowLeft'); await a.key('F12'); await a.until(() => document.querySelector('.status').textContent.includes('4 : ')); ok('Python: goes to the definition', true) })
await part('typescript', async () => { await open('app.ts', 'typescript-language-server'); await end('user.nic'); await offers('nickname'); ok('TypeScript: members of a type', true); await a.key('Escape') })
await part('css', async () => { await open('page.css', 'vscode-css-language-server'); await a.press('.cm-line:nth-child(2)'); await a.type('displ'); await offers('display'); ok('CSS: properties', true); await a.key('Escape') })
await part('broken', async () => { await open('main.go', 'gopls 안 됨'); await end('calc'); await offers('calculate'); ok('Go: a broken server is said, names still complete', true); await a.key('Escape') })
ok('no error or warning in the page', !a.problems.length, a.problems.join('\n'))
await a.end(); await sleep(500); try { fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) } catch (e) { console.log('left', top, e.code) } console.log('failed', bad); process.exit(bad ? 1 : 0)
