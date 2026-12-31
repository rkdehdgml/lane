import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, expect, test, vi } from 'vitest'
import type { Console, Job } from '../src/console'
import type { Java } from '../src/java'
import { Runs, type RunNeeds, savedRun } from '../src/runs'
import type { ServerPlan, ServersHost, WebModule } from '../src/servers/host'
import { Servers } from '../src/servers/index'
import { testLens } from '../src/servers/lens'
import { pathFor, Saved, unlike } from '../src/servers/model'
import { linesOf, scan, shortTrace } from '../src/servers/scan'
import { wait } from './help'

const T5 = `package a.b;
import org.junit.jupiter.api.*;
/* @Test void not() {} */
class 게시판Test {
  String s = "@Test void no() {}";
  @Test
  @DisplayName("x (y) { z")
  void 목록을_조회한다() throws Exception { new Object() { void inner() {} }; }
  @ParameterizedTest(name = "{0}") @ValueSource(ints = {1, 2})
  void many(int n) { if (n > 0) { go(n); } }
  void helper() {}
  @Nested class 안 { @RepeatedTest(2) void deep() {} }
  @org.junit.jupiter.api.Test void last() {}
}
class Other { @Test void o() {} }
`
test('tests in a Java file', () => {
  const t = scan(T5)!
  expect([t.type, t.kind, t.line]).toEqual(['a.b.게시판Test', 5, 4])
  expect(t.tests.map(x => [x.type, x.name, x.at, x.line])).toEqual([['a.b.게시판Test', '목록을_조회한다', 6, 8], ['a.b.게시판Test', 'many', 9, 10], ['a.b.게시판Test$안', 'deep', 12, 12], ['a.b.게시판Test', 'last', 13, 13], ['a.b.Other', 'o', 15, 15]])
  expect(scan('import junit.framework.TestCase;\npublic class T extends TestCase {\n public void testA() {}\n void testB() {}\n}')).toEqual({ type: 'T', kind: 4, line: 2, tests: [{ at: 3, line: 3, name: 'testA', type: 'T' }] })
  expect(scan('import org.junit.Test;\npublic class A { @Test public void a() {} }')!.kind).toBe(4)
  expect(scan('class A { void test() {} }')).toBeNull(); expect(scan('// @Test\nclass A { void a() {} }')).toBeNull()
})
const TRACE = 'org.opentest4j.AssertionFailedError: expected: <3> but was: <0>\n\tat org.junit.jupiter.api.AssertionUtils.fail(AssertionUtils.java:39)\n\tat app//a.b.게시판Test$안.deep(게시판Test.java:12)\n\tat a.b.게시판Test.many(게시판Test.java:10)\n\tat java.base/java.util.ArrayList.forEach(ArrayList.java:1511)\n\tat lane.junit.Runner.main(Runner.java:42)\n'
test('traces are cut to what concerns the project', () => {
  expect(shortTrace(TRACE).split('\n').length).toBe(3)
  expect(linesOf(TRACE, 'a.b.게시판Test')).toEqual([12, 10]); expect(linesOf(TRACE, 'a.b.게시판')).toEqual([])
})
test('names, paths and broken storage', () => {
  expect(unlike('a', ['a', 'a (2)'])).toBe('a (3)'); expect(unlike('a (2)', ['a', 'a (2)'])).toBe('a (3)')
  expect(pathFor('board web!', [])).toBe('/board-web'); expect(pathFor('가', ['/가'])).toBe('/가-2')
  for (const bad of ['', '[', '3', 'null', '{"roots":{"r":null}}', '{"roots":{"c:\\\\p":{"servers":[{"id":"../x","name":"n"},{"id":"ok","name":"n","start":-1,"auto":"?","modules":[{"dir":"d"}]}],"configs":[{"kind":"?"}]}},"homes":[1]}']) {
    const s = new Saved({ getItem: () => bad, setItem: () => undefined })
    expect(s.homes).toEqual([]); expect(s.here('C:\\p').servers.map(x => [x.id, x.start, x.auto, x.modules.length])).toEqual(bad.length > 60 ? [['ok', 45, 'change', 0]] : [])
  }
})

const ROOT = 'C:\\p', HOME = 'C:\\t\\tomcat', TEST = ROOT + '\\src\\test\\java\\a\\b\\게시판Test.java'
afterEach(() => { document.body.replaceChildren() })
class FakeConsole { onoutput: ((t: string) => void) | null = null; onend: ((c: number) => void) | null = null; code: number | null = null; job!: Job; said = ''; typed = ''; el = document.createElement('div')
  say(t: string) { this.said += t } async run(j: Job) { this.job = j } type(t: string) { this.typed += t; if (t === '\x03') this.end(0) } end(c: number) { this.code = c; this.onend?.(c) } stops = 0; async stop() { this.stops++; if (this.code === null) this.end(-1) } resize() {} }
