// Sessions in the real window, with a made-up Claude Code: `node e2e/agents.mjs <Lane.exe>`. The real one is never started, so no account is used.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sleep, start } from './drive.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-agents-')), shop = path.join(dir, 'shop'), file = path.join(shop, 'Board.java')
fs.mkdirSync(shop); fs.writeFileSync(file, 'class Board {\n  int a = 1;\n  int b = 2;\n}\n')
// Calls its hooks through a shell, as the real one does, and waits for one key when it asks.
fs.writeFileSync(path.join(dir, 'fake.js'), `
const fs = require('fs'), { spawnSync } = require('child_process'), a = process.argv.slice(2)
if (a[0] === '--version') { console.log('9.9.9 (made up)'); process.exit() }
if (a[0] === 'auth') { console.log('{"loggedIn":true,"subscriptionType":"test"}'); process.exit() }
const s = JSON.parse(fs.readFileSync(a[a.indexOf('--settings') + 1], 'utf8')), f = process.cwd() + '\\\\Board.java'
const call = (c, v) => spawnSync(c, { shell: true, input: JSON.stringify(v), windowsHide: true }), hook = (e, v = {}) => call(s.hooks[e][0].hooks[0].command, v)
const edit = { tool_name: 'Edit', tool_input: { file_path: f, old_string: 'a = 1', new_string: 'a = 7' } }, bash = { tool_name: 'Bash', tool_input: { command: 'mvn -q test' } }
let asking = false, said = ''
process.stdin.setRawMode(true); process.stdin.setEncoding('utf8')
hook('SessionStart'); console.log('made-up agent ready')
process.stdin.on('data', d => {
  if (asking) { if (d === '1') { asking = false; fs.appendFileSync('allowed.txt', 'x'); hook('PostToolUse', bash); hook('Stop'); console.log('DONE') } else if (d === '\\x1b') { asking = false; fs.appendFileSync('refused.txt', 'x'); console.log('REFUSED') } return }
  said += d
  if (!said.endsWith('\\r')) return
  fs.writeFileSync('said.txt', said); said = ''
  hook('UserPromptSubmit'); call(s.statusLine.command, { rate_limits: { five_hour: { used_percentage: 61, resets_at: Math.round(Date.now() / 1000) + 3600 } } })
  hook('PreToolUse', edit); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('a = 1', 'a = 7')); hook('PostToolUse', edit)
  hook('PreToolUse', bash); asking = true; hook('PermissionRequest', bash)
})`)
fs.writeFileSync(path.join(dir, 'claude.cmd'), `@"${process.execPath}" "%~dp0fake.js" %*\r\n`)
process.env.LANE_CLAUDE = path.join(dir, 'claude.cmd'); process.env.LANE_DATA = path.join(dir, 'data')
spawnSync('git', ['init', '-q'], { cwd: shop })

const w = await start(process.argv[2] ?? 'target/release/lane.exe', shop)
const shows = (css, text) => w.until((c, t) => [...document.querySelectorAll(c)].some(e => e.getClientRects().length && e.textContent.includes(t)), css, text)
const there = async f => { for (let i = 0; i < 200; i++) { if (fs.existsSync(path.join(shop, f))) return; await sleep(50) } throw Error('no ' + f) }
try {
  await w.until(() => document.querySelector('.tree .row'))
  await w.press('.tree .row', 'Board.java', 2); await shows('.cm-content', 'int a')
  await w.menu('Agent', '새 세션…'); await w.press('.ag-dialog .button.main', '세션 열기')
  await shows('.ag-cell', 'Claude 1'); await shows('.ag-cell', 'made-up agent ready'); console.log('ok a session starts and is on screen')
  await w.menu('Agent', '지금 파일을 세션에 보내기'); await shows('.ag-side', 'Claude 1'); await shows('.ag-with', 'Board')
  await w.press('.ag-say textarea'); await w.type('바꿔 줘'); await w.until(() => !document.querySelector('.ag-say .button.main').disabled); await w.press('.ag-say .button.main')
  await shows('.ag-ask', 'mvn -q test'); assert.match(fs.readFileSync(path.join(shop, 'said.txt'), 'utf8'), /바꿔 줘[\s\S]*Board\.java:1/); console.log('ok the text arrives with the file, and the question is shown')
  assert.equal(fs.existsSync(path.join(shop, 'allowed.txt')), false)
  await shows('.ag-usages', '61%'); await shows('.ag-hunk', 'Claude 1 세션이 바꾼 부분 1 / 1'); console.log('ok the use of the limit and the changed lines')
  await w.press('.ag-hunk .button', '되돌리기'); await w.until(() => !document.querySelector('.ag-hunk')); await sleep(300); assert.match(fs.readFileSync(file, 'utf8'), /a = 1/)
  await w.press('button', '확인'); await shows('.ag-attention', '명령 실행 허용'); assert.equal(await w.js(() => [...document.querySelectorAll('.ag-attention button')].some(b => /허용|거절/.test(b.textContent))), false)
  await w.press('.ag-attention .button', '가서 보기'); await w.press('.ag-ask .button', '이번만 허용'); await there('allowed.txt'); await shows('.ag-side .ag-state', '완료')
  assert.equal(fs.readFileSync(path.join(shop, 'allowed.txt'), 'utf8'), 'x'); console.log('ok allowed exactly once')
  await w.press('.ag-say textarea'); await w.type('다시'); await w.until(() => !document.querySelector('.ag-say .button.main').disabled); await w.press('.ag-say .button.main'); await shows('.ag-ask', 'mvn -q test'); await w.press('.ag-ask .button', '거절'); await there('refused.txt'); console.log('ok refused')
  for (const [line, text] of [['세션 나눠 보기', '4칸'], ['워크플로 시작…', '새 흐름'], ['진행 중인 흐름', '흐름 고르기'], ['대화방', '새 대화방']]) { await w.menu('Agent', line); await shows('.ag-page button', text) }
  await w.menu('Agent', '계정과 사용량'); await shows('.ag-dialog', '61%'); await w.press('.ag-dialog .button.main', '닫기'); console.log('ok every line of the menu')
  assert.deepEqual(w.problems, [])
} catch (e) { await w.shot(path.join(process.argv[3] ?? os.tmpdir(), 'lane2-agents-fail.png')); console.log('STATE', JSON.stringify(await w.js(() => [document.querySelector('.ag-say textarea')?.value, document.querySelector('.ag-say .button.main')?.disabled, document.activeElement?.className])), fs.existsSync(path.join(shop, 'said.txt')) && fs.readFileSync(path.join(shop, 'said.txt'), 'utf8')); console.log('PAGE', JSON.stringify(await w.js(() => [...document.querySelectorAll('.ag-cell, .ag-side, .note, .notes')].map(x => x.innerText.slice(0, 900)))), w.problems.join(' | ')); throw e } finally { await w.end(); try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }) } catch { /* a shell lets go later */ } }
