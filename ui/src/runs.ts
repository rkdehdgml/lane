import { josa } from './josa'
import type { Console, Job } from './console'
import { type Break, Debug, type Frame } from './debug'
import type { Java } from './java'
import { toUri } from './lsp'
import { base, below, folder, key } from './paths'
import { errorText, type Host, type ProjectInfo } from './types'

export interface RunSaved { home: string; port: number; context: string; vm: string; mvn: string; /** what the button of the top line starts */ pick: string; args: Record<string, { args: string; vm: string }> }
export function savedRun(x: unknown): RunSaved {
  const o = (x && typeof x === 'object' ? x : {}) as Partial<Record<keyof RunSaved, unknown>>, t = (v: unknown, d = '') => typeof v === 'string' ? v : d
  const args = o.args && typeof o.args === 'object' ? Object.fromEntries(Object.entries(o.args).slice(-50).map(([k, v]) => [k, { args: t(v?.args), vm: t(v?.vm) }])) : {}
  return { home: t(o.home), port: Number.isInteger(o.port) && (o.port as number) > 0 && (o.port as number) < 65536 ? o.port as number : 8080, context: t(o.context, '/'), vm: t(o.vm), mvn: t(o.mvn), pick: t(o.pick), args }
}
export interface Main { name: string; path: string; line: number }
/** Something that can be started by its name. */
export interface Choice { id: string; title: string; side: string; debugs: boolean; /** a server that has the opened project */ own?: boolean; run: (debug: boolean) => Promise<void> }
/** A Java program to start. */
export interface JavaJob { id: string; title: string; url: string; debug: boolean; again: () => Promise<void>; exe: string; dir: string; classPath: string[]; vm: string[]; main: string; args: string[]; /** the first line of its console */ say?: string; /** hears its output */ hear?: (text: string) => void; /** the projects in it, each at its path */ modules?: { context: string; dir: string }[] }
/** One thing that runs or has run. */
export interface Run { id: string; title: string; console: Console; url: string; up: boolean; ended: boolean; /** a person ended it */ stopped?: boolean; /** what it is, above its output */ label?: string; debug: Debug | null; again: () => Promise<void> }
export interface RunNeeds {
  host: Pick<Host, 'findText' | 'project' | 'tomcat' | 'java' | 'read'>
  java: Java
  root(): string
  saved(): RunSaved
  keep(change: Partial<RunSaved>): void
  jdk(): string
  settingsXml(): string
  breaks(): Break[]
  makeConsole(): Promise<Console>
  /** Puts the output on screen. */
  show(run: Run): void
  /** Saves what is open; false to stay. */
  save(): Promise<boolean>
  ask(title: string, text: string, yes: string): Promise<boolean>
  tell(text: string): void
  /** Hears of what other programs wrote. */
  outside?(): Promise<void>
  changed(): void
  /** Where the program stands now; null when it runs. */
  /** exceptions to stop at */
  traps?(): string[]
  stand(frame: Frame | null): void
  /** Named configurations; they stand before what is found by itself. */
  more?(): Choice[]
  /** Everything was compiled just now. */
  built?(): void
}

