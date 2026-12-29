// Memory by process with different WebView2 switches, same work each time: project open, controller + JSP + XML looked at, 6 s rest.
import { execFileSync } from 'node:child_process'
import { sleep, start } from './drive.mjs'
const [exe, sample] = process.argv.slice(2), sets = { plain: '', noextra: '--disable-features=msSmartScreenProtection,msWebOOUI,msPdfOOUI,SpareRendererForSitePerProcess,BackForwardCache --disable-extensions --disable-background-networking --disable-component-update', gpuin: '--in-process-gpu', soft: '--disable-gpu', gpumem: '--force-gpu-mem-available-mb=64 --num-raster-threads=1', nocomp: '--disable-gpu-compositing', swoff: '--disable-gpu --disable-software-rasterizer', small: '--js-flags=--lite-mode', heap: '--js-flags="--max-semi-space-size=1 --optimize-for-size"' }
const names = process.argv[4]?.split(',') ?? Object.keys(sets)
for (const n of names) {
  process.env.LANE_ARGS = n.split('+').map(x => sets[x]).join(' '); const a = await start(exe, sample, 9340)
  try {
    await a.until(() => document.querySelectorAll('.tree .row').length > 3); await sleep(500)
    for (const f of ['EgovBBSManageController.java', 'EgovNoticeList.jsp', 'pom.xml']) { await a.key('Shift'); await sleep(60); await a.key('Shift'); await a.until(() => !!document.querySelector('.shade input')); await a.type(f); await a.until(n => [...document.querySelectorAll('.shade [role=option]')].some(e => e.textContent.includes(n)), f); await sleep(150); await a.key('Enter'); await a.until(n => document.querySelector('.tab.on')?.getAttribute('aria-label')?.startsWith(n), f) }
    await sleep(6000); console.log(n.padEnd(14), execFileSync('python', ['e2e/mem.py', String(a.child.pid)], { encoding: 'utf8' }).trim(), a.problems.length ? a.problems : '')
  } catch (e) { console.log(n, e.message) }
  await a.end()
}
