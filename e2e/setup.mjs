// node e2e/setup.mjs <Lane.exe> <folder for pictures>: workspace, new project, folder, settings, tools, team, speed in the real window. Everything it makes lies in a folder of its own under the temp folder.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, start } from './drive.mjs'
const [exe, pictures] = process.argv.slice(2), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-setup-')), space = path.join(tmp, 'space'), done = [], failed = []
process.env.LANE_DATA = path.join(tmp, 'data')
fs.mkdirSync(path.join(space, 'docs'), { recursive: true }); fs.writeFileSync(path.join(space, 'docs', 'plan.md'), '# plan\n'); fs.mkdirSync(path.join(space, 'app', 'src'), { recursive: true }); fs.writeFileSync(path.join(space, 'app', 'src', 'A.java'), 'class A {\n\tint a;\n\tint b;\n}\n'); fs.writeFileSync(path.join(space, 'app', '.env.sample'), 'A=1\n'); fs.mkdirSync(path.join(space, 'app', 'node_modules', 'x'), { recursive: true }); fs.writeFileSync(path.join(space, 'app', 'node_modules', 'x', 'deep.js'), 'needle\n')
const listed = d => fs.readdirSync(d, { recursive: true }).sort().join('|'), before = listed(path.join(space, 'app'))
const a = await start(exe, '')
const step = async (id, run) => { try { await run(); done.push(id); console.log('ok  ', id) } catch (e) { failed.push(id); console.log('FAIL', id, e.message); await a.shot(path.join(pictures, `setup-fail-${failed.length}.png`)).catch(() => undefined) } }
const is = (yes, what) => { if (!yes) throw Error(what) }
const set = (label, value) => a.until((label, value) => { const e = [...document.querySelectorAll(`[aria-label="${label}"]`)].at(-1); if (!e) return false; e.focus(); if (e.tagName === 'SELECT') { e.value = value; e.dispatchEvent(new Event('change', { bubbles: true })) } else { e.select(); document.execCommand('insertText', false, value); e.dispatchEvent(new Event('change', { bubbles: true })) } return true }, label, value)
const shown = (css, text = '') => a.until((css, text) => [...document.querySelectorAll(css)].some(e => e.offsetParent !== null && e.textContent.includes(text)), css, text)
const gone = css => a.until(css => !document.querySelector(css), css)
const wide = async () => is(await a.js(() => [...document.querySelectorAll('.su-frame .field')].every(f => f.getBoundingClientRect().width > 90)), 'a field is squeezed')
const title = t => shown('.su-frame h2', t), shot = n => a.shot(path.join(pictures, `setup-${n}.png`)), read = f => a.js(f)
/** Nothing may stick out of its window. */
const fits = async () => { const bad = await read(() => { const b = document.querySelector('.su-frame:last-of-type')?.getBoundingClientRect(); return !b ? 'no window' : b.width > innerWidth || b.bottom > innerHeight || [...document.querySelectorAll('.su-frame .su-body, .su-frame .su-main')].some(e => e.scrollWidth > e.clientWidth + 1) ? 'sticks out' : '' }); is(!bad, bad) }

