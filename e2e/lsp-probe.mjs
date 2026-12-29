// node e2e/lsp-probe.mjs <server.cmd> <languageId> <text percent-encoded, @@ at the cursor>: what a language server answers for completion.
import { spawn } from 'node:child_process'
const [cmd, lang, t] = process.argv.slice(2), text = decodeURIComponent(t), i = text.indexOf('@@'), p = spawn(cmd, ['--stdio'], { shell: true }), before = text.slice(0, i).split('\n')
let b = Buffer.alloc(0); const wait = new Map(); let id = 0
const send = m => { const s = JSON.stringify({ jsonrpc: '2.0', ...m }); p.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`) }
const ask = (method, params) => new Promise(r => { wait.set(++id, r); send({ id, method, params }) })
p.stdout.on('data', d => { b = Buffer.concat([b, d]); for (;;) { const m = /Content-Length: (\d+)\r\n\r\n/.exec(b.toString('latin1')); if (!m) return; const at = m.index + m[0].length, n = +m[1]; if (b.length < at + n) return; const j = JSON.parse(b.subarray(at, at + n)); b = b.subarray(at + n); if (j.method) { console.log('<', j.method); if (j.id !== undefined) send({ id: j.id, result: j.method === 'workspace/configuration' ? j.params.items.map(() => null) : null }) } else { wait.get(j.id)?.(j); } } })
const r = await ask('initialize', { processId: null, rootUri: null, capabilities: { workspace: { configuration: true }, textDocument: { completion: { completionItem: { snippetSupport: true } } } } }); console.log(JSON.stringify(r.result.capabilities.completionProvider)); send({ method: 'initialized', params: {} })
const uri = 'file:///C:/a.x'; send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: lang, version: 1, text: text.replace('@@', '') } } })
const c = await ask('textDocument/completion', { textDocument: { uri }, position: { line: before.length - 1, character: before.at(-1).length } }); const items = c.result?.items ?? c.result ?? []
console.log(c.error ?? '', items.length, JSON.stringify(items.find(x => x.label.startsWith('display')) ?? items[0])); p.kill(); process.exit(0)
