// node e2e/first.mjs <Lane.exe> <folder for pictures>: the first window without a folder, dark.
import path from 'node:path'
import { sleep, start } from './drive.mjs'
const a = await start(process.argv[2], '', 9342); await a.until(() => !!document.querySelector('.rb'))
await a.menu('Window', 'Appearance: 어두운 화면'); await sleep(5500)
await a.shot(path.join(process.argv[3], 'lane2-first-dark.png'))
console.log(await a.js(() => ({ theme: document.documentElement.dataset.theme, menu: [...document.querySelectorAll('.rb')].map(b => b.textContent + (b.disabled ? ' (off)' : '')), left: document.querySelector('.left').textContent })), 'problems', a.problems)
await a.end()
