import type { Java } from '../java'
import { toUri } from '../lsp'
import { base, folder, key } from '../paths'
import type { Link } from '../rpc'
import type { Run, Runs } from '../runs'
import { errorText, type Host, type Place } from '../types'
import { linesOf, scan, type TestFile } from './scan'

export type Result = 'ok' | 'fail' | 'error' | 'skip'
export interface TestNode { id: string; parent: string; name: string; suite: boolean; type: string; method: string; state: '' | 'run' | Result; ms: number; message: string; trace: string; kids: TestNode[]; open: boolean }
/** One thing to run; an empty method means the whole class. */
export interface Chosen { path: string; kind: 4 | 5; type: string; method: string }
/** What the editor shows on the lines of a file. */
export interface LineTest { /** the line to stand above, from 1 */ at: number; line: number; name: string; type: string; result: Result | '' }
export interface Marks { tests: LineTest[]; /** lines whose check did not hold */ bad: number[] }
export interface TestNeeds { host: Pick<Host, 'findText' | 'read' | 'java'>; runs: Runs; java: Java; root(): string; tell(text: string): void; /** The view with the results comes into sight. */ show(): void; showDebug(): void }
interface News { event: string; id: string; parent: string; name: string; suite: string; type: string; method: string; result: Result; ms: string; message: string; trace: string }

const worst: Record<Result, number> = { ok: 0, skip: 1, fail: 2, error: 3 }
/** The folder of the project a source file belongs to. */
export const projectOf = (path: string) => /^(.*?)[\\/]src[\\/]/i.exec(path)?.[1] ?? folder(path)

/** Runs tests with the JUnit of the project and keeps what came out. */
export class Tests {
  roots: TestNode[] = []
  private nodes = new Map<string, TestNode>()
  chosen: TestNode | null = null
  running = false
  /** Why nothing could be run. */
  note = ''
  private last: { picks: Chosen[]; debug: boolean } | null = null
  private results = new Map<string, Result>()
  private bad = new Map<string, Set<number>>()
  private paths = new Map<string, string>()
  private turn = 0
  /** The program of the tests said that it was through. */
  private through = false
  readonly watch = new Set<() => void>()
  constructor(private need: TestNeeds) {}
  private changed() { for (const w of [...this.watch]) w() }
  reset() { this.turn++; this.roots = []; this.nodes.clear(); this.chosen = null; this.running = false; this.note = ''; this.last = null; this.results.clear(); this.bad.clear(); this.paths.clear(); this.changed() }

  get all() { return [...this.nodes.values()].filter(n => !n.suite) }
  get counts() {
    const t = this.all, n = (s: string) => t.filter(x => x.state === s).length, broken = [...this.nodes.values()].filter(x => x.suite && (x.state === 'error' || x.state === 'fail')).length
    return { total: t.length, runs: t.filter(x => x.state && x.state !== 'run').length, errors: n('error') + broken, failures: n('fail'), skipped: n('skip'), passed: n('ok') }
  }
  /** Every test class of the opened folder. */
  async find(): Promise<Chosen[]> {
    const { host } = this.need, got = await host.findText(this.need.root(), { text: '@(?:[\\w.]+\\.)?(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\\b|extends\\s+(?:junit\\.framework\\.)?TestCase\\b', case: true, word: false, regex: true, files: '*.java' }, 20_000)
    const files = [...new Set(got.hits.map(h => h.path))], picks: Chosen[] = []
    // A few at a time, so that a large project does not open all its files at once.
    for (let i = 0; i < files.length; i += 16) for (const [n, t] of (await Promise.all(files.slice(i, i + 16).map(p => host.read(p).then(f => scan(f.text), () => null)))).entries()) if (t) picks.push({ path: files[i + n]!, kind: t.kind, type: t.type, method: '' })
    return picks.sort((a, b) => a.type < b.type ? -1 : 1)
  }
  async runAll(debug = false) {
    const picks = await this.need.runs.step('테스트를 찾는 중', () => this.find())
    if (!picks.length) throw new Error('테스트를 찾지 못했습니다. @Test가 붙은 메서드가 있는 클래스를 만드세요.')
    await this.run(picks, debug)
  }
  /** The tests of one file, or one method of it. */
  async runFile(path: string, text: string, method?: { type: string; name: string }, debug = false) {
    const t = scan(text)
    if (!t) throw new Error(`${base(path)}에 테스트가 없습니다.`)
    await this.run([{ path, kind: t.kind, type: method?.type ?? t.type, method: method?.name ?? '' }], debug)
  }
  /** What ran last once more; everything when nothing ran yet. */
  async again(debug = this.last?.debug ?? false) { if (this.last) await this.run(this.last.picks, debug); else await this.runAll(debug) }
  get failed(): Chosen[] {
    const seen = new Set<string>(), picks: Chosen[] = []
    for (const n of this.nodes.values()) if (n.state === 'fail' || n.state === 'error') {
      const p = this.pickOf(n)
      if (p && !seen.has(p.type + '#' + p.method)) { seen.add(p.type + '#' + p.method); picks.push(p) }
    }
    return picks.filter(p => !p.method || !seen.has(p.type + '#'))
  }
  async runFailed(debug = false) { const f = this.failed; if (!f.length) throw new Error('실패한 테스트가 없습니다.'); await this.run(f, debug, false) }
  pickOf(n: TestNode): Chosen | null {
    let at: TestNode | undefined = n
    while (at && !at.type) at = this.nodes.get(at.parent)
    const path = at && this.paths.get(at.type.split('$')[0]!)
    return at && path ? { path, kind: this.last?.picks.find(p => p.path === path)?.kind ?? 5, type: at.type, method: at.method } : null
  }
  runNode(n: TestNode, debug = false) { const p = this.pickOf(n); if (!p) throw new Error('이 항목의 소스를 찾지 못했습니다. 모든 테스트를 다시 실행하세요.'); return this.run([p], debug, false) }
  stop() { const r = this.need.runs.all.find(r => r.id === 'junit'); return r ? this.need.runs.stop(r) : undefined }

