// Starts the real Lane.exe and drives its real window through the WebView2 debugging port with real input events. Uses its own data folder and closes only what it started.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
export const sleep = ms => new Promise(r => setTimeout(r, ms))
const KEYS = { Enter: 13, Escape: 27, Shift: 16, Control: 17, Alt: 18, Tab: 9, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, Comma: 188, Backquote: 192, End: 35, Backspace: 8, Delete: 46, F5: 116 }
/** A port of its own: two tests at once must never drive the same window. */
const freePort = () => new Promise((r, j) => { const s = net.createServer().on('error', j).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
export async function start(exe, folder) {
  const port = await freePort()
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-e2e-')), t0 = performance.now()
  const child = spawn(exe, folder ? [folder] : [], { env: { ...process.env, WEBVIEW2_USER_DATA_FOLDER: data, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} ${process.env.LANE_ARGS ?? ""}` } })
  let exit = null; child.on('exit', c => exit = c)
  let page; while (!page) { if (performance.now() - t0 > 20000) throw Error('no window'); try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(p => p.type === 'page' && p.url.includes('tauri')) } catch { /* not up yet */ } await sleep(30) }
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  let id = 0; const wait = new Map(), problems = []
  ws.onclose = () => { for (const [, j] of wait.values()) j(Error('the window is gone')); wait.clear() }
  ws.onmessage = m => { const d = JSON.parse(m.data)
    if (d.id) { const [r, j] = wait.get(d.id); wait.delete(d.id); d.error ? j(Error(d.error.message)) : r(d.result) }
    if (d.method === 'Runtime.exceptionThrown') problems.push(d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text)
    if (d.method === 'Log.entryAdded' && ['error', 'warning'].includes(d.params.entry.level)) problems.push(d.params.entry.text)
    // Tauri says this when a test reloads the page while an answer is under way; Lane itself never reloads.
    if (process.env.SAY && d.method === 'Runtime.consoleAPICalled') console.log('PAGE', ...d.params.args.map(a => a.value ?? a.description)); if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(d.params.type)) { const t = d.params.args.map(a => a.value ?? a.description).join(' '); if (!t.startsWith("[TAURI] Couldn't find callback id")) problems.push(t) } }
  const cdp = (method, params = {}) => new Promise((r, j) => { wait.set(++id, [r, j]); ws.send(JSON.stringify({ id, method, params })) })
  await cdp('Runtime.enable'); await cdp('Log.enable'); await cdp('Page.enable')
  /** LANE_UI=<folder of a built ui> shows those screens instead of the ones inside the program. */
  const ui = process.env.LANE_UI
  if (ui) {
    const kinds = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' }
    ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.method !== 'Fetch.requestPaused') return
      const p = decodeURIComponent(new URL(d.params.request.url).pathname), f = path.join(ui, p === '/' ? 'index.html' : p), requestId = d.params.requestId
      void (fs.existsSync(f) ? cdp('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: kinds[path.extname(f)] ?? 'application/octet-stream' }], body: fs.readFileSync(f).toString('base64') }) : cdp('Fetch.continueRequest', { requestId })).catch(() => {}) })
    await cdp('Fetch.enable', { patterns: [{ urlPattern: 'http://tauri.localhost/*' }] }); await cdp('Page.reload', { ignoreCache: true }); await sleep(800); problems.length = 0
  }
  const js = async (f, ...a) => { const r = await cdp('Runtime.evaluate', { expression: `Promise.resolve((${f})(...${JSON.stringify(a)})).then(r => r instanceof Node ? true : r)`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value }
  const until = async (f, ...a) => { for (let i = 0; i < 250; i++) { const v = await js(f, ...a); if (v) return v; await sleep(40) } throw Error('timed out: ' + f + ' ' + JSON.stringify(a)) }
  const MOD = { Alt: 1, Control: 2, Shift: 8 }
  const key = async chord => { // "Control+Shift+KeyF", "Enter"
    const parts = chord.split('+'), last = parts.pop(); let mod = 0
    const ev = (type, code, m, text) => { const k = code.startsWith('Key') ? (m & 8 ? code[3] : code[3].toLowerCase()) : code.startsWith('Digit') ? code[5] : code; return cdp('Input.dispatchKeyEvent', { type, code: code === 'Shift' ? 'ShiftLeft' : code === 'Control' ? 'ControlLeft' : code === 'Alt' ? 'AltLeft' : code, key: k, windowsVirtualKeyCode: KEYS[code] ?? (/^F\d+$/.test(code) ? 111 + Number(code.slice(1)) : undefined) ?? (code.startsWith('Key') ? code.charCodeAt(3) : code.charCodeAt(5)), modifiers: m, ...(text ? { text } : {}) }) }
    for (const p of parts) { mod |= MOD[p]; await ev('rawKeyDown', p, mod) }
    const m = mod | (MOD[last] ?? 0); await ev(last === 'Enter' ? 'keyDown' : 'rawKeyDown', last, m, last === 'Enter' && !mod ? '\r' : undefined); await ev('keyUp', last, mod)
    for (const p of parts.reverse()) { mod &= ~MOD[p]; await ev('keyUp', p, mod) }
  }
  const type = text => cdp('Input.insertText', { text })
  const click = async (x, y, n = 1, button = 'left') => { for (let i = 1; i <= n; i++) for (const t of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type: t, x, y, button, clickCount: i }) }
  const at = (css, text) => until((css, text) => { const e = [...document.querySelectorAll(css)].find(e => e.offsetParent !== null && (!text || e.textContent.trim().includes(text))); if (!e) return null; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }, css, text)
  const press = async (css, text, n, b) => click(...await at(css, text), n, b)
  /** One line of a menu at the top, as a person takes it. */
  const menu = async (name, line) => { await press('.menu', name); await until(line => [...document.querySelectorAll('.mitem .name')].some(e => e.textContent === line), line); await click(...await until(line => { const r = [...document.querySelectorAll('.mitem')].find(e => e.querySelector('.name').textContent === line).getBoundingClientRect(); return [r.x + 40, r.y + r.height / 2] }, line)) }
  const shot = async f => fs.writeFileSync(f, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  const end = async () => { ws.close(); if (exit === null) child.kill(); await sleep(700); try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch { /* WebView2 lets go later */ } }
  return { child, cdp, js, until, key, type, press, menu, click, at, shot, end, problems, exited: () => exit, startMs: performance.now() - t0 }
}
/** Settings a person would make once, before anything starts Maven: the page is read again with them. */
export async function settle(a, change) { await a.js(c => { const s = JSON.parse(localStorage.getItem('lane') ?? '{}'); s.settings = { ...s.settings, ...c }; localStorage.setItem('lane', JSON.stringify(s)) }, change); await a.cdp('Page.reload', { ignoreCache: true }); await sleep(800); await a.until(() => document.querySelectorAll('.tree .row').length > 2); if (!(await a.js(() => localStorage.getItem('lane'))).includes(JSON.stringify(Object.values(change).find(v => typeof v === 'string')))) { await a.end(); throw Error('the settings were not kept') } a.problems.length = 0 }
