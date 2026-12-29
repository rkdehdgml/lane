import { start, sleep } from './drive.mjs'
const [exe, folder, out] = process.argv.slice(2), a = await start(exe, folder)
await sleep(1500); console.log(await a.js(() => document.getElementById('app').outerHTML.replace(/<svg.*?<\/svg>/gs, '◆').slice(0, 5000))); await a.shot(out); console.log('problems', a.problems, Math.round(a.startMs)); await a.end()