await step('Launcher: comes first, 760 wide, one mode, default off', async () => {
  await title('Select a directory as workspace'); await a.until(() => !!document.querySelector('[aria-label=Workspace]').value); await fits(); await shot('launcher')
  const s = await read(() => ({ w: document.querySelector('.su-frame').offsetWidth, mode: document.querySelector('.su-choices input:checked').value, tick: document.querySelector('.su-tick input').checked, at: document.querySelector('[aria-label=Workspace]').value }))
  is(s.w === 760 && s.mode === 'lite' && !s.tick && fs.existsSync(s.at), JSON.stringify(s))
})
await step('Launcher: opens a workspace and asks for its projects', async () => { await set('Workspace', space); await a.press('.su-frame .button', 'Launch'); await title('폴더 또는 프로젝트 열기'); await shown('.su-list td', 'app'); await fits(); await shot('folder'); await wide() })
await step('OpenFolder: opens app and leaves the folder as it was', async () => { await a.press('.su-buttons .button', '열기'); await gone('.su-frame'); await shown('.left', 'app'); await sleep(500); is(listed(path.join(space, 'app')) === before, 'files were added') })
await step('OpenFolder: names with a dot are shown or not', async () => {
  await shown('.left', '.env.sample').catch(async () => { await a.press('.left .name', 'app'); await shown('.left', '.env.sample') })
  await a.menu('File', '폴더 또는 프로젝트 열기…'); await shown('.su-list td', 'docs'); await a.press('.su-body > .su-tick', '점으로'); await a.press('.su-buttons .button', '열기'); await gone('.su-frame'); await a.until(() => !document.querySelector('.left').textContent.includes('.env.sample'))
})
await step('Preferences: keys of VS Code reach the editor', async () => {
  await a.press('.left .name', 'src').catch(() => undefined); await a.press('.left .name', 'A.java'); await a.press('.cm-line', 'int a;')
  await a.key('Control+Comma'); await title('Preferences'); await fits(); await a.press('.su-choice', 'VS Code'); await shot('preferences'); await a.press('.su-buttons .button', 'Apply and Close'); await gone('.su-frame')
  await a.press('.cm-line', 'int a;'); await a.key('Control+Shift+KeyK'); await a.until(() => !document.querySelector('.cm-content').textContent.includes('int a;'))
  await a.key('Shift+Alt+ArrowDown'); await a.until(() => document.querySelector('.cm-content').textContent.split('int b;').length === 3)
  await a.key('Control+KeyZ'); await a.key('Control+KeyZ'); await a.until(() => document.querySelector('.cm-content').textContent.includes('int a;'))
})
await step('Preferences: pages of the tree have no scroll to the side', async () => { await a.menu('Window', 'Preferences'); for (const p of ['Appearance', 'Editors', 'Java', 'Python', 'eGovFrame', 'Maven', 'Server', 'Git', 'SVN']) { await a.press('.su-leaf', p); await sleep(60); await fits() } await a.press('.su-leaf', 'Keys'); await a.press('.su-buttons .button', 'Restore Defaults'); await a.press('.su-buttons .button', 'Apply and Close'); await gone('.su-frame') })
await step('NewProject: Python with Git is made, opened and runs', async () => {
  await a.menu('File', 'New Project…'); await title('새 프로젝트'); await fits(); await shot('new-1'); await a.press('.su-choice', 'Python'); await a.press('.su-buttons .button', 'Next >'); await set('Project name', 'py-app'); await set('위치', path.join(space, 'py-app')); await fits(); await shot('new-2'); await a.press('.su-buttons .button', 'Next >'); await shown('.su-sum dd', 'py-app'); await shot('new-3'); await a.press('.su-buttons .button', 'Finish')
  await shown('.dialog', '프로젝트를 만들었습니다'); await a.press('.dialog .button', '확인'); await shown('.left', 'main.py'); is(fs.existsSync(path.join(space, 'py-app', '.git')), 'no Git'); is(execFileSync('python', ['-X', 'utf8', path.join(space, 'py-app', 'main.py')], { encoding: 'utf8' }).includes('py-app'), 'does not run')
})
await step('NewProject: does not write over it', async () => { await a.menu('File', 'New Project…'); await a.press('.su-choice', 'Python'); await a.press('.su-buttons .button', 'Next >'); await set('위치', path.join(space, 'py-app')); await a.press('.su-buttons .button', 'Next >'); await a.press('.su-buttons .button', 'Finish'); await shown('.su-why', '덮어쓰지 않습니다'); await a.press('.su-buttons .button', 'Cancel'); await gone('.su-frame') })
await step('Plugins: real tools, one switched off and brought back', async () => {
  await a.menu('Help', '플러그인 관리…'); await shown('.su-item', 'Lombok'); await fits(); await shot('plugins'); await wide(); await a.press('[aria-label="Lombok 끄기"]'); await shown('.su-item', '꺼짐'); await a.press('.su-tabs .vtab', '되돌리기'); await shown('.su-item', 'Lombok 끄기 전'); await shot('plugins-back'); const t0 = Date.now(); await a.press('.su-item .button', '되돌리기'); await sleep(50); await a.until(() => !document.querySelector('.su-frame.busy')); console.log('      brought back in', Date.now() - t0, 'ms'); await a.press('.su-tabs .vtab', '설치됨'); await a.until(() => !!document.querySelector('[aria-label="Lombok 끄기"]')); await a.press('.su-buttons .button', 'Close'); await gone('.su-frame')
})
await step('TeamSetup: writes a file and finds a difference', async () => {
  await a.menu('Help', '팀 설정 적용…'); await shown('.su-list', '읽지 못했습니다'); await a.press('.su-left .button, .su-buttons .button', '현재 설정을 팀 파일로 저장'); await shown('.su-table td', '파일 인코딩'); await fits(); await shot('team')
  const f = path.join(space, 'py-app', '.team', 'lane-settings.json'), o = JSON.parse(fs.readFileSync(f, 'utf8')); fs.writeFileSync(f, JSON.stringify({ ...o, encoding: 'EUC-KR' })); await a.press('.su-row .button', '다시 읽기'); await shown('.su-buttons .main', '다른 항목 1개 적용'); await a.press('.su-buttons .main'); await gone('.su-frame'); is(fs.readdirSync(path.join(tmp, 'data', 'backup', 'settings')).length === 1, 'no backup')
})
await step('Performance: measures', async () => { await a.menu('Window', '성능 관리'); await shown('.su-cell', '측정 전'); await a.press('.su-page .button', '측정 시작'); await a.until(() => / MB|GB/.test(document.querySelectorAll('.su-cell b')[1].textContent)); await shot('performance'); const [java, heap] = await read(() => [document.querySelector('.su-table td:last-child').textContent, document.querySelectorAll('.su-cell b')[2].textContent]); is(!/^\d/.test(heap) || parseFloat(java) >= parseFloat(heap), `Java ${java}, heap ${heap}`); console.log('     ', await read(() => [...document.querySelectorAll('.su-cell')].map(c => c.innerText.replace(/\n/g, ' ')).join(' | '))) })
await step('Welcome: files, projects and four ways to begin', async () => {
  // Only a file that was changed here stands there.
  await a.press('.tab', 'A.java').catch(async () => { await a.press('.left .name', 'A.java') }); await a.press('.cm-line', 'int a;'); await a.key('End'); await a.type(' '); await a.key('Control+KeyS'); await sleep(600)
  await a.menu('Help', 'Welcome'); await shown('.su-card', 'A.java'); await a.until(() => [...document.querySelectorAll('.su-line')].some(l => l.textContent.includes('Python, Git'))); is(await read(() => document.querySelector('.su-welcome').scrollWidth <= document.querySelector('.su-welcome').clientWidth), 'sticks out'); await shot('welcome') })
await step('narrow and dark', async () => { await a.menu('Window', 'Appearance: 어두운 화면'); await a.cdp('Emulation.setDeviceMetricsOverride', { width: 760, height: 480, deviceScaleFactor: 1, mobile: false }); await shot('welcome-narrow'); await a.key('Control+Comma'); await title('Preferences'); await fits(); await shot('preferences-narrow'); await a.press('.su-buttons .button', 'Cancel') })
console.log(`${done.length} ok, ${failed.length} failed; problems:`, a.problems)
await a.end(); await sleep(300)
try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }) } catch (e) { console.log('left behind:', tmp, e.message) }
process.exit(failed.length || a.problems.length ? 1 : 0)
