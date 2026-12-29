import { takeTeam, teamText } from '../src/team'
import { Store } from '../src/store'
import type { DocSymbol } from '../src/lsp'
import { joined, named } from '../src/tools'
import { shellJob, utf8, words, savedRun } from '../src/runs'
import { Debug } from '../src/debug'
import { CompletionContext } from '@codemirror/autocomplete'
import { EditorState, Text } from '@codemirror/state'
import { expect, test } from 'vitest'
import { common, keywords } from '../src/complete'
import { languageOf } from '../src/languages'
import { markdown, changes, prose, snippetText, toPath, toUri } from '../src/lsp'
import { looks, statementAt, statements } from '../src/sqltext'
import { replaced } from '../src/workedit'

const offer = (path: string, doc: string, explicit = false, open: { path: string; doc: Text }[] = []) => {
  const r = common(path, () => open)(new CompletionContext(EditorState.create({ doc }), doc.length, explicit))
  return (r as { options: { label: string }[] } | null)?.options.map(o => o.label) ?? []
}
test.each([['a.java', 'pub', 'public'], ['a.jsp', '<c:fo', 'c:forEach'], ['a.xml', '<resul', 'resultMap'], ['a.js', 'fun', 'function'], ['a.ts', 'int', 'interface'], ['a.tsx', 'con', 'const'], ['a.vue', 'v-', 'v-for'], ['a.py', 'de', 'def'], ['a.c', 'str', 'struct'], ['a.cpp', 'tem', 'template'], ['a.h', 'typ', 'typedef'], ['a.cs', 'name', 'namespace'], ['a.go', 'fu', 'func'], ['a.rs', 'im', 'impl'], ['a.kt', 'su', 'suspend'], ['a.swift', 'gu', 'guard'],
  ['a.php', 'ec', 'echo'], ['a.rb', 'de', 'def'], ['a.scala', 'tr', 'trait'], ['a.groovy', 'de', 'def'], ['build.gradle', 'pl', 'plugins'], ['a.dart', 'Wi', 'Widget'], ['a.lua', 'lo', 'local'], ['a.pl', 'su', 'sub'], ['a.r', 'fu', 'function'], ['a.jl', 'mu', 'mutable'], ['a.hs', 'da', 'data'], ['a.erl', 're', 'receive'], ['a.clj', 'de', 'defn'], ['a.fs', 'le', 'let'], ['a.ml', 'ma', 'match'], ['a.vb', 'Di', 'Dim'], ['a.pas', 'pr', 'procedure'], ['a.cob', 'PE', 'PERFORM'], ['a.f90', 'su', 'subroutine'],
  ['a.sh', 'th', 'then'], ['a.ps1', 'Wr', 'Write-Host'], ['a.bat', 'ec', 'echo'], ['Dockerfile', 'FR', 'FROM'], ['a.sql', 'SE', 'SELECT'], ['a.yml', 'sp', 'spring'], ['a.properties', 'sp', 'spring.datasource.url'], ['a.proto', 'me', 'message'], ['a.m', 'im', 'implementation']])('%s offers its keywords', (path, typed, want) => {
  expect(offer(path, typed), languageOf(path).label).toContain(want)
})
test('names of the file and of the other open files', () => {
  const other = [{ path: 'b.py', doc: Text.of(['otherName = 1']) }]
  expect(offer('a.py', 'totalCount = 1\n한글이름 = 2\nto', false, other)).toEqual(expect.arrayContaining(['totalCount', '한글이름', 'otherName']))
  expect(offer('a.unknown', 'alpha beta\nal')).toContain('alpha')
  expect(offer('a.py', 'x = 1\nx')).toEqual([]) // one letter alone does not open the list
  expect(offer('a.py', '', true)).toContain('def')
  expect(keywords('no such language')).toEqual([])
})
test('places and paths as the server means them', () => {
  expect(toPath(toUri('C:\\가 나\\a#b%.java'))).toBe('C:\\가 나\\a#b%.java')
  expect(toPath('file:///c%3A/x/A.java')).toBe('C:\\x\\A.java')
  expect(toPath('jdt://contents/x')).toBe('')
  const e = (l: number, a: number, b: number, newText: string) => ({ range: { start: { line: l, character: a }, end: { line: l, character: b } }, newText })
  expect(replaced('ab\ncd\n', [e(1, 0, 1, 'X'), e(0, 2, 2, '1'), e(0, 2, 2, '2\r\n'), e(9, 0, 0, '!')])).toBe('ab12\n\nXd\n!')
  expect(changes(Text.of(['ab']), [e(0, 0, 99, 'x')])).toEqual([{ from: 0, to: 2, insert: 'x' }])
})
test('snippets and hovers', () => {
  expect(snippetText('add(${1:e})$0')).toBe('add(${1:e})${}')
  expect(snippetText('a\\$b ${2|x,y|} $1')).toBe('a$b ${x} ${1}')
  expect(prose({ contents: [{ language: 'java', value: 'int x' }, 'See [List](jdt://x) **now** `a`'] })).toEqual([{ code: true, text: 'int x' }, { code: false, text: 'See List now a' }])
})