/** The door with everything behind it made up; `Runs` is the real one. */
function setup(over: { modules?: WebModule[]; homes?: boolean; roots?: string[]; keep?: () => Promise<boolean | null> } = {}) {
  let root = ROOT; const roots = over.roots ?? [ROOT], removed: [string | undefined, string][] = []
  const consoles: FakeConsole[] = [], plans: { plan: ServerPlan; running: boolean; clean: boolean }[] = [], ports = new Map<string, number>(), told: string[] = [], shown: string[] = [], pages: { el: HTMLElement; title: string }[] = [], went: string[] = []
  const store = new Map<string, string>(), box = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
  const conf = (p: ServerPlan, http = 0) => { if (!ports.has(p.id)) ports.set(p.id, http || 8080); return { dir: `C:\\d\\${p.id}`, base: 'C:\\d\\base', files: [], ports: [{ name: 'Tomcat admin port', at: 0, port: -1 }, { name: 'HTTP/1.1', at: 1, port: ports.get(p.id)! }], mime: 5 } }
  const server: ServersHost = {
    modules: async r => over.modules ?? (r !== ROOT ? r.endsWith('none') ? [] : [{ name: r.split('\\').pop()!, dir: r, webapp: r + '\\web', java: false }] : undefined) ?? [{ name: 'shop', dir: ROOT + '\\shop', webapp: ROOT + '\\shop\\web', java: true }, { name: 'admin', dir: ROOT + '\\admin', webapp: ROOT + '\\admin\\web', java: false }], module: async dir => ({ name: 'out', dir, webapp: dir + '\\web', java: false }),
    look: vi.fn(async h => { if (h !== HOME) throw 'Tomcat 폴더가 아닙니다'; return { home: HOME, major: 10, line: '10.1', version: '10.1.63' } }), config: async (_r, p, http) => conf(p, http), duplicate: async (_r, _f, t, http) => conf(t, http), port: async (_r, p, _at, port) => { ports.set(p.id, port); return conf(p) },
    publish: async (_r, plan, running, clean) => { plans.push({ plan, running, clean }); return { ready: { base: 'C:\\d\\base', classPath: ['b.jar'], main: 'Boot', vmArgs: ['-Dx'], url: `http://localhost:${ports.get(plan.id)}/shop/`, major: 10 }, copied: 0, restart: false } },
    cleanWork: vi.fn(async () => undefined), forget: vi.fn(async () => undefined), listener: async p => p === 8080 ? 77 : 0,
  }
  let hear: (m: string) => void = () => undefined, end: (w: string) => void = () => undefined; const asked: string[] = []
  const java = { held: 0, state: 'ready', start: async () => undefined, ask: vi.fn(async () => 1), path: (s: string) => s, command: vi.fn(async (c: string) => c === 'vscode.java.resolveMainClass' ? [{ mainClass: 'a.Go', projectName: 'p', filePath: ROOT + '\\src\\main\\java\\a\\Go.java' }] : c === 'vscode.java.resolveClasspath' ? [[], ['C:\\p\\classes']] : c === 'vscode.java.resolveJavaExecutable' ? 'C:\\jdk\\bin\\java.exe' : c === 'java.project.getSettings' ? { 'org.eclipse.jdt.ls.core.vm.location': 'C:\\jdk' } : { classpaths: ['C:\\p\\shop\\classes', 'C:\\m\\junit-jupiter-api-5.jar'] }) } as unknown as Java
  const host = { java: { info: async () => ({ runtime: 'C:\\rt', problem: '', index: '', jdks: [{ version: 17, path: 'C:\\jdk' }] }), start: async () => { throw 'no' }, connect: async (_p: number, h: typeof hear, e: typeof end) => { hear = h; end = e; return { pid: 0, send: async (t: string) => { asked.push(t) }, stop: async () => undefined } } },
    findText: async (_r: string, q: { text: string }) => ({ hits: q.text.includes('main') ? [{ path: ROOT + '\\src\\main\\java\\a\\Go.java', line: 3, text: 'static void main(', from: 0, to: 1 }] : [{ path: TEST, line: 1, text: '', from: 0, to: 1 }], files: 1, more: false }), read: async (path: string) => ({ path, text: T5, encoding: 'UTF-8', bom: false, eol: '\n', stamp: '', readOnly: '' }),
    project: async () => ({ module: ROOT, webapp: '', maven: true, gradle: false, scripts: ['dev'], mavenCommand: 'C:\\mvn.cmd' }), tomcat: async () => { throw 'unused' }, pickFolder: vi.fn(async () => HOME), pickFile: async () => '', browse: async () => undefined }
  let run = savedRun({}); const yes = vi.fn(async () => true); let s!: Servers
  const need: RunNeeds = { host, java, root: () => root, saved: () => run, keep: c => { run = { ...run, ...c } }, jdk: () => '', settingsXml: () => '', breaks: () => [], makeConsole: async () => { const c = new FakeConsole(); consoles.push(c); return c as unknown as Console }, show: () => undefined, save: async () => true, ask: yes, tell: t => void told.push(t), changed: () => undefined, stand: () => undefined, more: () => s?.choices() ?? [], built: () => s.built() }
  const runs = new Runs(need); let active: { path: string; text: string } | null = null
  s = new Servers({ server, host, runs, java, root: () => root, roots: () => roots, removed: (p, dir) => void removed.push([p?.title, dir]), active: () => active, jdk: () => '', settingsXml: () => '', oldHome: () => over.homes === false ? '' : HOME, save: async () => true, ask: yes, keep: over.keep, tell: t => void told.push(t), go: p => void went.push(`${p.path}:${p.line}`), openNamed: (n, l) => void went.push(`${n}:${l}`), show: v => { shown.push(v) }, showConsole: () => undefined, openPage: p => { pages.push(p); document.body.append(p.el) }, changed: () => undefined, box })
  document.body.append(s.servers.el, s.servers.tools, s.properties.el, s.junit.el)
  return { s, c: s.control, runs, server, consoles, plans, told, shown, pages, went, yes, asked, box, host, java, roots, removed, use: async (r: string) => { root = r; await s.load() }, run: () => run, look: (a: typeof active) => { active = a }, news: (m: object) => hear(JSON.stringify(m)), over: () => { hear(JSON.stringify({ event: 'done' })); end('') }, broke: () => end('') }
}
const $ = (css: string, t = '') => { const e = [...document.querySelectorAll<HTMLElement>(css)].filter(e => !t || e.textContent!.trim().startsWith(t) || e.querySelector('.name')?.textContent?.startsWith(t)).at(-1); if (!e) throw Error(`not there: ${css} ${t}`); return e }
const has = (css: string, t = '') => [...document.querySelectorAll(css)].some(e => e.textContent!.includes(t))
const press = async (css: string, t = '') => { $(css, t).click(); await wait(5) }
const fill = async (label: string, v: string) => { const e = $(`.dialog [aria-label="${label}"], .page [aria-label="${label}"]`) as HTMLInputElement; e.value = v; e.dispatchEvent(new Event('input')); e.dispatchEvent(new Event('change')); await wait() }
const field = (label: string) => $(`.dialog [aria-label="${label}"]`) as HTMLInputElement
const button = (t: string) => $('.dialog footer button', t) as HTMLButtonElement
const list = (label: string) => [...document.querySelectorAll(`[aria-label="${label}"] .sv-leaf .name`)].map(e => e.textContent)
async function ready(over = {}) { const x = setup(over); await x.runs.load(); await x.s.load(); return x }

