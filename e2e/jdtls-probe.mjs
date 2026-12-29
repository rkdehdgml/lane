// node e2e/jdtls-probe.mjs <project> <maven repository> [heap MB]: how long the Java server takes and what it holds. Works on a copy.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url'
const [sample, repo, heap = '512'] = process.argv.slice(2), here = path.resolve(import.meta.dirname, '../runtime')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lane-ls-')), root = path.join(tmp, 'board'), t0 = Date.now(), at = () => ((Date.now() - t0) / 1000).toFixed(1)
fs.cpSync(sample, root, { recursive: true, filter: f => !/[\\/](target|\.git|\.settings|\.classpath|\.project)$/.test(f) })
fs.writeFileSync(path.join(tmp, 'settings.xml'), `<settings><localRepository>${repo}</localRepository></settings>`)
fs.cpSync(path.join(here, 'jdtls/config_win'), path.join(tmp, 'config'), { recursive: true })
const jar = fs.readdirSync(path.join(here, 'jdtls/plugins')).find(f => /^org\.eclipse\.equinox\.launcher_/.test(f))
const p = spawn(path.join(here, 'jre/bin/java.exe'), ['-Declipse.application=org.eclipse.jdt.ls.core.id1', '-Dosgi.bundles.defaultStartLevel=4', '-Declipse.product=org.eclipse.jdt.ls.core.product', '-Dosgi.checkConfiguration=true',
  `-Dosgi.sharedConfiguration.area=${path.join(here, 'jdtls/config_win')}`, '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-Xms64m', `-Xmx${heap}m`, '-XX:MinHeapFreeRatio=10', '-XX:MaxHeapFreeRatio=20', '-XX:-ShrinkHeapInSteps', '-Dfile.encoding=UTF-8', `-Duser.home=${tmp}`,
  '--add-modules=ALL-SYSTEM', '--add-opens', 'java.base/java.util=ALL-UNNAMED', '--add-opens', 'java.base/java.lang=ALL-UNNAMED', '-jar', path.join(here, 'jdtls/plugins', jar), '-configuration', path.join(tmp, 'config'), '-data', path.join(tmp, 'data')], { stdio: ['pipe', 'pipe', 'pipe'] })
let err = ''; p.stderr.on('data', d => err += d); p.on('exit', c => console.log(at(), 'exit', c, err.slice(-500)))
let buf = Buffer.alloc(0), id = 0; const wait = new Map(), diags = new Map()
const send = m => { const s = JSON.stringify({ jsonrpc: '2.0', ...m }); p.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`) }
const ask = (method, params) => new Promise((r, j) => { wait.set(++id, [r, j]); send({ id, method, params }) })
let ready; const isReady = new Promise(r => ready = r)
p.stdout.on('data', d => { buf = Buffer.concat([buf, d]); for (;;) { const i = buf.indexOf('\r\n\r\n'); if (i < 0) return; const n = +/Length: (\d+)/.exec(buf.subarray(0, i))[1]; if (buf.length < i + 4 + n) return; const m = JSON.parse(buf.subarray(i + 4, i + 4 + n)); buf = buf.subarray(i + 4 + n)
  if (m.method && m.id !== undefined) send({ id: m.id, result: m.method === 'workspace/configuration' ? m.params.items.map(() => null) : null })
  else if (m.id !== undefined) { const [r, j] = wait.get(m.id); m.error ? j(Error(m.error.message)) : r(m.result) }
  else if (m.method === 'language/status') { if (m.params.type === 'ServiceReady') ready(); if (m.params.type !== 'ProgressReport') console.log(at(), m.params.type, m.params.message.slice(0, 150)) }
  else if (m.method === 'textDocument/publishDiagnostics') diags.set(m.params.uri, m.params.diagnostics) } })
const mem = () => { const o = execFileSync('powershell', ['-NoProfile', '-c', `$p=Get-Process -Id ${p.pid}; "$([int]($p.PrivateMemorySize64/1MB)) MB private, $([int]($p.WorkingSet64/1MB)) MB working"`]).toString().trim(); console.log(at(), o) }
const uri = f => pathToFileURL(f).href, settings = { java: { configuration: { maven: { userSettings: path.join(tmp, 'settings.xml') }, runtimes: [{ name: 'JavaSE-17', path: path.resolve(here, '../../tools/jdk-17.0.21.1+2'), default: true }] }, import: { gradle: { enabled: false } }, maven: { downloadSources: false }, signatureHelp: { enabled: true }, server: { launchMode: 'Standard' } } }
await ask('initialize', { processId: process.pid, rootUri: uri(root), workspaceFolders: [{ uri: uri(root), name: 'board' }], initializationOptions: { settings, bundles: [path.join(here, 'com.microsoft.java.debug.plugin-0.53.1.jar')], extendedClientCapabilities: { classFileContentsSupport: true } }, capabilities: { workspace: { workspaceEdit: { documentChanges: true } }, textDocument: { completion: { completionItem: { snippetSupport: false } } } } })
send({ method: 'initialized', params: {} }); console.log(at(), 'initialized'); await isReady; mem()
const f = path.join(root, 'src/main/java/egovframework/let/cop/bbs/web/EgovBBSManageController.java'), text = fs.readFileSync(f, 'utf8'), u = uri(f)
send({ method: 'textDocument/didOpen', params: { textDocument: { uri: u, languageId: 'java', version: 1, text } } })
const lines = text.split('\n'), l = lines.findIndex(s => s.includes('boardVO.setBbsId(')), c = lines[l].indexOf('.set') + 4
let t = Date.now(); const comp = await ask('textDocument/completion', { textDocument: { uri: u }, position: { line: l, character: c }, context: { triggerKind: 1 } }); console.log(at(), 'completion', Date.now() - t, 'ms', (comp.items ?? comp).length, (comp.items ?? comp).slice(0, 4).map(i => i.label))
t = Date.now(); console.log(at(), 'definition', (await ask('textDocument/definition', { textDocument: { uri: u }, position: { line: l, character: c } })).map(d => (d.uri ?? d.targetUri).split('/').pop()), Date.now() - t, 'ms')
await new Promise(r => setTimeout(r, 8000)); const all = [...diags.values()].flat(); console.log(at(), 'errors', all.filter(d => d.severity === 1).length, all.filter(d => d.severity === 1).slice(0, 4).map(d => d.message), 'warnings', all.filter(d => d.severity === 2).length)
const cp = await ask('workspace/executeCommand', { command: 'java.project.getClasspaths', arguments: [uri(root), JSON.stringify({ scope: 'runtime' })] }).catch(e => e.message); console.log('classpath', cp?.classpaths?.length ?? cp); mem()
console.log('metadata in the project', ['.project', '.classpath', '.settings'].filter(n => fs.existsSync(path.join(root, n))), 'classes', fs.existsSync(path.join(root, 'target/classes')))
await ask('shutdown', null); send({ method: 'exit' }); await new Promise(r => p.once('exit', r)); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); process.exit()