test('statements of a SQL text', () => {
  const cut = (t: string) => statements(t).map(s => t.slice(s.from, s.to))
  expect(cut("select ';' from a; -- x;\nupdate b set c = 1 ;\n\n")).toEqual(["select ';' from a", '-- x;\nupdate b set c = 1'])
  const block = "begin\n if a then b := 1; end if;\n for i in 1..2 loop null; end loop;\nend;"
  expect(cut(block + '\nselect 1 from dual;')).toEqual([block, 'select 1 from dual'])
  const proc = 'create or replace procedure p is\n x number;\nbegin\n null;\nend p;'
  expect(cut(proc + '\n/\nselect 2;')).toEqual([proc, 'select 2'])
  const t = 'select 1;\nselect 2;\n'; expect(['select 1', 'select 2', 'select 2']).toEqual([3, 12, 20].map(i => { const s = statementAt(t, i)!; return t.slice(s.from, s.to) }))
  expect(statementAt('  -- only a note', 3)).toBeNull()
})
test('what only looks and what changes', () => {
  for (const s of ['select 1', ' -- a\nSELECT * from b', 'with a as (select 1) select * from a', "select 'into' from a"]) expect(looks(s), s).toBe(true)
  for (const s of ['delete from a', 'select a into b from c', 'select * from a for update', 'with a as (select 1) insert into b select * from a', 'begin null; end;', '/* select */ drop table a']) expect(looks(s), s).toBe(false)
  // Every statement counts, and what only looks like one in a text or a note does not.
  for (const s of ['select 1; select 2;', "select '; delete from a' from b", 'select 1 -- ; drop table a', 'select /* ; delete from a; */ 1', 'select "x;y", `;` from a', "select 'it''s; delete from a' from b", 'with a as (select 1), b as (select 2) select * from a, b; show tables', "with a as (select 'delete' x) select * from a", "select insert('abc', 1, 1, 'x'), updated_at, delete_yn from a", ';; select 1', 'explain delete from a']) expect(looks(s), s).toBe(true)
  for (const s of ['select 1; create table SNEAK(a int)', 'select 1;\n-- note\ndelete from a', "select ';'; delete from a", 'select 1 /* ; */ ; drop table a', 'with a as (delete from b returning *) select * from a', 'with a as (select 1) delete from b', 'select 1; with a as (select 1) update b set c = 1', 'select 1 delete from a', 'select 1 drop table a', 'select * from final table (delete from a)', 'select 1; begin null; end;', 'show tables; truncate table a', 'explain analyze delete from a', 'select 1; explain (analyze) update a set b = 1', '', '-- only a note']) expect(looks(s), s).toBe(false)
  // The same letters end a text or a note at another place in some databases: one reading that changes something is enough to ask.
  for (const s of ["select 'a\\''; delete from a; -- '", "select $$'$$; delete from a; -- '", "select $x$ ' $x$; delete from a; -- '", 'select 1--1; delete from a', "select 1 # '\n; delete from a; -- '", "select /* /* */ ' */ 1; delete from a; -- '", "select q'[']'; delete from a; -- '", "select [a'] from b; delete from a; -- '", 'select 1 /*!50000 ; delete from a */', 'select 1 // "\n; delete from a -- "']) expect(looks(s), s).toBe(false)
})