  /** `keep`: this is what "again" repeats. */
  async run(picks: Chosen[], debug = false, keep = true) {
    const { runs } = this.need
    // The results are there a moment before the program behind them is gone; that is nothing to ask about.
    const old = this.running ? undefined : runs.running.find(r => r.id === 'junit')
    if (old) await runs.stop(old, 1)
    if (runs.busy) return
    const leave = runs.enter('junit')
    if (!leave) return
    try { await this.begin(picks, debug, keep, leave) } finally { leave() }
  }
  /** `leave` is called when the program of the tests is there; from then on another start is a new wish. */
  private async begin(picks: Chosen[], debug: boolean, keep: boolean, leave: () => void) {
    const { runs, host } = this.need
    if (!await runs.free('junit') || !await runs.build()) return
    const turn = ++this.turn, again = () => this.run(picks, debug, keep)
    if (keep || !this.last) this.last = { picks, debug }
    this.roots = []; this.nodes.clear(); this.chosen = null; this.note = ''; this.running = true
    for (const p of picks) { this.paths.set(p.type.split('$')[0]!, p.path); this.bad.delete(key(p.path)) }
    this.need.show(); this.changed()
    const seen = new Set<string>()
    try {
      const jar = (await host.java.info(this.need.root(), [])).runtime + '\\lane-run.jar'
      const projects = new Map<string, Chosen[]>()
      for (const p of picks) { const k = key(projectOf(p.path)); projects.set(k, [...projects.get(k) ?? [], p]) }
      // Each project has its own class path, so each has its own Java; one after the other.
      for (const mine of projects.values()) {
        if (turn !== this.turn) return
        const dir = projectOf(mine[0]!.path), cp = await runs.step('테스트를 준비하는 중', () => runs.classPath(toUri(mine[0]!.path), 'test'))
        if (!cp.jars.some(j => /[\\/](?:org\.)?junit[-_\w.]*\.jar$/i.test(j))) throw new Error(`${base(dir)} 프로젝트의 클래스 경로에 JUnit이 없습니다. pom.xml이나 build.gradle의 test 의존성에 더하세요.`)
        await this.one(turn, mine, seen, { exe: `${cp.jdk}\\bin\\java.exe`, dir, classPath: [...cp.classes, ...cp.jars, jar], debug, again, leave })
        // Whoever stopped it does not want the next project either.
        if (runs.all.find(r => r.id === 'junit')?.stopped) break
      }
    } catch (e) { if (turn === this.turn) this.note = errorText(e); throw e } finally {
      if (turn === this.turn) {
        this.running = false
        for (const n of this.nodes.values()) if (n.state === 'run') n.state = ''
        this.chosen ??= [...this.nodes.values()].find(n => !n.suite && (n.state === 'fail' || n.state === 'error')) ?? [...this.nodes.values()].find(n => n.state === 'error') ?? null
        this.changed()
      }
    }
  }
  private async one(turn: number, picks: Chosen[], seen: Set<string>, job: { exe: string; dir: string; classPath: string[]; debug: boolean; again: () => Promise<void>; leave: () => void }) {
    const { leave, ...java } = job
    let heard = '', done = false, link: Link | null = null, run = null as Run | null
    this.through = false
    const ask = picks.map(p => `${p.kind}\t${p.type}\t${p.method}`).join('\n')
    await new Promise<void>((over, fail) => {
      const end = () => { if (done) return; done = true; clearInterval(look); void link?.stop().catch(() => undefined); over() }
      // It may end before it ever said its port.
      const look = setInterval(() => { if (run?.ended && !link) end() }, 200)
      const hear = (text: string) => {
        if (link || heard.length > 60_000) return
        heard += text
        const port = Number(/Lane JUnit: (\d+);/.exec(heard)?.[1] ?? 0)
        if (!port) return
        // The console came to the front when it started; what is waited for are the results.
        this.need.show()
        heard = 'x'.repeat(60_001)
        this.need.host.java.connect(port, m => { if (turn === this.turn) this.take(JSON.parse(m) as News, seen) }, end).then(l => { link = l; return l.send(ask) }).catch(e => { if (!done) { done = true; clearInterval(look); fail(new Error(errorText(e))) } })
      }
      this.need.runs.launch({ id: 'junit', title: 'JUnit', url: '', ...java, vm: ['-ea', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-Dsun.stdout.encoding=UTF-8', '-Dsun.stderr.encoding=UTF-8'], main: 'lane.junit.Runner', args: [], hear }).then(r => { run = r; leave() }, e => { if (!done) { done = true; clearInterval(look); fail(e) } })
    })
    if (this.through || turn !== this.turn) return
    // The line to it breaks a moment before its end is known.
    for (let i = 0; i < 60 && !run?.ended; i++) await new Promise(r => setTimeout(r, 50))
    if (turn === this.turn && !run?.stopped) this.broke(run?.console.code ?? null)
  }
  /** Java went away in the middle: what ran then is at fault, and nobody may take the rest for passed. */
  private broke(code: number | null) {
    const why = `테스트를 실행하던 Java가 도중에 끝났습니다${code === null ? '' : `(종료 코드 ${code})`}. 테스트나 테스트가 부른 코드에 System.exit가 있는지 확인하세요. 남은 테스트는 실행하지 않았습니다.`
    const on = [...this.nodes.values()].filter(n => n.state === 'run'), deep = on.filter(n => !n.kids.some(k => on.includes(k)))
    for (const n of deep.length ? deep : this.roots.slice(0, 1)) { Object.assign(n, { state: 'error', message: why, trace: why }); if (n.method) this.results.set(`${n.type}#${n.method}`, 'error') }
    if (!this.nodes.size) this.note = why
    this.need.tell(why); this.changed()
  }
  private take(n: News, seen: Set<string>) {
    if (n.event === 'done') { this.through = true; return }
    if (n.event === 'add') {
      const old = this.nodes.get(n.id)
      if (old) return
      const node: TestNode = { id: n.id, parent: n.parent, name: n.name, suite: !!n.suite, type: n.type, method: n.method, state: '', ms: 0, message: '', trace: '', kids: [], open: true }
      this.nodes.set(n.id, node); (this.nodes.get(n.parent)?.kids ?? this.roots).push(node)
    }
    const node = this.nodes.get(n.id)
    if (n.event === 'start' && node) node.state = 'run'
    if (n.event === 'end' && node) {
      Object.assign(node, { state: n.result, ms: Number(n.ms), message: n.message, trace: n.trace })
      if (node.method) {
        // Of a method that runs several times the worst counts.
        const k = `${node.type}#${node.method}`, was = this.results.get(k)
        if (!seen.has(k) || was === undefined || worst[n.result] > worst[was]) this.results.set(k, n.result)
        seen.add(k)
      }
      const top = node.type.split('$')[0]!, path = this.paths.get(top)
      if (path && (n.result === 'fail' || n.result === 'error')) { const l = linesOf(n.trace, top)[0]; if (l) { const s = this.bad.get(key(path)) ?? new Set<number>(); s.add(l); this.bad.set(key(path), s) } }
    }
    this.changed()
  }
  /** For the editor: what to show on the lines of this text. */
  marks(path: string, text: string): Marks {
    const t = /\.java$/i.test(path) ? scan(text) : null
    return { tests: t?.tests.map(m => ({ at: m.at, line: m.line, name: m.name, type: m.type, result: this.results.get(`${m.type}#${m.name}`) ?? '' })) ?? [], bad: [...this.bad.get(key(path)) ?? []].sort((a, b) => a - b) }
  }
  /** The text changed, so the lines of the last run may stand elsewhere. */
  edited(path: string) { if (this.bad.delete(key(path))) this.changed() }
  /** Where a test stands in its source; where it failed when it did. */
  async place(n: TestNode): Promise<Place | null> {
    const p = this.pickOf(n)
    if (!p) return null
    const bad = n.trace ? linesOf(n.trace, p.type.split('$')[0]!)[0] : 0, t: TestFile | null = bad ? null : scan((await this.need.host.read(p.path)).text)
    return { path: p.path, line: bad || (t?.tests.find(m => m.type === p.type && m.name === p.method)?.line ?? t?.line ?? 1), col: 0 }
  }
}