test('a new server: types, runtime, projects; it is there after a new start', async () => {
  const x = await ready({ homes: false })
  expect(has('.sv-list', '등록한 서버가 없습니다')).toBe(true); await press('.sv-list button')
  expect($('.dialog h2').textContent).toBe('Define a New Server'); expect(has('.sv-note', 'Choose the type of server to create')).toBe(true)
  expect(list('서버 종류')).toEqual(['Apache', 'Tomcat v9.0 Server', 'Tomcat v10.0 Server', 'Tomcat v10.1 Server', 'Tomcat v11.0 Server', 'Basic'])
  await fill('type filter text', '8.5'); expect(list('서버 종류')).toEqual(['Apache', 'Tomcat v8.5 Server']); await fill('type filter text', '')
  // Nothing is installed: Next leads to the window for one.
  expect(($('[aria-label="Server runtime environment"]') as HTMLSelectElement).options.length).toBe(0); expect(button('Finish').disabled && button('< Back').disabled).toBe(true)
  expect(field('Server name').value).toBe('Tomcat v8.5 Server at localhost') // what the filter leaves is what is meant
  await press('.sv-leaf', 'Tomcat v9.0'); expect(($('[aria-label="Server name"]') as HTMLInputElement).value).toBe('Tomcat v9.0 Server at localhost')
  await press('footer button', 'Next >'); expect($('.dialog h2').textContent).toBe('New Server Runtime Environment'); await press('footer button', '< Back'); expect($('.dialog h2').textContent).toBe('Define a New Server')
  await press('.sv-field .button', 'Add…'); expect(button('Finish').disabled).toBe(true); await press('.sv-field .button', 'Browse…'); await wait(20); expect(field('Name').value).toBe('Apache Tomcat v10.1'); expect(has('.dialog [role=status]', 'Apache Tomcat 10.1.63')).toBe(true); await press('footer button', 'Finish'); expect(($('[aria-label="Server name"]') as HTMLInputElement).value).toBe('Tomcat v10.1 Server at localhost'); expect(button('Finish').disabled).toBe(false)
  await fill('type filter text', '11.0'); expect(list('서버 종류')).toEqual(['Apache', 'Tomcat v11.0 Server']); expect(button('Finish').disabled).toBe(true); await fill('type filter text', 'zzz'); expect(button('Next >').disabled).toBe(true); await fill('type filter text', ''); await press('.sv-leaf', 'Tomcat v10.1')
  await press('.sv-branch', 'Apache'); expect(list('서버 종류')).toEqual(['Apache', 'Basic'])
  await fill('Server name', '내 서버'); await press('footer button', 'Next >'); expect($('.dialog h2').textContent).toBe('Add and Remove')
  await press('footer button', '< Back'); expect(($('[aria-label="Server name"]') as HTMLInputElement).value).toBe('내 서버'); await press('footer button', 'Next >')
  expect(list('Available')).toEqual(['shop', 'admin']); await press('.sv-steps button', '< Remove'); expect(list('Configured')).toEqual([]) // chosen on the other side
  await press('.sv-steps button', 'Add All >>'); expect(list('Configured')).toEqual(['shop', 'admin']); await press('[aria-label="Configured"] .sv-leaf', 'shop'); await press('.sv-steps button', '< Remove'); expect(list('Available')).toEqual(['shop'])
  await press('footer button', 'Finish'); expect(document.querySelector('.dialog')).toBeNull()
  expect(x.c.servers.map(s => [s.name, s.modules.map(m => m.path)])).toEqual([['내 서버', ['/admin']]])
  expect($('.sv-name').textContent).toBe('내 서버[Stopped, Republish]'); expect($('.sv-mod').textContent).toBe('admin[Republish]'); expect(x.shown.at(-1)).toBe('servers')
  // 8080 is taken by somebody else.
  expect(x.c.httpPort(x.c.servers[0]!)).toBe(8081)
  const again = new Saved(x.box); expect(again.here(ROOT).servers[0]).toEqual(x.c.servers[0]); expect(again.here(ROOT).configs[0]!.kind).toBe('tomcat'); expect(again.homes).toEqual([HOME])
})
test('a Tomcat is put on the list, changed and taken off', async () => {
  const x = await ready({ homes: false }), OTHER = 'C:\\t\\nine', look = x.server.look as ReturnType<typeof vi.fn>, usual = look.getMockImplementation() as (h: string) => Promise<unknown>
  look.mockImplementation(async (h: string) => h.toLowerCase() === OTHER.toLowerCase() ? { home: OTHER, major: 9, line: '9.0', version: '9.0.98' } : usual(h.replace(/\\+$/, '')))
  x.host.java.info = (async (_r: string, more: string[] = []) => ({ runtime: 'C:\\rt', problem: '', index: '', jdks: [{ version: 17, path: 'C:\\jdk' }, ...more.includes('C:\\jdk8') ? [{ version: 8, path: 'C:\\jdk8' }] : [], { version: 8, path: 'C:\\old' }] })) as typeof x.host.java.info
  const el = x.s.runtimes(); document.body.append(el); await wait(10); expect(has('.sv-runtimes', '등록한 Tomcat이 없습니다')).toBe(true); expect(($('.sv-runtimes button', 'Edit…') as HTMLButtonElement).disabled).toBe(true)
  const rows = () => [...document.querySelectorAll('.sv-runtimes tbody tr')].map(r => [...r.children].map(c => c.textContent)), write = async (label: string, v: string) => { await fill(label, v); await wait(330) }
  await press('.sv-runtimes button', 'Add…'); expect(has('.dialog [role=status]', '설치 폴더를 고르세요')).toBe(true)
  await write('Tomcat installation directory', 'C:\\none'); expect(has('.dialog .red', 'Tomcat 폴더가 아닙니다')).toBe(true); expect(button('Finish').disabled).toBe(true)
  await write('Tomcat installation directory', `"${HOME}"`); expect(field('Name').value).toBe('Apache Tomcat v10.1'); expect(button('Finish').disabled).toBe(false)
  await fill('JRE', 'C:\\old'); expect(has('.dialog .red', 'Java 11 이상이 필요합니다')).toBe(true); expect(button('Finish').disabled).toBe(true); await fill('JRE', 'C:\\jdk'); await fill('Name', '업무 톰캣'); await press('footer button', 'Finish')
  expect(rows()).toEqual([['업무 톰캣', 'Apache Tomcat v10.1', HOME]]); expect(new Saved(x.box).about).toEqual({ [HOME.toLowerCase()]: { name: '업무 톰캣', jre: 'C:\\jdk' } })
  await press('.sv-runtimes button', 'Add…'); await write('Tomcat installation directory', HOME + '\\'); expect(has('.dialog .red', '이미 등록한 폴더입니다: 업무 톰캣')).toBe(true)
  await write('Tomcat installation directory', OTHER); await fill('Name', '업무 톰캣'); expect(has('.dialog .red', '이미 있는 이름')).toBe(true); await fill('Name', '아홉'); await press('footer button', 'Finish'); expect(rows().length).toBe(2)
  // The server follows its Tomcat, and is started by the Java that was chosen for it.
  const s = await x.c.add('S', 'localhost', HOME); await press('.sv-runtimes tr', '업무 톰캣'); await press('.sv-runtimes button', 'Remove'); expect(x.told.at(-1)).toContain('서버가 쓰고 있어'); expect(rows().length).toBe(2)
  await x.c.start(s); expect(x.consoles.at(-1)!.job.command).toEqual(expect.arrayContaining(['C:\\jdk\\bin\\java.exe', 'Boot'])); x.consoles.at(-1)!.end(0)
  await press('.sv-runtimes button', 'Edit…'); expect($('.dialog h2').textContent).toBe('Edit Server Runtime Environment'); expect(field('JRE').value).toBe('C:\\jdk'); await fill('JRE', 'C:\\old'); await fill('JRE', ''); await press('footer button', 'Finish'); expect(rows().length).toBe(2)
  await press('.sv-runtimes tr', '아홉'); await press('.sv-runtimes button', 'Remove'); await wait(10); expect(rows()).toEqual([['업무 톰캣', 'Apache Tomcat v10.1', HOME]])
  await press('.sv-runtimes tr', '업무 톰캣'); await press('.sv-runtimes button', 'Edit…'); await write('Tomcat installation directory', OTHER); await press('footer button', 'Finish'); expect(s.home).toBe(OTHER); expect(rows()).toEqual([['업무 톰캣', 'Apache Tomcat v9.0', OTHER]])
  // A Java that is gone is told before the start.
  x.c.homeOf(s)!.jre = 'C:\\gone'; await expect(x.c.start(s)).rejects.toThrow('JDK를 찾지 못했습니다: C:\\gone')
  // Its folder is gone after a new start: it stays on the list and says so.
  look.mockImplementation(async () => { throw 'Tomcat 폴더가 아닙니다' }); await x.c.load(); expect(rows()[0]!.slice(0, 2)).toEqual(['업무 톰캣', '찾을 수 없음'])
  await press('.sv-runtimes tbody tr'); await press('.sv-runtimes button', 'Edit…'); expect(field('Name').value).toBe('업무 톰캣'); await press('footer button', 'Cancel')
  el.remove()
})
test('a Tomcat named on the way to a server is kept with the server only', async () => {
  const x = await ready({ homes: false }), dir = 'Tomcat installation directory', title = () => $('.dialog h2').textContent
  const begin = async () => { await press('.sv-list button'); await press('footer button', 'Next >'); expect(title()).toBe('New Server Runtime Environment') }
  await begin(); await fill(dir, HOME); await wait(330); await fill('Name', '톰'); await press('footer button', '< Back'); await press('footer button', 'Next >'); await wait(5); expect([field(dir).value, field('Name').value]).toEqual([HOME, '톰'])
  await press('footer button', 'Next >'); expect(title()).toBe('Add and Remove'); expect(button('Finish').disabled).toBe(false); expect(($('.sv-steps button', '< Remove') as HTMLButtonElement).disabled).toBe(true)
  await press('.sv-steps button', 'Add >'); await press('footer button', '< Back'); expect(title()).toBe('New Server Runtime Environment'); await wait(5); await press('footer button', 'Next >'); expect(list('Configured')).toEqual(['shop'])
  await press('footer button', 'Cancel'); expect(x.c.homes.size).toBe(0); expect(new Saved(x.box).homes).toEqual([])
  // Another type than the folder has.
  await press('.sv-list button'); await press('.sv-leaf', 'Tomcat v9.0'); await press('footer button', 'Next >'); await fill(dir, HOME); await wait(330); expect(has('.dialog .red', '고른 서버 종류는 Tomcat v9.0')).toBe(true); expect(button('Next >').disabled).toBe(true); await press('.dialog:last-child footer button', 'Cancel'); await press('footer button', 'Cancel')
  // What is written anew after Back counts, not what was there before.
  await begin(); await fill(dir, HOME); await wait(330); await press('footer button', 'Next >'); await press('footer button', '< Back'); await press('footer button', '< Back'); expect(title()).toBe('Define a New Server'); expect(button('Finish').disabled).toBe(true); await press('footer button', 'Cancel')
  // The window stays when the server cannot be made.
  await begin(); await fill(dir, HOME); await wait(330); await press('footer button', 'Next >'); await press('.sv-steps button', 'Add >'); const good = x.server.config; x.server.config = async () => { throw '디스크가 가득 찼습니다' }
  await press('footer button', 'Finish'); await wait(10); expect(x.told.at(-1)).toContain('디스크'); expect(x.c.homes.size).toBe(0); expect(list('Configured')).toEqual(['shop']); x.server.config = good; await press('footer button', 'Finish'); await wait(10)
  expect(document.querySelector('.dialog')).toBeNull(); expect(x.c.servers.map(s => [s.home, s.modules.length])).toEqual([[HOME, 1]]); expect(x.c.homes.size).toBe(1)
  await x.use(''); await x.s.newServer(); expect(x.told.at(-1)).toContain('프로젝트를 먼저 여세요'); expect(document.querySelector('.dialog')).toBeNull()
})
test('what runs, and what is moved, when its Tomcat changes', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME), t = x.c.homes.get(HOME.toLowerCase())!, NEW = { home: 'C:\\t\\new', major: 10, line: '10.1', version: '10.1.70' }
  await x.c.start(s); x.consoles.at(-1)!.onoutput!('org.apache.catalina.startup.Catalina.start 서버 가동'); expect(x.c.label(s)).toBe('[Started, Synchronized]')
  x.host.java.info = (async () => ({ runtime: '', problem: '', index: '', jdks: [{ version: 21, path: 'C:\\j21' }, { version: 17, path: 'C:\\jdk' }] })) as unknown as typeof x.host.java.info
  await x.c.setHome(t, { name: '', jre: 'C:\\j21' }, HOME); expect(x.c.label(s)).toBe('[Started, Restart]')
  await x.c.publish(s); expect(x.c.label(s)).toBe('[Started, Restart]'); expect(x.told.at(-1)).toContain('바꾼 JDK'); expect(x.plans.at(-1)!.plan.jdk).toBe('C:\\jdk')
  x.server.listener = async () => 55; void x.c.ask(s, 'Heap', 'GC.heap_info'); await wait(20); expect(x.consoles.at(-1)!.job.command!.join(' ')).toContain('C:\\jdk\\bin\\jcmd.exe')
  // A server that works in the folder of Tomcat itself does not go on to another one unasked.
  s.location = 'install'; x.yes.mockResolvedValueOnce(false); expect(await x.c.mayMove([s], NEW.home)).toBe(false); expect(x.yes.mock.calls.at(-1)!.join()).toContain('server.xml.lane-backup'); expect(await x.c.mayMove([s], HOME)).toBe(true)
  // A look that began before says nothing about what was set meanwhile.
  let end!: (e: unknown) => void; (x.server.look as ReturnType<typeof vi.fn>).mockImplementationOnce(() => new Promise((_, no) => { end = no })); const late = x.c.findHomes()
  await x.c.setHome(t, { name: '새', jre: '' }, HOME); end('없음'); await late; expect(x.c.homes.get(HOME.toLowerCase())!.name).toBe('새'); expect(x.c.lost.size).toBe(0)
  x.c.copy(s); await x.c.setHome(NEW, { name: '', jre: '' }, HOME); expect(x.c.copied!.home).toBe(NEW.home)
})
test('a Tomcat from the older settings stays off the list once it was taken off', async () => {
  const x = await ready(); expect(x.c.homes.size).toBe(1); x.c.dropHome(HOME); await x.c.load(); expect(x.c.homes.size).toBe(0)
  await x.c.setHome({ home: HOME, major: 10, line: '10.1', version: '10.1.63' }, { name: '', jre: '' }); await x.c.load(); expect(x.c.homes.size).toBe(1)
  $('.sv-list').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); expect([...document.querySelectorAll('.sv-menu .mitem .name')].map(e => e.textContent)).toEqual(['New', 'Paste', 'Runtime Environments…'])
})
test('the menu of a server and what its lines do', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME); await wait()
  const open = async () => { await press('.sv-name'); return [...document.querySelectorAll('.sv-menu .mitem')] }
  const lines = await open()
  expect(lines.map(l => l.querySelector('.name')!.textContent)).toEqual(['New', 'Open', 'Show In', 'Copy', 'Paste', 'Delete', 'Rename', 'Debug', 'Start', 'Profile', 'Stop', 'Publish', 'Clean…', 'Add and Remove…', 'Monitoring', 'Clean Tomcat Work Directory…', 'Properties'])
  expect(document.querySelectorAll('.sv-menu .mline').length).toBe(6)
  expect(lines.filter(l => l.getAttribute('aria-disabled') === 'true').map(l => l.querySelector('.name')!.textContent)).toEqual(['Paste', 'Stop'])
  $('.popback').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 300, clientY: 300 })); expect(document.querySelector('.sv-menu')).toBeNull(); expect(x.pages.length).toBe(0)
  // A second quick press at the same place is a double click.
  await open(); $('.popback').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await wait(); expect(x.pages.length).toBe(1)
  await open(); await press('.sv-menu .mitem', 'New'); await press('.sv-menu .mitem', 'Server…'); expect($('.dialog h2').textContent).toBe('Define a New Server'); await press('.dialog .x')
  await open(); await press('.sv-menu .mitem', 'Copy'); await open(); await press('.sv-menu .mitem', 'Paste'); expect(x.c.servers.map(s => s.name)).toEqual(['S', 'S (2)']); expect(x.c.httpPort(x.c.servers[1]!)).toBe(8082)
  x.c.choose(x.c.servers[1]!); await open(); await press('.sv-menu .mitem', 'Rename'); const input = $('.dialog input') as HTMLInputElement; input.value = 'S'; input.dispatchEvent(new Event('input')); expect(has('.wrong', '이미 있는')).toBe(true)
  input.value = 'B'; input.dispatchEvent(new Event('input')); await press('.dialog .button.main'); expect(x.c.servers[1]!.name).toBe('B')
  await open(); await press('.sv-menu .mitem', 'Delete'); await wait(5); expect(x.c.servers.map(s => s.name)).toEqual(['S']); expect(x.server.forget).toHaveBeenCalledTimes(1)
  await open(); await press('.sv-menu .mitem', 'Properties'); expect(x.shown.at(-1)).toBe('properties'); expect($('.ltable').textContent).toContain('hostnamelocalhostruntimeApache Tomcat v10.1')
  await open(); await press('.sv-menu .mitem', 'Clean Tomcat Work'); expect(x.server.cleanWork).toHaveBeenCalled()
  $('.sv-twist').click(); expect(s.open).toBe(false); expect(document.querySelector('.sv-mod')).toBeNull()
  x.yes.mockResolvedValueOnce(false); await x.c.remove(s); expect(x.c.servers.length).toBe(1)
})
test('run on server, state, projects while it runs, stop', async () => {
  const x = await ready(); await x.c.add('S', 'localhost', HOME); x.look({ path: ROOT + '\\admin\\web\\a.jsp', text: '' })
  await x.s.runOnServer(); expect($('.dialog h2').textContent).toBe('Run On Server'); expect(has('.sv-pane', 'Apache Tomcat v10.1 supports Jakarta EE 10 Web modules.')).toBe(true); expect($('.sv-leaf.on').textContent).toBe('SStopped')
  await fill('type filter text', 'zzz'); expect(has('.sv-pane', '맞는 서버가 없습니다')).toBe(true); await fill('type filter text', 's')
  const always = [...document.querySelectorAll<HTMLInputElement>('.dialog input[type=checkbox]')].at(-1)!; always.checked = true; always.dispatchEvent(new Event('change'))
  await press('footer button', 'Finish'); await wait(20)
  const s = x.c.servers[0]!, k = x.consoles[0]!
  expect(x.plans[0]!.plan.modules.map(m => [m.path, m.classes, m.reload])).toEqual([['/admin', [], true]]); expect(x.runs.all.at(-1)!.label).toBe('S [Apache Tomcat 10.1.63] C:\\jdk\\bin\\java.exe'); expect(k.job.command).toEqual(expect.arrayContaining(['C:\\jdk\\bin\\java.exe', '-Dx', 'Boot', 'start']))
  expect(x.c.label(s)).toBe('[Starting, Synchronized]'); k.onoutput!('org.apache.catalina.startup.Catalina.start 서버 가동'); expect($('.sv-name').textContent).toBe('S[Started, Synchronized]')
  expect(([...document.querySelectorAll('.sv-tools button')] as HTMLButtonElement[]).map(b => [b.title.split('\n')[0], b.disabled])).toEqual([['Start the server in debug mode (Ctrl+Alt+D)', true], ['Start the server (Ctrl+Alt+R)', true], ['Start the server in profile mode', true], ['Stop the server (Ctrl+Alt+S)', false], ['Publish to the server (Ctrl+Alt+P)', false]])
  // Into the running server, with what Java knows of the project.
  x.s.addRemove(s); await press('.sv-steps button', 'Add All >>'); await press('footer button', 'Finish'); await wait(20)
  expect(x.plans[1]!.running).toBe(true); expect(x.plans[1]!.plan.modules[1]).toEqual({ path: '/shop', webapp: ROOT + '\\shop\\web', classes: ['C:\\p\\shop\\classes'], jars: ['C:\\m\\junit-jupiter-api-5.jar'], reload: true, external: false })
  s.direct = true
  // Projects served from where they stand need no publishing; copied ones do, by themselves.
  x.s.saved(ROOT + '\\shop\\web\\a.jsp'); expect(x.c.sync(s)).toBe('Synchronized'); s.direct = false; s.interval = 0; x.s.saved(ROOT + '\\shop\\web\\a.jsp'); expect(x.c.sync(s)).toBe('Republish'); await wait(30); expect(x.c.sync(s)).toBe('Synchronized'); expect(x.plans.length).toBe(3)
  s.auto = 'never'; x.s.saved(ROOT + '\\shop\\web\\a.jsp'); await wait(30); expect(x.plans.length).toBe(3)
  // Where it stands cannot change under a running server.
  x.c.edit(s, { home: HOME, host: 'other' }); expect(x.c.sync(s)).toBe('Restart'); await x.c.publish(s); expect(x.plans.length).toBe(3); expect(x.told.at(-1)).toContain('다시 시작해야')
  await x.c.stop(s); expect(k.typed).toBe('\x03'); expect(k.stops).toBe(1); expect(x.c.label(s)).toBe('[Stopped, Republish]')
  // The next time there is no question.
  await x.s.runOnServer(); await wait(20); expect(document.querySelector('.dialog')).toBeNull(); expect(x.consoles.length).toBe(2)
})
test('a server that does not come up in its time is ended', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME); s.start = 1
  await x.c.start(s); await wait(1600); expect(x.consoles[0]!.code).toBe(0); expect(x.told.at(-1)).toContain('1초 안에 시작되지')
  await x.c.start(s, 'profile'); expect(x.consoles[1]!.job.command.some(a => a.startsWith('-XX:StartFlightRecording=settings=profile'))).toBe(true); expect(x.c.state(s)).toBe('Starting')
  // Its path has no folder: those may be Korean, which the recorder cannot take.
  expect(x.consoles[1]!.job.command.find(a => a.startsWith('-XX:Start'))).toMatch(/filename=logs\\profile-\d+\.jfr$/)
  x.consoles[1]!.end(1); await wait(400); expect(x.consoles.length).toBe(2) // never came up: nothing to report
  await x.c.start(s, 'profile'); x.consoles[2]!.onoutput!('at org.apache.catalina.startup.Catalina.start(Catalina.java:1)'); expect(x.c.state(s)).toBe('Starting'); x.consoles[2]!.onoutput!('INFO org.apache.catalina.startup.Catalina.st\r\n\x1b[Kart Server start\r\nup in [9] ms'); expect(x.c.state(s)).toBe('Profiling'); x.consoles[2]!.end(0); await wait(400); expect(x.consoles[3]!.job.command).toContain('lane.prof.Hot'); expect(x.consoles[3]!.job.dir).toBe('C:\\d\\base')
})
test('the settings of a server', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME); x.s.openEditor(s); await wait()
  expect([...document.querySelectorAll('.sv-editor h3')].map(e => e.textContent)).toEqual(['General Information', 'Server Locations', 'Server Options', 'Publishing', 'Timeouts', 'Ports', 'MIME Mappings'])
  const v = (l: string) => ($(`.page [aria-label="${l}"]`) as HTMLInputElement).value
  expect([v('Publishing interval (in seconds)'), v('Start (in seconds)'), v('Stop (in seconds)'), v('Tomcat admin port 포트'), v('HTTP/1.1 포트')]).toEqual(['1', '45', '15', '-1', '8081'])
  await fill('Server name', 'N'); await fill('Start (in seconds)', '60'); await fill('Stop (in seconds)', 'x'); await fill('HTTP/1.1 포트', '9090'); await wait(5)
  expect([s.name, s.start, s.stop, x.c.httpPort(s), x.pages[0]!.title, x.c.configOf(s).name]).toEqual(['N', 60, 15, 9090, 'N', 'N']); expect(v('Stop (in seconds)')).toBe('15')
  const custom = [...document.querySelectorAll<HTMLInputElement>('.page input[type=radio]')][2]!; custom.checked = true; custom.dispatchEvent(new Event('change')); await wait(5); expect(s.location).toBe('custom'); await fill('Server path', 'D:\\s'); expect(s.custom).toBe('D:\\s')
  x.yes.mockResolvedValueOnce(false); const install = [...document.querySelectorAll<HTMLInputElement>('.page input[type=radio]')][1]!; install.dispatchEvent(new Event('change')); await wait(5); expect(s.location).toBe('custom')
  await press('.link', 'server.xml'); expect(x.went.at(-1)).toBe(`C:\\d\\${s.id}\\server.xml:1`)
  await press('.sv-tabs button', 'Modules'); await press('.sv-steps button', 'Add External'); expect(button('OK').disabled).toBe(true); await fill('Document base', 'D:\\files\\upload\\'); expect(($('.dialog [aria-label="Path"]') as HTMLInputElement).value).toBe('/upload'); await fill('Path', '/a b'); expect(button('OK').disabled).toBe(true); await fill('Path', 'ext'); await press('footer button', 'OK')
  expect(s.modules.map(m => [m.path, m.dir, m.external])).toEqual([['/ext', 'D:\\files\\upload', true]]); expect(has('.sv-table', '/ext')).toBe(true)
  await press('.sv-steps button', 'Edit…'); await fill('Path', '/'); await fill('Document base', 'D:\\other'); await press('footer button', 'OK'); expect([s.modules[0]!.path, s.modules[0]!.dir]).toEqual(['/', 'D:\\other']); await press('.sv-steps button', 'Remove'); expect(s.modules).toEqual([])
  await press('.sv-steps button', 'Add Web'); expect($('.dialog h2').textContent).toBe('Add and Remove'); await press('footer button', 'Cancel')
})
test('run configurations: asked before what was written is lost; cancel stays', async () => {
  let say: boolean | null = null; const x = await ready({ keep: async () => say }), names = () => x.c.here.configs.map(c => c.kind); x.c.here.configs = []
  x.s.runConfig(); await press('.sv-branch', 'Java'); await press('[aria-label="새 구성"]'); await wait(10); expect(names()).toEqual(['java'])
  await press('footer button', 'Close'); expect(has('.dialog h2', 'Run Configurations')).toBe(true); expect(names()).toEqual(['java'])
  await press('[aria-label="새 구성"]'); await wait(10); expect(names()).toEqual(['java'])
  say = false; await press('footer button', 'Close'); await wait(10); expect(names()).toEqual([]); expect(document.querySelector('.dialog')).toBeNull()
  x.s.runConfig(); await press('.sv-branch', 'Java'); await press('[aria-label="새 구성"]'); await wait(10); say = true; await press('footer button', 'Close'); await wait(10); expect(names()).toEqual(['java'])
  // Another new one instead of the one thrown away is of the same kind, whatever stands first.
  x.c.here.configs = []; x.s.runConfig(); await press('.sv-branch', 'Apache Tomcat'); await press('[aria-label="새 구성"]'); await wait(10); await press('.sv-right button', 'Apply'); await press('.sv-branch', 'npm'); await press('[aria-label="새 구성"]'); await wait(10); say = false; await press('[aria-label="새 구성"]'); await wait(10); expect(names()).toEqual(['tomcat', 'npm'])
})
test('run configurations: make, keep, go back, use, run each kind, remove', async () => {
  const x = await ready(); await x.c.add('S', 'localhost', HOME); x.c.here.configs = []
  x.s.runConfig(); expect([...document.querySelectorAll('.sv-branch .name')].map(e => e.textContent)).toEqual(['Apache Tomcat', 'Java Application', 'JUnit', 'Maven Build', 'npm', '외부 프로그램']); expect(button('Run').disabled).toBe(true)
  const make = async (kind: string) => { await press('.sv-branch', kind); if (!$('.sv-branch', kind).getAttribute('aria-expanded')) await press('.sv-branch', kind); await press('[aria-label="새 구성"]'); await wait(10) }, labels = () => [...document.querySelectorAll('.sv-config .sv-field > span')].map(e => e.textContent)
  await make('Apache Tomcat'); expect(labels()).toEqual(['Name:', 'Server:', 'VM arguments:']); expect(has('.sv-config', '서버에 올릴 프로젝트는 Servers 뷰의 Add and Remove에서 고릅니다.')).toBe(true)
  await fill('VM arguments', '-Da=1'); expect(x.c.here.configs[0]!.v.vm).toBe(''); await press('.sv-right button', 'Revert'); expect(($('[aria-label="VM arguments"]') as HTMLInputElement).value).toBe(''); await fill('VM arguments', '-Da=1'); await press('.sv-right button', 'Apply'); expect(x.c.here.configs[0]!.v.vm).toBe('-Da=1')
  await make('Java'); expect(labels().slice(1, 4)).toEqual(['Project:', 'Main class:', 'Program arguments:']); await fill('Program arguments', 'x "y z"')
  await make('JUnit'); expect(labels().slice(1)).toEqual(['Project:', 'Test class:', 'Test runner:']); await make('Maven'); expect(labels().slice(1)).toEqual(['Base directory:', 'Goals:'])
  await make('npm'); expect(labels().slice(1)).toEqual(['폴더:', '명령:']); await make('외부'); expect(labels().slice(1)).toEqual(['Location:', 'Working Directory:', 'Arguments:']); expect(button('Run').disabled).toBe(true)
  await fill('Location', 'python.exe'); await fill('Arguments', 'merge.py'); const usual = $('.sv-config input[type=checkbox]') as HTMLInputElement; usual.checked = true; usual.dispatchEvent(new Event('change')); await press('.sv-right button', 'Apply')
  expect(x.runs.picked).toBe('config:' + x.c.here.configs[5]!.id); expect(x.runs.choices().slice(0, 6).map(c => c.side)).toEqual(['Apache Tomcat', 'Java Application', 'JUnit', 'Maven Build', 'npm', '외부 프로그램'])
  await fill('type filter text', 'go'); expect([...document.querySelectorAll('.sv-tree .sv-leaf:not(.sv-branch) .name')].map(e => e.textContent)).toEqual(['Go'])
  await press('footer button', 'Close'); x.s.runConfig(); await press('footer button', 'Run'); await wait(10); expect(x.consoles.at(-1)!.job.command.slice(-2)).toEqual(['python.exe', 'merge.py'])
  const run = async (i: number, d = false) => { await x.runs.choices()[i]!.run(d); await wait(10); return x.consoles.at(-1)!.job }
  expect((await run(1)).command.slice(-3)).toEqual(['a.Go', 'x', '"y z"'].map(w => w.replace(/"/g, ''))); expect((await run(3)).command.slice(-3)).toEqual(['&&', 'C:\\mvn.cmd', 'package']); expect((await run(4)).command.slice(-4)).toEqual(['&&', 'npm.cmd', 'run', 'dev'])
  expect((await run(0)).command).toContain('-Da=1'); void run(2); await wait(30); expect(x.consoles.at(-1)!.job.command.at(-1)).toBe('lane.junit.Runner')
  x.s.runConfig(); await press('.sv-leaf', '새 구성'); await press('[aria-label="구성 지우기"]'); expect(x.c.here.configs.length).toBe(5); expect(x.runs.picked).toBe(''); await press('.dialog .x')
})
test('tests: tree, numbers, trace, failed ones again, signs in the editor', async () => {
  const x = await ready(); expect(has('.ju-tree', '아직 실행한 테스트가 없습니다')).toBe(true); expect(has('.ju', 'Runs:')).toBe(false)
  const view = new EditorView({ parent: document.body, state: EditorState.create({ doc: T5, extensions: testLens(x.s.tests, TEST, (t, d) => void x.s.runLine(TEST, T5, t, d)) }) }); expect(view.dom.querySelectorAll('.ju-lens').length).toBe(5); expect(view.dom.textContent).not.toContain('마지막 결과')
  await press('.ju-buttons button', '다시 실행'); await wait(20)
  const k = x.consoles[0]!; expect(k.job.env!.CLASSPATH!.split(';')).toEqual(['C:\\p\\shop\\classes', 'C:\\m\\junit-jupiter-api-5.jar', 'C:\\rt\\lane-run.jar'])
  x.shown.length = 0; k.onoutput!('Lane JUn'); k.onoutput!('it: 1234;\r\n'); await wait(5); expect(x.shown).toEqual(['junit']); expect(x.asked).toEqual(['5\ta.b.게시판Test\t'])
  const add = (id: string, parent: string, name: string, method = '', type = 'a.b.게시판Test') => x.news({ event: 'add', id, parent, name, suite: method ? '' : '1', type, method }), done = (id: string, result: string, trace = '') => x.news({ event: 'end', id, result, ms: '12', message: trace.split('\n')[0] ?? '', trace })
  add('c', 'engine', '게시판Test'); add('1', 'c', '목록을_조회한다()', '목록을_조회한다'); add('2', 'c', 'many', 'many'); add('n', 'c', '안', '', 'a.b.게시판Test$안'); add('3', 'n', 'deep()', 'deep', 'a.b.게시판Test$안'); add('4', 'c', 'last()', 'last')
  x.news({ event: 'start', id: '1' }); done('1', 'ok'); done('2', 'fail', TRACE); done('3', 'error', 'java.lang.Error: x'); done('4', 'skip'); done('n', 'ok'); done('c', 'ok'); x.over(); await wait(80)
  expect($('.ju-counts').textContent).toBe('Runs: 4/4 (1 skipped)Errors: 1Failures: 1'); expect(document.querySelectorAll('.ju-counts .red').length).toBe(2); expect(($('.ju-bar span') as HTMLElement).style.width).toBe('25%')
  expect([...document.querySelectorAll('.ju-tree .name')].map(e => e.textContent)).toEqual(['게시판Test', '목록을_조회한다()', 'many', '안', 'deep()', 'last()']); expect(document.querySelectorAll('.ju-tree .ju-fail').length).toBe(4)
  expect($('.ju-trace pre').textContent).toContain('expected: <3> but was: <0>'); await press('.ju-trace .link', '게시판Test.java:10'); expect(x.went.at(-1)).toBe('게시판Test.java:10')
  await press('.ju-tree .sv-row .name', 'deep()'); expect($('.ju-trace pre').textContent).toContain('java.lang.Error: x'); await press('.ju-tree .sv-row .name', '안'); expect(has('.ju-tree', 'deep()')).toBe(false)
  expect(x.s.marks(TEST, T5)).toMatchObject({ tests: [{ result: 'ok' }, { result: 'fail' }, { result: 'error' }, { result: 'skip' }, { result: '' }], bad: [12] })
  expect(view.dom.textContent).toContain('마지막 결과: 실패'); expect(view.dom.querySelectorAll('.ju-badline').length).toBe(1)
  x.yes.mockClear(); await press('.ju-buttons button', '실패만'); await wait(20); expect(x.yes).not.toHaveBeenCalled(); expect(k.code).not.toBeNull(); x.consoles[1]!.onoutput!('Lane JUnit: 2;'); await wait(5); expect(x.asked[1]!.split('\n')).toEqual(['5\ta.b.게시판Test\tmany', '5\ta.b.게시판Test$안\tdeep']); x.over(); x.consoles[1]!.end(0); await wait(5)
  ;(view.dom.querySelectorAll('.ju-lens button')[0] as HTMLElement).click(); await wait(30); x.consoles[2]!.onoutput!('Lane JUnit: 3;'); await wait(5); expect(x.asked[2]).toBe('5\ta.b.게시판Test\t목록을_조회한다'); x.over(); x.consoles[2]!.end(0); await wait(5)
  // One that ends without a word leaves no waiting behind.
  void x.s.runTests(); await wait(20); x.consoles[3]!.end(1); await wait(300); expect(x.s.tests.running).toBe(false)
  x.s.saved(TEST); expect(x.s.marks(TEST, T5).bad).toEqual([]); view.destroy()
})

test('a second quick press starts nothing more, and each thing can be ended', async () => {
  const x = await ready(), m = x.runs.mains[0]!
  void x.runs.main(m, false); void x.runs.main(m, false); await x.runs.main(m, false); await wait(20); expect(x.consoles.length).toBe(1)
  void x.runs.tool('npm', 'dev'); await x.runs.tool('npm', 'dev'); await wait(20); expect(x.consoles.length).toBe(2)
  const s = await x.c.add('S', 'localhost', HOME); void x.c.start(s); await x.c.start(s); await wait(20); expect(x.consoles.length).toBe(3)
  x.c.setAlways(s.id); await x.c.stop(s); void x.s.runOnServer(); void x.s.runOnServer(); await wait(40); expect(x.consoles.length).toBe(4)
  void x.s.runTests(); void x.s.runTests(); await wait(30); expect(x.consoles.length).toBe(5); x.consoles[4]!.end(1); await wait(300)
  // An answer that is not wanted lets go of the button.
  x.yes.mockResolvedValueOnce(false); await x.runs.main(m, false); expect(x.consoles.length).toBe(5); await x.runs.main(m, false); expect(x.consoles.length).toBe(6)
})
test('what a program started goes with it', async () => {
  const x = await ready(); await x.runs.main(x.runs.mains[0]!, false); const k = x.consoles[0]!, r = x.runs.all[0]!
  await x.runs.stop(r); expect(k.typed).toBe('\x03'); expect(k.code).toBe(0); expect(k.stops).toBe(1)
  // One that ended by itself may have left something too.
  await x.runs.main(x.runs.mains[0]!, false); x.consoles[1]!.end(0); await x.runs.main(x.runs.mains[0]!, false); expect(x.consoles[1]!.stops).toBeGreaterThan(0)
})
test('a test that ends Java is an error, and nothing waits any more', async () => {
  const x = await ready(); void x.s.runTests(); await wait(20); x.consoles[0]!.onoutput!('Lane JUnit: 1;'); await wait(5)
  const add = (id: string, parent: string, name: string, method = '') => x.news({ event: 'add', id, parent, name, suite: method ? '' : '1', type: 'a.b.게시판Test', method })
  add('c', 'engine', '게시판Test'); add('1', 'c', 'first()', 'first'); add('2', 'c', 'many()', 'many'); add('3', 'c', 'last()', 'last')
  x.news({ event: 'start', id: 'c' }); x.news({ event: 'start', id: '1' }); x.news({ event: 'end', id: '1', result: 'ok', ms: '1', message: '', trace: '' }); x.news({ event: 'start', id: '2' }); x.broke(); x.consoles[0]!.end(3); await wait(150)
  expect(x.s.tests.running).toBe(false); expect($('.ju-counts').textContent).toContain('Errors: 1'); expect(x.told.at(-1)).toContain('종료 코드 3'); expect(x.told.at(-1)).toContain('System.exit'); expect($('.ju-trace pre').textContent).toContain('도중에 끝났습니다'); expect($('.ju-tree').textContent).not.toMatch(/실행 중|기다림/)
  // Ended by a person it is no error.
  void x.s.runTests(); await wait(20); x.consoles[1]!.onoutput!('Lane JUnit: 2;'); await wait(5); add('c', 'engine', '게시판Test'); x.news({ event: 'start', id: 'c' }); const n = x.told.length; void x.s.tests.stop(); x.broke(); await wait(150); expect(x.told.length).toBe(n); expect(x.s.tests.running).toBe(false)
})
test('ports: only plain numbers, and the one a server was started with', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME); x.s.openEditor(s); await wait()
  for (const bad of ['1e4', '0x50', ' ', '80.0']) { await fill('HTTP/1.1 포트', bad); expect(x.c.httpPort(s), bad).toBe(8081) }
  await fill('Start (in seconds)', '1e2'); expect(s.start).toBe(45)
  await x.c.start(s); await wait(10); await fill('HTTP/1.1 포트', '9090'); expect([x.c.httpPort(s), x.c.livePort(s)]).toEqual([9090, 8081])
  const asked = vi.spyOn(x.server, 'listener'); await x.c.ask(s, 'Heap', 'GC.heap_info').catch(() => undefined); expect(asked).toHaveBeenCalledWith(8081); expect(asked).not.toHaveBeenCalledWith(9090)
})
test('the address of a file of the project on its server', async () => {
  const x = await ready(), java = ROOT + '\\shop\\src\\main\\java\\A.java'; expect(x.s.urlOf(java)).toBe('')
  const s = await x.c.add('S', 'localhost', HOME, []); await x.c.place(s, x.c.modules.map(m => x.c.module(m, s)), false)
  expect([x.s.urlOf(java), x.s.urlOf(ROOT), x.s.urlOf('D:\\x'), x.s.urlOf('')]).toEqual(['http://localhost:8081/shop', expect.stringMatching(/^http:\/\/localhost:8081\/(shop|admin)$/), '', ''])
})
test('without a choice no server is named that nobody made', async () => {
  const x = await ready({ homes: false }); x.runs.info = { module: ROOT, webapp: ROOT + '\\web', maven: false, gradle: false, scripts: [], mavenCommand: '' }
  expect(x.runs.picked).toBe(''); expect(x.runs.choices().find(c => c.id === 'tomcat')!.title).toBe('Run on Server')
  const s = await x.c.add('S', 'localhost', HOME, []); expect(x.runs.picked).toBe('')
  // One with nothing on it takes the project along instead of answering 404.
  x.c.homes.set(HOME.toLowerCase(), { home: HOME, major: 10, line: '10.1', version: '10.1.63' }); await x.runs.choices().find(c => c.title === 'S')!.run(false); await wait(10); expect(s.modules.length).toBe(1); expect(x.runs.choices().find(c => c.id === x.runs.picked)!.title).toBe('S')
})
test('the settings of a new server are those of the drawing', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME); expect([s.direct, s.separate, s.reload, s.security, s.debug]).toEqual([false, false, true, false, false])
  x.s.openEditor(s); await wait(); const box = [...document.querySelectorAll<HTMLLabelElement>('.page label')].find(l => l.textContent!.includes('Enable Tomcat debug logging'))!.querySelector('input')!
  expect(box.disabled).toBe(false); box.checked = true; box.dispatchEvent(new Event('change')); expect(s.debug).toBe(true); await x.c.start(s); expect(x.plans.at(-1)!.plan.debug).toBe(true); expect(new Saved(x.box).here(ROOT).servers[0]!.debug).toBe(true)
})

