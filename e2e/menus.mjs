// node e2e/menus.mjs <Lane.exe> <folder for pictures>: the top line and the rail against the mockup, in the real window.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, start } from './drive.mjs'
const [exe, pics] = process.argv.slice(2), src = fs.readFileSync(path.join(import.meta.dirname, '../ui/src/menubar.ts'), 'utf8')
const MENUS = Function('return ' + src.match(/MENUS[^=]*= (\[[\s\S]*?\n\])/)[1])()
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-menus-')); fs.writeFileSync(path.join(root, 'A.java'), 'class A {}\n')
const a = await start(exe, root); let bad = 0; const ok = (n, c, more = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : more) }
try {
  await a.until(() => document.querySelectorAll('.tree .row').length)
  const w = await a.js(() => { const r = s => document.querySelector(s).getBoundingClientRect(); return { inner: innerWidth, end: r('.everywhere').right, buttons: r('.winbuttons').left, over: document.querySelector('.top').scrollWidth > document.querySelector('.top').clientWidth } })
  ok('the top line fits', !w.over && w.end <= w.buttons, JSON.stringify(w))
  const lack = []
  for (const [name, lines] of MENUS) {
    await a.press('.menu', name)
    const shown = await a.js(() => [...document.querySelectorAll('.mitem .name')].map(e => e.textContent)), want = lines.filter(Boolean).map(l => l[0])
    lack.push(...want.filter(l => !shown.includes(l)).map(l => name + ' > ' + l))
    ok(name + ' keeps the order', shown.join() === want.filter(l => shown.includes(l)).join())
    if (name === 'Run') await a.shot(path.join(pics, 'lane2-menu.png'))
    await a.press('.menu', name)
  }
  const rail = await a.js(() => [...document.querySelectorAll('.rail .rb')].map(b => b.textContent)), wants = ['프로젝트', 'Debug', '형상관리', 'Database', '에이전트', '워크플로', '대화방', '노트', '플러그인', '설정']
  lack.push(...wants.filter(x => !rail.includes(x)).map(x => '왼쪽 > ' + x)); ok('nothing on the left that the mockup lacks', rail.every(x => wants.includes(x)), rail.join())
  ok('everything of the mockup is there', !lack.length, lack.length + ': ' + lack.join(', '))
  await sleep(200); ok('no errors on the page', !a.problems.length, a.problems.join(' | '))
} catch (e) { ok('runs to the end', false, e.message) }
await a.end(); fs.rmSync(root, { recursive: true, force: true }); console.log('failed', bad); process.exit(bad ? 1 : 0)