/** Splits what is written in an arguments field: spaces separate, quotes hold together. */
export const words = (text: string) => [...text.matchAll(/(?:[^\s"]|"[^"]*(?:"|$))+/g)].map(m => m[0].replace(/"/g, ''))
/** Under cmd with UTF-8, so that Korean output is right whatever the console was set to. */
export function utf8(command: string[], call = false): string[] {
  // Words with spaces get quotes on the way; in the others cmd's own signs need a caret.
  return ['cmd.exe', '/d', '/c', 'chcp', '65001', '>nul', '&&', ...call ? ['call'] : [], ...command.map(w => /[\s"]/.test(w) ? w : w.replace(/[&|<>^()%!]/g, '^$&'))]
}
/** cmd's own signs, where its quotes do not hold them. */
const carets = (line: string) => { let on = false; return line.replace(/["&|<>^()]/g, c => { if (c === '"') on = !on; return c === '"' || on ? c : '^' + c }) }
/** One word as a program takes its arguments apart; a .bat hands quotes on only when they are doubled. */
const quoted = (w: string, bat: boolean) => carets(`"${w.replace(/(\\*)"/g, bat ? '$1$1""' : '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`)
/** Like `utf8`, for any word. What cmd would misread goes through a variable, for what comes out of one is not looked at for variables again. A .bat reads its line a second time, so there the signs need quotes.
 *  `say` is printed before anything else, by the console itself: what the page writes there is wiped away when the console starts. */
export function shellJob(command: string[], bat = false, say = ''): { command: string[]; env: Record<string, string> } {
  const env: Record<string, string> = {}
  const line = command.map((w, i) => {
    if (bat ? /^[^\s"&|<>^()%!]+$/.test(w) : !/[\s"]/.test(w) || !/[%"]/.test(w)) return bat ? w : utf8([w]).at(-1)!
    env[`LANE_A${i}`] = quoted(w, bat)
    return `%LANE_A${i}%`
  })
  if (say) env.LANE_SAY = say.replace(/[\r\n]+/g, ' ').replace(/[&|<>^()"]/g, '^$&')
  return { command: [...utf8([]), ...say ? ['echo', '%LANE_SAY%', '&&'] : [], ...line], env }
}
export const plain = (s: string) => s.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|.)/g, '').replace(/[\r\n]/g, '')

/** A job for `Console.run`. */
export const shell = (command: string[], bat: boolean, dir: string, env: Record<string, string> = {}): Job => { const j = shellJob(command, bat); return { command: j.command, dir, env: { ...env, ...j.env } } }

/** Tomcat 10 renamed javax.servlet to jakarta.servlet; the wrong one starts but answers 404 to everything. "" when they fit. */
export function misfit(jars: string[], major: number) {
  const old = jars.some(j => /[\\/](javax\.servlet-api|servlet-api)-[\d.]+\.jar$/i.test(j)), young = jars.some(j => /[\\/]jakarta\.servlet-api-([5-9]|\d\d)[\d.]*\.jar$/i.test(j))
  if (!major || old === young || (old ? major < 10 : major >= 10)) return ''
  return old ? `이 프로젝트는 javax.servlet을 씁니다. Tomcat ${major}에서는 돌지 않으니 Tomcat 9 이하를 고르세요.` : `이 프로젝트는 jakarta.servlet을 씁니다. Tomcat ${major}에서는 돌지 않으니 Tomcat 10 이상을 고르세요.`
}

export class Runs {
  readonly all: Run[] = []
  info: ProjectInfo | null = null
  mains: Main[] = []
  busy = ''
  private turn = 0
  /** Others who want to know when something starts, ends or changes. */
  readonly watch = new Set<() => void>()
  constructor(private need: RunNeeds) {}
  private entering = ''
  /** From the press of a button until its program is there: a second press in between means the same. Gives what to call afterwards, or null for such a second press. */
  enter(id: string): (() => void) | null {
    if (this.entering === id) return null
    if (this.entering) throw new Error('다른 것을 시작하는 중입니다. 시작된 뒤에 다시 누르세요.')
    this.entering = id
    let open = true
    return () => { if (open) { open = false; if (this.entering === id) this.entering = '' } }
  }
  async single(id: string, run: () => Promise<void>) { const leave = this.enter(id); if (leave) try { await run() } finally { leave() } }
  private changed() { this.need.changed(); for (const w of this.watch) w() }
  reset() { this.turn++; for (const r of this.all.splice(0)) { r.debug?.stop(); r.ended = true } this.info = null; this.mains = []; this.busy = ''; this.entering = ''; this.held() }
  get debug() { return this.all.find(r => r.debug?.stopped)?.debug ?? this.all.find(r => r.debug && !r.debug.over)?.debug ?? null }
  get running() { return this.all.filter(r => !r.ended) }

  /** What can be started here. */
  async load() {
    const root = this.need.root(), turn = this.turn
    const [info, found] = await Promise.all([this.need.host.project(root), this.need.host.findText(root, { text: '\\bstatic\\s+(?:final\\s+|public\\s+)*void\\s+main\\s*\\(', case: true, word: false, regex: true, files: '*.java' }, 300)])
    // Another project may be the present one by now.
    if (turn !== this.turn || root !== this.need.root()) return
    this.info = info
    this.mains = found.hits.filter(x => !/^\s*(\/\/|\*)/.test(x.text)).map(x => {
      const m = /[\\/](?:src[\\/](?:main|test)[\\/]java|src)[\\/](.*)\.java$/i.exec(x.path)
      return { name: m ? m[1]!.replace(/[\\/]/g, '.') : base(x.path).replace(/\.java$/i, ''), path: x.path, line: x.line }
    }).sort((a, b) => a.name < b.name ? -1 : 1)
    this.changed()
  }
  /** Everything that can be started here, for the list in the top line. */
  choices(): Choice[] { return [...this.named, ...this.found()] }
  get named() { return this.need.more?.() ?? [] }
  private found(): Choice[] {
    const i = this.info, s = this.need.saved(), tool = (kind: 'maven' | 'gradle' | 'npm', name: string, what: string) => ({ id: `${kind}:${what}`, title: `${name} ${what}`, side: name, debugs: false, run: () => this.tool(kind, what) }) as Choice
    return !i ? [] : [
      ...i.webapp ? [{ id: 'tomcat', title: s.home ? base(s.home) : 'Run on Server', side: s.home ? `포트 ${s.port}` : '서버를 고르거나 만듭니다', debugs: true, run: (d: boolean) => this.tomcat(d) }] : [],
      ...this.mains.slice(0, 60).map(m => ({ id: 'main:' + m.name, title: m.name.split('.').at(-1)!, side: 'Java Application', debugs: true, run: (d: boolean) => this.main(m, d) })),
      ...i.maven && (s.mvn || i.mavenCommand) ? ['compile', 'test', 'package -DskipTests', 'clean'].map(g => tool('maven', 'Maven', g)) : [],
      ...i.gradle ? ['build', 'test', 'clean'].map(g => tool('gradle', 'Gradle', g)) : [], ...i.scripts.map(n => tool('npm', 'npm', n)),
    ]
  }
  /** What a person chose; "" for nothing. */
  get chosen() { return this.need.saved().pick }
  /** What the button starts. Without a choice only something that is really there: a server that was made, or the only thing there is. */
  get picked() {
    const all = this.choices(), p = this.chosen, there = (id: string) => all.some(c => c.id === id)
    if (p !== 'tomcat' && there(p)) return p
    const server = all.find(c => c.id !== 'tomcat' && c.side === 'Apache Tomcat' && c.own)
    if (server && (p === 'tomcat' || this.info?.webapp)) return server.id
    return there('tomcat') && (p === 'tomcat' || this.hasServer) ? 'tomcat' : all.length === 1 && all[0]!.id !== 'tomcat' ? all[0]!.id : ''
  }
  pick(id: string) { this.need.keep({ pick: id }) }
  get maven() { return this.need.saved().mvn || this.info?.mavenCommand || '' }
  get hasServer() { return !!this.need.saved().home }
  private held() { this.need.java.held = this.all.filter(r => r.debug && !r.debug.over).length }
  async step<T>(what: string, run: () => Promise<T>): Promise<T> { this.busy = what; this.changed(); try { return await run() } finally { this.busy = ''; this.changed() } }

  /** Saves, waits for Java and compiles. False: not to be started. */
  async build() {
    if (!await this.need.save()) return false
    const { java } = this.need
    await this.step('Java 분석을 기다리는 중', () => java.start())
    await this.need.outside?.()
    // 0 failed, 1 fine, 2 with errors, 3 cancelled
    const got = await this.step('컴파일하는 중', () => java.ask<number>('java/buildWorkspace', false as unknown as object))
    if (got === 1) { this.need.built?.(); return true }
    return this.need.ask('컴파일 오류가 있습니다', '오류가 있는 클래스는 실행 중에 멈출 수 있습니다. 문제 목록(Alt+6)에서 볼 수 있습니다.', '그래도 실행')
  }
  async main(m: Main, debug: boolean) {
    if (!this.busy) await this.single('main:' + m.name, () => this.mainNow(m, debug))
  }
  private async mainNow(m: Main, debug: boolean) {
    const id = 'main:' + m.name
    if (!await this.free(id) || !await this.build()) return
    const { java } = this.need, all = await java.command<{ mainClass: string; projectName: string; filePath?: string }[]>('vscode.java.resolveMainClass')
    const hit = all.find(x => x.filePath && key(x.filePath) === key(m.path)) ?? all.find(x => x.mainClass === m.name)
    if (!hit) throw new Error(`${m.name} 클래스를 프로젝트에서 찾지 못했습니다. 소스 폴더와 문제 목록을 확인하세요.`)
    const [modules, classes] = await java.command<[string[], string[]]>('vscode.java.resolveClasspath', hit.mainClass, hit.projectName)
    const exe = await java.command<string>('vscode.java.resolveJavaExecutable', hit.mainClass, hit.projectName), own = this.need.saved().args[m.name] ?? { args: '', vm: '' }
    const dir = /^(.*?)[\\/]src[\\/]/i.exec(m.path)?.[1] ?? folder(m.path)
    await this.launch({ id, title: base(m.path).replace(/\.java$/i, ''), url: '', debug, again: () => this.main(m, debug), exe, dir, classPath: [...classes, ...modules],
      vm: ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-Dsun.stdout.encoding=UTF-8', '-Dsun.stderr.encoding=UTF-8', ...words(own.vm)], main: hit.mainClass, args: words(own.args) })
  }
  /** What a project needs to run, and the JDK it is made for. `uri` is the project or one of its files. */
  async classPath(uri: string, scope: 'runtime' | 'test') {
    const { java } = this.need, vmKey = 'org.eclipse.jdt.ls.core.vm.location'
    const [set, cp] = await Promise.all([java.command<Record<string, string>>('java.project.getSettings', uri, [vmKey]), java.command<{ classpaths: string[]; modulepaths?: string[] }>('java.project.getClasspaths', uri, JSON.stringify({ scope }))])
    const jdk = set[vmKey]?.replace(/[\\/]+$/, ''), all = [...cp.classpaths, ...cp.modulepaths ?? []]
    if (!jdk) throw new Error('이 프로젝트의 JDK를 찾지 못했습니다. 설정에서 JDK를 고르세요.')
    return { jdk, all, jars: all.filter(c => /\.jar$/i.test(c)), classes: all.filter(c => !/\.(jar|zip)$/i.test(c)) }
  }
  async tomcat(debug: boolean) { if (!this.busy) await this.single('tomcat', () => this.tomcatNow(debug)) }
  private async tomcatNow(debug: boolean) {
    const s = this.need.saved(), p = this.info
    if (!p?.webapp || !s.home || !await this.free('tomcat') || !await this.build()) return
    const { jdk, jars, classes } = await this.classPath(toUri(p.module), 'runtime')
    const t = await this.need.host.tomcat(this.need.root(), { home: s.home, port: s.port, context: s.context, webapp: p.webapp, classes, jars, jdk })
    const why = misfit(jars, t.major)
    if (why && !await this.need.ask('Tomcat 버전이 맞지 않습니다', why, '그래도 실행')) return
    await this.launch({ id: 'tomcat', title: 'Tomcat', url: t.url, debug, again: () => this.tomcat(debug), exe: `${jdk}\\bin\\java.exe`, dir: t.base, classPath: t.classPath, vm: [...t.vmArgs, ...words(s.vm)], main: t.main, args: ['start'] })
  }
  /** Maven, Gradle and npm. */
  async tool(kind: 'maven' | 'gradle' | 'npm', what: string) { if (!this.busy) await this.single(`${kind}:${what}`, () => this.toolNow(kind, what)) }
  private async toolNow(kind: 'maven' | 'gradle' | 'npm', what: string) {
    const root = this.need.root(), id = `${kind}:${what}`, s = this.need.saved(), xml = this.need.settingsXml()
    if (!await this.free(id) || !await this.need.save()) return
    const env: Record<string, string> = {}
    if (kind !== 'npm') { const i = await this.need.host.java.info(root, this.need.jdk() ? [this.need.jdk()] : []), jdk = this.need.jdk() || i.jdks[0]?.path; if (jdk) env.JAVA_HOME = jdk; env.MAVEN_OPTS = '-Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8' }
    const command = kind === 'maven' ? [s.mvn || this.info?.mavenCommand || 'mvn.cmd', ...xml ? ['-s', xml] : [], ...words(what)] : kind === 'gradle' ? [root + '\\gradlew.bat', ...words(what)] : ['npm.cmd', 'run', what]
    await this.start({ id, title: `${kind === 'npm' ? 'npm' : kind === 'maven' ? 'Maven' : 'Gradle'} ${what}`, url: '', again: () => this.tool(kind, what) }, shell(command, true, root, env))
  }
  async free(id: string) {
    const old = this.running.find(r => r.id === id)
    if (!old) return true
    if (!await this.need.ask('이미 실행 중입니다', `${josa(old.title, '을')} 끝내고 다시 실행할까요?`, '다시 실행')) return false
    await this.stop(old)
    return true
  }
  async launch(p: JavaJob): Promise<Run> {
    let heard = '', told = false, listening: (port: number) => void = () => undefined
    const port = new Promise<number>(done => { listening = done })
    const job = shellJob([p.exe, ...p.vm, ...p.debug ? ['-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:0'] : [], p.main, ...p.args], false)
    const run = await this.start({ id: p.id, title: p.title, url: p.url, again: p.again, label: p.say ?? `${p.title} [Java Application] ${p.exe}` }, {
      command: job.command, dir: p.dir,
      // By this way there is no limit to its length that a command line would have, for any Java.
      env: { ...job.env, CLASSPATH: p.classPath.join(';') },
    }, text => {
      p.hear?.(text)
      if (!p.debug || heard.length > 60_000) return
      heard += text
      if (told) return
      const at = () => Number(/dt_socket at address: (?:[\w.]+:)?(\d+)/.exec(plain(heard))?.[1] ?? 0)
      // The rest of the number may still be on its way.
      if (at()) { told = true; setTimeout(() => listening(at()), 150) }
    })
    if (!p.debug) return run
    const ended = new Promise<number>(done => { const t = setInterval(() => { if (run.ended) { clearInterval(t); done(0) } }, 200); void port.then(() => clearInterval(t)) })
    const at = await Promise.race([port, ended])
    if (!at) throw new Error(`${josa(p.title, '이')} 시작하자마자 끝났습니다. 아래 출력을 확인하세요.`)
    const d = new Debug({ breaks: this.need.breaks, traps: () => this.need.traps?.() ?? [], settings: j => this.need.java.command('vscode.java.updateDebugSettings', j), path: s => /^(jdt|file):/i.test(s) ? this.need.java.path(s) : s, tell: this.need.tell, modules: p.modules ?? [], exists: path => this.need.host.read(path).then(() => true, () => false), changed: f => { this.held(); if (f !== undefined) this.need.stand(d.frame ?? this.debug?.frame ?? null); this.changed() } })
    run.debug = d
    this.held()
    try { const adapter = await this.need.java.command<number>('vscode.java.startDebugSession'); await d.attach((h, e) => this.need.host.java.connect(adapter, h, e), at) } catch (e) { await this.stop(run); throw new Error(`디버거를 붙이지 못했습니다.\n${errorText(e)}`) }
    return run
  }
  async start(p: Pick<Run, 'id' | 'title' | 'url' | 'again' | 'label'>, job: Job, hear?: (text: string) => void): Promise<Run> {
    const c = await this.need.makeConsole(), old = this.all.findIndex(r => r.id === p.id)
    const run: Run = { ...p, console: c, up: !p.url, ended: false, debug: null }
    // What the one before started goes with it, and it itself should it still be there.
    if (old >= 0) { const was = this.all[old]!; this.all[old] = run; was.stopped = true; was.debug?.stop(); await was.console.stop().catch(() => undefined) } else this.all.push(run)
    let tail = ''
    // Cut at the edge of a narrow console too.
    const began = (s: string) => { if (!run.up && /startup\.Catalina\.start(?!\()|Serverstartupin/.test(s.replace(/\s+/g, ''))) { run.up = true; this.changed() } }
    c.onoutput = t => {
      hear?.(t)
      if (!run.up) { tail = (tail + t).slice(-4000); began(plain(tail)) }
    }
    c.ondrawn = () => { if (!run.up) began(c.last()) }
    c.onend = () => { run.ended = true; run.debug?.stop(); this.held(); this.changed() }
    this.need.show(run)
    await c.run(job)
    this.changed()
    return run
  }
  /** Asks it to end, and ends it when it did not within the time. A program under the debugger is ended at once. */
  async stop(run: Run, seconds = 3, /** also what it started and left behind */ rest = true) {
    if (run.ended) { if (rest) await run.console.stop(); return }
    run.stopped = true
    if (run.debug) { run.debug.stop(); run.debug = null } else {
      run.console.type('\x03')
      for (let i = 0; i < seconds * 10 && !run.ended; i++) await new Promise(r => setTimeout(r, 100))
    }
    if (!run.ended || rest) await run.console.stop()
    this.changed()
  }
  /** Files were saved. */
  saved() { for (const r of this.all) if (r.debug) r.debug.edited = true }
  async sync(path: string) { for (const r of this.all) if (r.debug?.ready) await r.debug.sync(path).catch(e => this.need.tell(errorText(e))) }
  place(p: string) { return below(this.need.root(), p) || base(p) }
}