test('servers of all open projects stay in sight, whichever file is open', async () => {
  const A = 'D:\\admin', x = await ready({ roots: [ROOT, A, 'D:\\none'] }), s = await x.c.add('S', 'localhost', HOME, []); await x.c.place(s, [x.c.module(x.c.modules[0]!, s)], false)
  x.s.addRemove(s); expect(list('Available')).toEqual(['admin', 'admin']); expect([...document.querySelectorAll('[aria-label="Available"] .side')].map(e => e.textContent)).toEqual(['p', '']); await press('footer button', 'Cancel')
  await x.c.start(s, 'profile'); x.consoles[0]!.onoutput!('org.apache.catalina.startup.Catalina.start')
  await x.use(A); expect($('.sv-name').textContent).toBe('S[Profiling, Synchronized]'); expect(x.c.server).toBe(s); expect(x.runs.choices().map(c => c.title)).toContain('S'); expect(x.s.folders().map(f => f.name)).toEqual(['S-config'])
  // A second one belongs to the project it was made in; both have their own settings.
  const t = await x.c.add('T', 'localhost', HOME); expect(x.c.servers.map(s => s.name)).toEqual(['S', 'T']); expect(new Saved(x.box).here(A).servers.map(s => s.name)).toEqual(['T'])
  // The project of the running one is closed: it can still be stopped, and goes then.
  x.roots.splice(0, 1); await x.use(A); expect(x.c.servers.map(s => s.name)).toEqual(['T', 'S']); x.c.choose(s); await press('.sv-tools button[title^="Stop"]'); await wait(20); expect(x.consoles[0]!.typed).toBe('\x03'); expect(x.c.servers.map(s => s.name)).toEqual(['T'])
  x.s.openEditor(t); await x.c.remove(t); expect(x.removed).toEqual([['T', `C:\\d\\${t.id}`]]); expect(x.c.servers.length).toBe(0)
})
test('Stop while it is made ready: Tomcat is not started, and the next Start works', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME, []); await x.c.place(s, [x.c.module(x.c.modules[0]!, s)], false); const command = vi.mocked(x.java.command)
  let done: () => void = () => undefined; const usual = command.getMockImplementation()!
  command.mockImplementationOnce((async (...a: Parameters<typeof usual>) => { await new Promise<void>(r => { done = r }); return usual(...a) }) as never)
  const going = x.c.start(s); await wait(10); expect(x.c.label(s)).toContain('Starting'); await press('.sv-tools button[title^="Stop"]'); done(); await going
  expect(x.consoles.length).toBe(0); expect(x.c.label(s)).toContain('Stopped'); expect(document.querySelector('.sv-failed')).toBeNull()
  await x.c.start(s); expect(x.consoles.length).toBe(1)
})
test('why a server did not start stays on screen', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME, []); await x.c.place(s, [x.c.module(x.c.modules[0]!, s)], false); const command = vi.mocked(x.java.command)
  let fail: (e: Error) => void = () => undefined; command.mockImplementationOnce((() => new Promise((_d, f) => { fail = f })) as never)
  const going = x.c.start(s).catch(() => undefined); await wait(10); expect($('.sv-name').textContent).toContain('Starting'); expect($('.sv-list').textContent).toContain('클래스 경로를 얻는 중…')
  fail(new Error('A.java is a non-project file, only syntax errors are reported')); await going; expect($('.sv-name').textContent).toContain('Stopped'); expect($('.sv-failed').textContent).toContain('non-project file'); x.c.changed(); expect($('.sv-failed').textContent).toContain('shop')
  await x.c.start(s); expect(document.querySelector('.sv-failed')).toBeNull(); x.consoles[0]!.end(1); await wait(250); expect($('.sv-failed').textContent).toContain('종료 코드 1')
  await x.c.start(s); x.consoles[1]!.onoutput!('org.apache.catalina.startup.Catalina.start'); await x.c.stop(s); await wait(250); expect(document.querySelector('.sv-failed')).toBeNull()
})

