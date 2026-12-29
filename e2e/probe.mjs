import { start, sleep } from './drive.mjs'
const a = await start(process.argv[2], process.argv[3], 9341); await a.until(() => document.querySelectorAll('.tree .row').length > 3)
const inv = (c, p) => a.js((c, p) => window.__TAURI_INTERNALS__.invoke(c, p).catch(e => 'ERR ' + e), c, p), root = process.argv[3]
const jsp = (await inv('find_files', { root, text: 'EgovNoticeList.jsp', max: 5 })); console.log(jsp)
for (const line of [1, 10, 60]) console.log(line, (await inv('steps', { root, path: jsp[0].path, line })).map?.(s => s.kind + ':' + s.label))
const j = (await inv('endpoints', { root })); let none = 0; for (const e of j) { const s = await inv('steps', { root, path: e.path, line: e.line }); const v = s.find(x => x.kind === 'view'); if (v) { const b = await inv('steps', { root, path: v.path, line: 1 }); if (!b.length) { none++; console.log('no way back', v.path.slice(root.length), v.line) } } } console.log('views without a way back', none, 'of', j.length)
await a.end()