/** Runs it as the console does: words with a space or a quote get quotes on the way, the others go as they are. */
const really = async (command: string[], bat: boolean, say = '') => {
  const node = async (name: string) => await import(/* @vite-ignore */ 'node:' + name)
  const { spawnSync } = await node('child_process'), fs = await node('fs'), os = await node('os'), path = await node('path')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lane cmd')) as string
  try {
    fs.writeFileSync(path.join(dir, 'show.cjs'), 'console.log(JSON.stringify(process.argv.slice(2)));process.exit(5)')
    fs.writeFileSync(path.join(dir, 'a b&c.bat'), '@echo off\r\n"%LANE_NODE%" "%~dp0show.cjs" %*\r\nexit /b %errorlevel%\r\n')
    const exe = (globalThis as unknown as { process: { execPath: string } }).process.execPath
    const j = shellJob([...bat ? [path.join(dir, 'a b&c.bat')] : [exe, path.join(dir, 'show.cjs')], ...command], bat, say), line = j.command.map(w => /[\s"]/.test(w) ? `"${w.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"` : w)
    const r = spawnSync(line[0], line.slice(1), { env: { ...(globalThis as unknown as { process: { env: object } }).process.env, ...j.env, LANE_NODE: exe }, windowsVerbatimArguments: true, encoding: 'utf8' })
    return { code: r.status as number, out: String(r.stdout).trim(), wrong: String(r.stderr) }
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
test('a program gets its arguments as they were written, whatever they hold', async () => {
  const all = ['a&b', 'a b', '-Dp=a b%TEMP%', '%PATH%', '50%', 'x^y', '(1|2)>3<4', '가 나&다', 'say "a&b" %OS%', 'c:\\dir x\\', '!a!', 'a=b;c,d']
  for (const bat of [false, true]) { const r = await really(all, bat); expect({ code: r.code, got: JSON.parse(r.out || '[]') }, `${bat} ${r.wrong}`).toEqual({ code: 5, got: all }) }
  const r = await really(['x'], false, '[서버] <a> & "b" %OS% | (c)'); expect(r.out.split(/\r?\n/)[0]!.trim()).toBe('[서버] <a> & "b" %OS% | (c)'); expect(r.code).toBe(5)
}, 30_000)
test('arguments and the command line for cmd', () => {
  expect(words(' a "b c" -Dx="d e"  f ')).toEqual(['a', 'b c', '-Dx=d e', 'f'])
  expect(utf8(['C:\\Program Files\\java.exe', 'a&b', '50%'], true)).toEqual(['cmd.exe', '/d', '/c', 'chcp', '65001', '>nul', '&&', 'call', 'C:\\Program Files\\java.exe', 'a^&b', '50^%'])
  expect(savedRun({ port: 99999, home: 3, args: { A: { args: 'x' } } })).toEqual({ home: '', port: 8080, context: '/', vm: '', mvn: '', pick: '', args: { A: { args: 'x', vm: '' } } })
})
test('debugger: breakpoints before the start, stop, step, end', async () => {
  const asked: string[] = [], frames: (string | null | undefined)[] = []
  let hear: (m: string) => void = () => undefined, end: () => void = () => undefined
  const say = (event: string, body: object = {}) => hear(JSON.stringify({ type: 'event', event, body }))
  const d = new Debug({ breaks: () => [{ path: 'C:\\A.java', line: 3, condition: 'x > 1' }], path: s => s, tell: () => undefined, changed: f => frames.push(f === null ? null : f?.name) })
  await d.attach(async (h, e) => { hear = h; end = () => e(''); return { pid: 1, stop: async () => undefined, send: async t => {
    const m = JSON.parse(t) as { seq: number; command: string; arguments: { breakpoints?: object[] } }
    asked.push(m.command + (m.arguments.breakpoints ? JSON.stringify(m.arguments.breakpoints) : ''))
    const body = m.command === 'stackTrace' ? { stackFrames: [{ id: 1, name: 'lib()', line: 1 }, { id: 2, name: 'run()', line: 3, source: { path: 'C:\\A.java' } }] } : m.command === 'scopes' ? { scopes: [{ variablesReference: 5 }] } : m.command === 'variables' ? { variables: [{ name: 'x', value: '2', variablesReference: 0 }] } : {}
    setTimeout(() => { h(JSON.stringify({ type: 'response', request_seq: m.seq, success: m.command !== 'evaluate', body, message: 'no' })); if (m.command === 'attach') say('initialized') }, 1)
  } } }, 5)
  expect(asked).toEqual(['initialize', 'attach', 'setBreakpoints[{"line":3,"condition":"x > 1"}]', 'setExceptionBreakpoints', 'configurationDone'])
  const until = async (f: () => boolean) => { for (let i = 0; i < 200 && !f(); i++) await new Promise(r => setTimeout(r, 2)); expect(f()).toBe(true) }
  say('stopped', { threadId: 7, reason: 'breakpoint' }); await until(() => !!d.frame)
  expect([d.frame!.name, d.at, (await d.variables())[0]!.value]).toEqual(['run()', 1, '2'])
  await expect(d.value('y')).rejects.toThrow('no')
  say('stopped', { threadId: 8, reason: 'step' }); await until(() => d.stopped?.id === 8 && !!d.frame)
  await d.next(); expect(d.stopped?.id).toBe(7); say('continued', { threadId: 7 }); expect(d.stopped).toBeNull(); expect(frames.at(-1)).toBeNull()
  end(); expect(d.over).toBe(true); await expect(d.value('y')).rejects.toThrow('끊겼')
})

test('debugger: breakpoints that are off, exceptions to stop at, everything stopped at once', async () => {
  const asked: [string, unknown][] = [], told: string[] = []
  let hear: (m: string) => void = () => undefined
  let traps: string[] = []
  const d = new Debug({ breaks: () => [{ path: 'C:\\A.java', line: 3, condition: '', off: true }, { path: 'C:\\A.java', line: 5, condition: '' }], path: s => s, tell: () => undefined, changed: () => undefined, traps: () => traps, settings: async t => { told.push(t) } })
  await d.attach(async h => { hear = h; return { pid: 1, stop: async () => undefined, send: async t => {
    const m = JSON.parse(t) as { seq: number; command: string; arguments: unknown }
    asked.push([m.command, m.arguments])
    const body = m.command === 'threads' ? { threads: [{ id: 4, name: 'other' }, { id: 9, name: 'main' }] } : m.command === 'stackTrace' ? { stackFrames: [{ id: 2, name: 'run()', line: 3, source: { path: 'C:\\A.java' } }] } : {}
    setTimeout(() => { h(JSON.stringify({ type: 'response', request_seq: m.seq, success: true, body })); if (m.command === 'attach') h(JSON.stringify({ type: 'event', event: 'initialized', body: {} })) }, 1)
  } } }, 5)
  const last = (c: string) => asked.filter(a => a[0] === c).at(-1)?.[1]
  expect(last('setBreakpoints')).toMatchObject({ breakpoints: [{ line: 5 }] }); expect(last('setExceptionBreakpoints')).toEqual({ filters: [] })
  traps = ['java.lang.NullPointerException']; await d.trap()
  expect(last('setExceptionBreakpoints')).toEqual({ filters: ['caught', 'uncaught'] }); expect(JSON.parse(told.at(-1)!).exceptionFilters.exceptionTypes).toEqual(traps)
  const until = async (f: () => boolean) => { for (let i = 0; i < 300 && !f(); i++) await new Promise(r => setTimeout(r, 2)); expect(f()).toBe(true) }
  await d.pause(); expect(last('pause')).toEqual({ threadId: 0 }); hear(JSON.stringify({ type: 'event', event: 'stopped', body: { reason: 'pause', threadId: 0, allThreadsStopped: true } }))
  await until(() => !!d.frame); expect(d.stopped!.id).toBe(9)
  await d.go(); expect(last('continue')).toEqual({ threadId: 0 }); expect(d.stopped).toBeNull()
  d.stop()
})
test('what a rename in Java is called in mappers and pages', () => {
  const at = (line: number, a: number, b: number) => ({ start: { line, character: a }, end: { line, character: b } }), sym = (name: string, kind: number, r: ReturnType<typeof at>, children: DocSymbol[] = []): DocSymbol => ({ name, kind, range: r, selectionRange: r, children })
  const all = [sym('a.b', 4, at(0, 0, 3)), sym('Item', 5, at(1, 13, 17), [sym('title', 8, at(2, 17, 22)), sym('getTitle()', 6, at(3, 0, 8)), sym('setTitle(String)', 6, at(4, 0, 8)), sym('setTitle(String, int)', 6, at(5, 0, 8)), sym('run()', 6, at(6, 0, 3))]), sym('M', 11, at(8, 0, 1), [sym('find(int)', 6, at(9, 0, 4))])]
  expect(named(all, 2, 18, 'title')).toMatchObject({ kind: 'property', owner: 'a.b.Item' })
  expect(named(all, 1, 13, 'Item')).toMatchObject({ kind: 'type', owner: 'a.b.Item' }); expect(named(all, 9, 0, 'find')).toMatchObject({ kind: 'method', owner: 'a.b.M' }); expect(named(all, 6, 0, 'run')).toBeNull()
  const spot = (path: string, line: number, col: number) => ({ path, line, col }), e = (path: string, line: number) => ({ from: spot(path, line, 2), to: spot(path, line, 4), text: 'x', what: '' })
  const j = joined({ documentChanges: [{ textDocument: { uri: 'file:///C:/A.java' }, edits: [{ range: at(0, 2, 4), newText: 'x' }] }, { kind: 'rename', oldUri: 'file:///C:/A.java', newUri: 'file:///C:/B.java' }] }, { edits: [e('C:\\A.java', 1), e('C:\\A.java', 5), e('C:\\m.xml', 3)], doubts: [] })
  expect(j.documentChanges!.map(d => 'edits' in d ? d.edits.length : d.kind)).toEqual([1, 2, 'rename'])
})

test('settings for a team carry no accounts', () => {
  const a = new Store(null), b = new Store(null)
  a.set({ runs: { k: { home: 'C:\\tc', port: 9090, context: '/x', vm: '-Da=b', pick: '', mvn: 'C:\\mvn.cmd', args: { M: { args: '--password=1', vm: '' } } } }, dbs: [{ url: 'jdbc:hsqldb:mem:a', user: 'SA', jar: 'C:\\x.jar' }, { url: 'jdbc:oracle:thin:scott/tiger@h:1:s', user: '', jar: '' }, { url: 'jdbc:oracle:thin:@h:1521:orcl', user: 'u', jar: '' }] })
  const t = teamText(a, 'k'); for (const w of ['SA', 'tiger', 'C:', 'password']) expect(t).not.toContain(w)
  takeTeam(b, 'k', t); expect(b.now.runs.k).toMatchObject({ port: 9090, context: '/x', home: '' }); expect(b.now.dbs.map(d => d.url)).toEqual(['jdbc:hsqldb:mem:a', 'jdbc:oracle:thin:@h:1521:orcl'])
  expect(() => takeTeam(b, 'k', '[1]')).toThrow('형식')
})

test('a list in a description, without its empty points', () => expect(markdown('x\n\n* Parameters:\n  * vo\n* Returns:\n  * \n* Throws:\n  * E - why')[0]!.text).toBe('x\n\n• Parameters:\n  • vo\n\n• Throws:\n  • E - why'))