test('pictures have the colours of the mockup, and a server that stands says nothing extra', async () => {
  const x = await ready(), s = await x.c.add('S', 'localhost', HOME, []); await x.c.place(s, [x.c.module(x.c.modules[0]!, s)], false)
  const ink = (css: string) => [...$(css).querySelectorAll('path, rect')].map(p => p.getAttribute('stroke') ?? p.getAttribute('fill'))
  expect(ink('.sv-name')).toEqual(['#1F9D6B']); expect(ink('.sv-mod')).toEqual(['#4A84F0'])
  await press('.sv-name'); expect([ink('.mitem[aria-haspopup]'), ...['Debug', 'Start', 'Profile', 'Stop', 'Publish'].map(t => { const e = $('.sv-menu .mitem .name', t).parentElement!; return [...e.querySelectorAll('.mtick path, .mtick rect')].map(p => p.getAttribute('stroke') ?? p.getAttribute('fill')) })]).toEqual([[], ['#E07A2F'], ['#1F9D6B'], ['currentColor'], ['#D8404E'], ['currentColor']])
  document.body.replaceChildren(); x.s.openEditor(s); expect(document.querySelector('.sv-says')).toBeNull(); expect(($('[aria-label="Runtime Environment"]') as HTMLSelectElement).selectedOptions[0]!.textContent).toBe('Apache Tomcat v10.1')
})
