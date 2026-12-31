import { josa } from '../josa'
import type { Java } from '../java'
import { toUri } from '../lsp'
import { inside, key } from '../paths'
import { misfit, type Run, type Runs, shell, words } from '../runs'
import { errorText, type Host } from '../types'
import type { Placed, ServerConfig, ServersHost, TomcatHome, WebModule } from './host'
import { asModule, type Config, freshServer, LEAST, newId, plan, runtimeName, type Saved, type Server, unlike, usualName } from './model'

export type Mode = 'run' | 'debug' | 'profile'
export interface ControlNeeds {
  server: ServersHost; host: Pick<Host, 'java'>; runs: Runs; java: Java; saved: Saved
  /** A server was deleted; `dir` had its settings. */
  removed?(s: Server, dir: string): void
  root(): string; /** all open projects */ roots?(): string[]; jdk(): string; settingsHomes(): string[]
  ask(title: string, text: string, yes: string): Promise<boolean>
  tell(text: string): void
  showDebug(): void
}
/** The servers of the opened folder: what they are, whether they run, and everything done to them. */
export class Control {
  /** Tomcat installations by their folder. */
  readonly homes = new Map<string, TomcatHome>()
  /** Folders on the list in which there is no Tomcat now, and why. */
  readonly lost = new Map<string, { home: string; why: string }>()
  modules: WebModule[] = []
  readonly configs = new Map<string, ServerConfig>()
  chosen = ''
  copied: Server | null = null
  readonly watch = new Set<() => void>()
  private modes = new Map<string, Mode>()
  private restart = new Set<string>()
  /** Running servers whose folders or start were set anew: nothing may be written for them until they start again. */
  private moved = new Set<string>()
  private ending = new Set<string>()
  /** The JDK with which a server was started; another one may be chosen meanwhile. */
  private born = new Map<string, string>()
  private waits = new Map<string, ReturnType<typeof setTimeout>>()
  private turn = 0
  constructor(readonly need: ControlNeeds) { need.runs.watch.add(() => this.changed()) }
  changed() { for (const s of this.servers) { const r = this.runOf(s); if (!r || r.ended) { this.restart.delete(s.id); this.moved.delete(s.id) } } for (const w of [...this.watch]) w() }
  private keep() { this.need.saved.write(); this.changed() }

  get here() { return this.need.saved.here(this.need.root()) }
  /** The open projects, in the order in which they were opened. */
  get roots() { const all = [...this.need.roots?.() ?? [], this.need.root()].filter(Boolean); return all.filter((r, i) => all.findIndex(q => key(q) === key(r)) === i) }
  /** The lists of the open projects, and of closed ones whose server still runs: that has to be stopped somewhere. */
  private get owners() {
    const open = this.roots.map(root => ({ root, here: this.need.saved.here(root), closed: false }))
    return [...open, ...this.need.saved.entries().filter(([k, h]) => !open.some(o => key(o.root) === k) && h.servers.some(s => this.live(s))).map(([root, here]) => ({ root, here, closed: true }))]
  }
  /** Of all open projects, whichever file is in the editor. */
  get servers(): readonly Server[] { return this.owners.flatMap(o => o.closed ? o.here.servers.filter(s => this.live(s)) : o.here.servers) }
  private ownerOf(s: Server) { return this.owners.find(o => o.here.servers.includes(s)) ?? { root: this.need.root(), here: this.here, closed: false } }
  private rootOf(s: Server) { return this.ownerOf(s).root }
  /** The open project a folder belongs to. */
  rootFor(dir: string) { return this.roots.filter(r => inside(r, dir)).sort((a, b) => b.length - a.length)[0] ?? '' }
  /** Run configurations: those of the present project, and the servers of the others. */
  get allConfigs(): Config[] { return [...this.here.configs, ...this.owners.filter(o => o.here !== this.here).flatMap(o => o.here.configs.filter(c => c.kind === 'tomcat' && o.here.servers.some(s => s.id === c.v.server)))] }
  dropConfig(c: Config) { for (const { here } of this.owners) { const i = here.configs.indexOf(c); if (i >= 0) here.configs.splice(i, 1) } }
  /** Why a server is not running although somebody pressed Start. It stays on screen until the next start. */
  readonly failed = new Map<string, string>()
  private preparing = new Set<string>()
  /** Stopped before Tomcat itself was started. */
  private dropped = new Set<string>()
  /** What is done before the program of the server is there; "" when nothing is. */
  stage(s: Server) { return this.preparing.has(s.id) ? this.need.runs.busy || '시작할 준비를 하는 중' : '' }
  get server() { return this.servers.find(s => s.id === this.chosen) ?? null }
  choose(s: Server | null) { this.chosen = s?.id ?? ''; this.changed() }
  homeOf(s: Pick<Server, 'home'>) { return this.homes.get(key(s.home)) }

  /** For the opened folder; also after another one was opened. */
  async load() {
    const turn = ++this.turn, root = this.need.root()
    // What runs goes on, so what is known of the servers stays as long as they are listed.
    const ids = new Set(this.servers.map(s => s.id))
    for (const all of [this.waits, this.configs, this.modes, this.used, this.born, this.failed]) for (const id of [...all.keys()]) if (!ids.has(id)) all.delete(id)
    for (const all of [this.moved, this.restart]) for (const id of [...all]) if (!ids.has(id)) all.delete(id)
    if (!ids.has(this.chosen)) this.chosen = (this.here.servers[0] ?? this.servers[0])?.id ?? ''
    if (!root) this.modules = []
    await this.findHomes()
    if (!root || turn !== this.turn) return
    const { roots } = this, found = await Promise.allSettled(roots.map(r => this.need.server.modules(r)))
    if (turn !== this.turn) return
    this.modules = found.flatMap(f => f.status === 'fulfilled' ? f.value : []).filter((m, i, all) => all.findIndex(o => key(o.dir) === key(m.dir)) === i)
    await Promise.all(this.servers.map(s => this.look(s).catch(() => undefined)))
    if (turn !== this.turn) return
    this.changed()
    const bad = found.find(f => f.status === 'rejected')
    if (bad) throw bad.reason
  }
  /** Reads every Tomcat that is known from somewhere: the list, the settings, the servers. */
  async findHomes() {
    const { saved } = this.need, listed = () => new Map([...saved.homes, ...this.servers.map(s => s.home), ...this.need.settingsHomes().filter(h => !saved.dropped.includes(key(h)))].filter(Boolean).map(h => [key(h), h])), known = listed()
    const before = this.homesText(), told = new Map(this.told), old = (k: string) => told.get(k) !== this.told.get(k)
    await Promise.all([...known].map(([k, h]) => this.need.server.look(h).then(t => { if (old(k)) return; this.homes.set(key(t.home), { ...t, ...saved.about[key(t.home)] }); this.lost.delete(k) }, e => { if (old(k)) return; this.homes.delete(k); this.lost.set(k, { home: h, why: errorText(e) }) })))
    // The list may have changed during the look: what was taken off stays off, what was added stays.
    const now = listed()
    for (const all of [this.homes, this.lost]) for (const k of [...all.keys()]) if (!now.has(k)) all.delete(k)
    if (this.homesText() !== before) this.changed()
  }
  private homesText() { return JSON.stringify([[...this.homes.values()], [...this.lost.values()]]) }
  /** Counts what a person did with a folder: a look that began before says nothing any more. */
  private told = new Map<string, number>()
  private tell(home: string) { const k = key(home); this.told.set(k, (this.told.get(k) ?? 0) + 1) }
  /** Asks before servers that work in the folder of their Tomcat itself go on to another one. */
  async mayMove(all: Server[], home: string) {
    const some = all.filter(s => s.location === 'install' && key(s.home) !== key(home))
    return !some.length || await this.need.ask('이 Tomcat의 설정을 바꿀까요?', `${home}\n\n"Use Tomcat installation"을 쓰는 서버가 있습니다: ${some.map(s => s.name).join(', ')}\n시작하거나 게시할 때 이 Tomcat의 conf\\server.xml을 Lane의 설정으로 바꿉니다. 원래 파일은 server.xml.lane-backup으로 남깁니다. 이 Tomcat을 다른 데서도 쓴다면 권하지 않습니다.`, '바꾸기')
  }
  lookAt(home: string) { return this.need.server.look(home) }
  /** JDKs of this PC, and those in the folders given. */
  async jdks(...more: string[]) { return (await this.need.host.java.info(this.need.root() || 'C:\\', [this.need.jdk(), ...more].filter(Boolean))).jdks }
  /** A Tomcat for the list, or another folder, name or Java for one that is on it. */
  async setHome(t: TomcatHome, about: { name: string; jre: string }, was = '') {
    const { saved } = this.need, moved = !!was && key(was) !== key(t.home), old = this.homes.get(key(t.home))
    const keep = { name: about.name === usualName(t) ? '' : about.name, jre: about.jre }, now = { ...t, ...keep }
    this.tell(t.home); this.homes.set(key(t.home), now); this.lost.delete(key(t.home)); saved.addHome(t.home, keep)
    if (moved) {
      this.tell(was)
      if (this.copied && key(this.copied.home) === key(was)) this.copied.home = t.home
      for (const { s } of this.users(was)) if (this.servers.includes(s)) this.edit(s, { home: t.home }); else { s.home = t.home; s.synced = false }
      this.homes.delete(key(was)); this.lost.delete(key(was)); saved.dropHome(was)
    }
    if (keep.jre !== (old?.jre ?? '')) for (const { s } of this.users(t.home)) if (this.live(s)) this.restart.add(s.id)
    this.keep()
    return now
  }
  /** Every server with this Tomcat, those of closed projects too. */
  users(home: string) { return this.need.saved.entries().flatMap(([root, h]) => h.servers.filter(s => key(s.home) === key(home)).map(s => ({ s, root }))) }
  dropHome(home: string) {
    const used = this.users(home)
    if (used.length) throw new Error(`서버가 쓰고 있어 지울 수 없습니다: ${used.map(u => u.s.name).join(', ')}\n서버의 Runtime Environment를 바꾸거나 서버를 먼저 지우세요.`)
    this.tell(home); if (this.copied && key(this.copied.home) === key(home)) this.copied = null
    this.need.saved.dropHome(home); this.homes.delete(key(home)); this.lost.delete(key(home)); this.changed()
  }
  /** Why a name cannot be given to a Tomcat. */
  wrongName(name: string, was = '') { return was && name === runtimeName(this.homes.get(key(was))) ? '' : !name ? '이름을 적으세요.' : [...this.homes.values()].some(t => key(t.home) !== key(was) && runtimeName(t) === name) ? '이미 있는 이름입니다.' : '' }
  /** Reads what server.xml says now. */
  async look(s: Server, port = 0) { const c = await this.need.server.config(this.rootOf(s), plan(s), port); this.configs.set(s.id, c); return c }
  /** The port a running server was started with; the settings may say another one meanwhile. */
  private used = new Map<string, number>()
  livePort(s: Server) { return this.live(s) || this.ending.has(s.id) ? this.used.get(s.id) || this.httpPort(s) : this.httpPort(s) }
  httpPort(s: Server) { return this.configs.get(s.id)?.ports.find(p => p.at > 0 && !/ajp|\(SSL\)/i.test(p.name))?.port ?? 0 }

  // ---- state
  runOf(s: Server): Run | undefined { return this.need.runs.all.find(r => r.id === 'server:' + s.id) }
  live(s: Server) { const r = this.runOf(s); return !!r && !r.ended }
  state(s: Server) {
    const r = this.runOf(s), mode = this.modes.get(s.id)
    return this.ending.has(s.id) ? 'Stopping' : this.preparing.has(s.id) ? 'Starting' : !r || r.ended ? 'Stopped' : !r.up ? 'Starting' : mode === 'debug' ? 'Debugging' : mode === 'profile' ? 'Profiling' : 'Started'
  }
  sync(s: Server) { return this.restart.has(s.id) ? 'Restart' : s.synced ? 'Synchronized' : 'Republish' }
  label(s: Server) { return `[${this.state(s)}, ${this.sync(s)}]` }

  // ---- the list
  /** An HTTP port that neither another server here nor a running program has. */
  private async freePort() {
    const taken = new Set(this.servers.map(s => this.httpPort(s)))
    for (let p = 8080; p < 8180; p++) if (!taken.has(p) && !await this.need.server.listener(p).catch(() => 0)) return p
    return 8080
  }
  async add(name: string, host: string, home: string, modules: Server['modules'] = []) {
    const s = { ...freshServer(newId(), unlike(name, this.servers.map(s => s.name)), home), host, modules }
    await this.look(s, await this.freePort())
    this.here.servers.push(s); this.chosen = s.id
    this.configOf(s)
    this.keep()
    return s
  }
  /** The run configuration of a server; made when there is none. */
  configOf(s: Server): Config {
    const { here } = this.ownerOf(s), old = here.configs.find(c => c.kind === 'tomcat' && c.v.server === s.id)
    if (old) return old
    const c: Config = { id: newId(), kind: 'tomcat', name: s.name, v: { server: s.id, vm: '' } }
    here.configs.push(c)
    return c
  }
  /** Changes settings. A running server takes them in with the next publishing, or with its next start. */
  edit(s: Server, change: Partial<Server>) {
    const config = this.ownerOf(s).here.configs.find(c => c.kind === 'tomcat' && c.v.server === s.id && c.name === s.name)
    if (change.name !== undefined && config) config.name = change.name
    // These say nothing about what stands in the server's folder.
    const quiet = ['name', 'open', 'auto', 'interval', 'start', 'stop', 'synced', 'reload']
    if (Object.keys(change).some(k => !quiet.includes(k))) s.synced = false
    const deep = Object.keys(change).some(k => ['home', 'host', 'config', 'location', 'custom', 'deploy', 'direct', 'security', 'debug'].includes(k)), port = this.httpPort(s)
    Object.assign(s, change)
    if (deep && this.live(s)) { this.moved.add(s.id); this.restart.add(s.id) }
    this.keep()
    if (deep) void this.look(s, port).then(() => this.changed(), e => this.need.tell(errorText(e)))
    if (change.modules || change.direct !== undefined || change.separate !== undefined) this.later(s)
  }
  async setPort(s: Server, at: number, port: number) { this.configs.set(s.id, await this.need.server.port(this.rootOf(s), plan(s), at, port)); s.synced = false; if (this.live(s)) this.restart.add(s.id); this.keep() }
  copy(s: Server) { this.copied = structuredClone(s); this.changed() }
  async paste() {
    const from = this.copied
    if (!from) throw new Error('먼저 서버를 복사하세요.')
    const s: Server = { ...structuredClone(from), id: newId(), name: unlike(from.name, this.servers.map(s => s.name)), synced: false, config: '' }
    // Two servers must not write into one folder.
    if (s.location !== 'metadata') { s.location = 'metadata'; s.custom = '' }
    this.configs.set(s.id, await this.need.server.duplicate(this.need.root(), plan(from), plan(s), await this.freePort()))
    this.here.servers.push(s); this.chosen = s.id
    this.configOf(s).v.vm = this.allConfigs.find(c => c.kind === 'tomcat' && c.v.server === from.id)?.v.vm ?? ''
    this.keep()
  }
  async remove(s: Server) {
    if (!await this.need.ask('서버를 지울까요?', `${s.name}\n\n이 서버의 설정(server.xml 등)과 게시한 내용을 지웁니다. 프로젝트와 Tomcat 설치 폴더는 그대로 둡니다.${this.live(s) ? '\n실행 중이므로 먼저 끕니다.' : ''}`, '지우기')) return
    // Found before the end: a server of a closed project is listed only while it runs.
    const owner = this.ownerOf(s), dir = this.configs.get(s.id)?.dir ?? ''
    await this.stop(s)
    // Windows lets go of the files a moment after the end.
    for (let i = 0; ; i++) try { await this.need.server.forget(owner.root, plan(s)); break } catch (e) { if (i >= 10) throw e; await new Promise(r => setTimeout(r, 300)) }
    const { here } = owner
    here.servers.splice(here.servers.indexOf(s), 1)
    here.configs = here.configs.filter(c => !(c.kind === 'tomcat' && c.v.server === s.id))
    for (const [, h] of this.need.saved.entries()) if (h.always === s.id) h.always = ''
    this.configs.delete(s.id); this.failed.delete(s.id); this.chosen = (here.servers[0] ?? this.servers[0])?.id ?? ''
    this.keep()
    this.need.removed?.(s, dir)
  }
  setAlways(id: string) { this.here.always = id; this.keep() }
  /** The web project the file belongs to, or the first one. */
  moduleFor(path: string) { return [...this.modules].sort((a, b) => b.dir.length - a.dir.length).find(m => path && inside(m.dir, path)) ?? this.modules.find(m => inside(this.need.root(), m.dir)) ?? this.modules[0] ?? null }

  // ---- running
  /** What the projects need, asked from Java where they have any. */
  private async placed(s: Server): Promise<{ jdk: string; modules: Placed[]; jars: string[] }> {
    let jdk = ''
    const tomcat = this.homeOf(s), own = tomcat?.jre ?? ''
    if (own) {
      const j = (await this.jdks(own)).find(j => key(j.path) === key(own)), least = LEAST[tomcat!.line] ?? 0, where = 'Preferences > Server > Runtime Environments에서 바꾸세요.'
      if (!j) throw new Error(`${josa(runtimeName(tomcat), '을')} 실행할 JDK를 찾지 못했습니다: ${own}\n${where}`)
      if (j.version < least) throw new Error(`Tomcat ${tomcat!.version}에는 Java ${least} 이상이 필요합니다. 고른 것은 JDK ${j.version}입니다.\n${where}`)
    }
    const modules: Placed[] = [], jars: string[] = []
    for (const m of s.modules) {
      const put = { path: m.path, webapp: m.webapp, classes: [] as string[], jars: [] as string[], reload: m.reload, external: m.external }
      // One from outside brings its classes and libraries in its own WEB-INF.
      if (m.java && !m.external) {
        const cp = await this.need.runs.classPath(toUri(m.dir), 'runtime').catch(e => { throw new Error(`${m.name} 프로젝트의 클래스 경로를 얻지 못했습니다.\n${errorText(e)}`) })
        put.classes = cp.classes; put.jars = cp.jars; jars.push(...cp.jars); jdk ||= cp.jdk
      }
      modules.push(put)
    }
    if (own) jdk = own
    if (!jdk) {
      const { jdks } = await this.need.host.java.info(this.rootOf(s), this.need.jdk() ? [this.need.jdk()] : [])
      jdk = this.need.jdk() || (jdks.find(j => j.version <= 21) ?? jdks[0])?.path || ''
      if (!jdk) throw new Error('JDK를 찾지 못했습니다. 설정에서 JDK 폴더를 고르세요.')
    }
    return { jdk: jdk.replace(/[\\/]+$/, ''), modules, jars }
  }
  private async compiled(s: Server) { return s.modules.some(m => m.java && !m.external) ? this.need.runs.build() : true }
  private once<T>(what: string, run: () => Promise<T>) { return this.need.runs.step(what, run) }

  async start(s: Server, mode: Mode = 'run') {
    try {
      await this.need.runs.single('server:' + s.id, async () => {
        this.failed.delete(s.id); this.dropped.delete(s.id); this.preparing.add(s.id); this.changed()
        try { await this.begin(s, mode) } finally { this.preparing.delete(s.id) }
      })
    } catch (e) { this.failed.set(s.id, errorText(e)); throw e } finally { this.changed() }
  }
  private async begin(s: Server, mode: Mode) {
    const { runs, server } = this.need, root = this.rootOf(s), id = 'server:' + s.id
    if (runs.busy) throw new Error(`${runs.busy}입니다. 끝난 뒤에 다시 누르세요.`)
    if (this.ending.has(s.id)) throw new Error(`${s.name}: 멈추는 중입니다. 다 멈춘 뒤에 다시 누르세요.`)
    const tomcat = this.homeOf(s)
    if (!tomcat) throw new Error(`Tomcat 폴더를 찾지 못했습니다: ${s.home || '(없음)'}\n서버 설정의 Runtime Environment에서 고르세요.`)
    if (!await runs.free(id)) return
    if (!await this.compiled(s)) { this.failed.set(s.id, '파일을 저장하지 않았거나 컴파일 오류가 있어 시작하지 않았습니다. Problems를 확인하세요.'); return }
    if (this.dropped.has(s.id)) return
    const { jdk, modules, jars } = await this.once('프로젝트의 클래스 경로를 얻는 중', () => this.placed(s))
    if (this.dropped.has(s.id)) return
    if (mode === 'profile') await this.canProfile(jdk)
    const why = misfit(jars, tomcat.major)
    if (why && !await this.need.ask('Tomcat 버전이 맞지 않습니다', why, '그래도 실행')) return
    const p = await this.once('서버에 게시하는 중', () => server.publish(root, plan(s, jdk, modules), false, false))
    clearTimeout(this.waits.get(s.id))
    this.used.set(s.id, this.httpPort(s)); this.born.set(s.id, jdk)
    s.synced = true; this.restart.delete(s.id); this.modes.set(s.id, mode); this.chosen = s.id
    this.keep()
    // The recorder of the JDK writes nothing when its folder has Korean in its path, and does not say so.
    if (mode === 'profile' && /[^\x00-\x7f]/.test(p.ready.base)) throw new Error(`Profile을 쓸 수 없습니다. JDK의 Flight Recorder는 한글이 든 폴더에 기록하지 못합니다.\n${p.ready.base}\n서버 설정의 Server Locations에서 영문 폴더를 고르세요.`)
    const file = `logs\\profile-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}.jfr`
    const vm = [...p.ready.vmArgs, ...mode === 'profile' ? [`-XX:StartFlightRecording=settings=profile,dumponexit=true,filename=${file}`] : [], ...words(this.configOf(s).v.vm ?? '')]
    if (this.dropped.has(s.id)) return
    if (mode === 'debug') this.need.showDebug()
    const run = await runs.launch({ id, title: s.name, url: p.ready.url, debug: mode === 'debug', again: () => this.start(s, mode), exe: jdk + '\\bin\\java.exe', dir: p.ready.base, classPath: p.ready.classPath, vm, main: p.ready.main, args: ['start'], modules: s.modules.filter(m => !m.external).map(m => ({ context: m.path.replace(/\/+$/, ''), dir: m.dir.replace(/[\\/]+$/, '') })),
      say: `${s.name} [Apache Tomcat ${tomcat.version}] ${jdk}\\bin\\java.exe` })
    void this.guard(s, run)
    if (mode === 'profile') void this.report(s, run, p.ready.base, file)
  }
  /** Ends it when it does not come up within its time; waiting at a breakpoint does not count. */
  private async guard(s: Server, run: Run) {
    for (let left = s.start * 5; !run.up && !run.ended; ) {
      await new Promise(r => setTimeout(r, 200))
      if (!run.debug?.stopped && --left <= 0 && !run.up && !run.ended) {
        const why = `${josa(s.name, '이')} ${s.start}초 안에 시작되지 않아 껐습니다. Console을 확인하거나, 서버 설정의 Timeouts에서 시간을 늘리세요.`
        this.failed.set(s.id, why); this.need.tell(why)
        await this.need.runs.stop(run, 3)
      }
    }
    if (!run.up && !run.stopped) { this.failed.set(s.id, `시작하는 중에 끝났습니다${run.console.code === null ? '' : ` (종료 코드 ${run.console.code})`}. 이유는 Console에 있습니다.`); this.changed() }
  }
  private async canProfile(jdk: string) {
    const { jdks } = await this.need.host.java.info(this.need.root(), [jdk]), j = jdks.find(j => key(j.path) === key(jdk))
    if (j && j.version < 11) throw new Error(`Profile은 JDK 11부터 들어 있는 Flight Recorder를 씁니다. 이 프로젝트는 JDK ${josa(String(j.version), '으로')} 실행됩니다.`)
  }
  /** After its end, says in the console what the recording holds. */
  private async report(s: Server, run: Run, dir: string, file: string) {
    while (!run.ended) await new Promise(r => setTimeout(r, 300))
    // One that never came up has its reason in the console; nothing may cover it.
    if (!run.up) return
    try {
      const { runtime } = await this.need.host.java.info(this.need.root(), [])
      const again = () => this.need.runs.start({ id: 'profile:' + s.id, title: 'Profile: ' + s.name, url: '', again: async () => { await again() } }, shell([runtime + '\\jre\\bin\\java.exe', '-Xmx256m', '-XX:+UseSerialGC', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', runtime + '\\lane-run.jar', 'lane.prof.Hot', file], false, dir))
      await again()
    } catch (e) { this.need.tell(errorText(e)) }
  }
  async stop(s: Server) {
    const r = this.runOf(s)
    if (this.preparing.has(s.id)) this.dropped.add(s.id)
    if (this.preparing.has(s.id) && (!r || r.ended)) { this.need.tell(`${s.name}: 시작을 취소했습니다. 하던 준비가 끝나면 멈춥니다.`); this.changed(); return }
    if (!r || r.ended || this.ending.has(s.id)) return
    this.ending.add(s.id); this.changed()
    try {
      await this.need.runs.stop(r, s.stop, false)
      // The console ends before Tomcat does. Only when its port is free can it start again; one that hangs is ended for good.
      const port = this.livePort(s), until = performance.now() + s.stop * 1000
      let held = port ? await this.need.server.listener(port) : 0
      while (held && performance.now() < until) { await new Promise(done => setTimeout(done, 300)); held = await this.need.server.listener(port) }
      // Now also what the projects started and left behind.
      await r.console.stop()
    } finally { this.ending.delete(s.id); this.changed() }
  }
  async publish(s: Server, clean = false, quiet = false) {
    const live = this.live(s)
    if (live && this.moved.has(s.id)) { if (!quiet) this.need.tell(`${s.name}: 서버 설정이 바뀌어 다시 시작해야 게시할 수 있습니다.`); return }
    if (!quiet ? !await this.compiled(s) : s.modules.some(m => m.java && !m.external) && this.need.java.state === 'ready' && await this.need.java.ask<number>('java/buildWorkspace', false as unknown as object) === 0) return
    const { jdk, modules } = await this.once('프로젝트의 클래스 경로를 얻는 중', () => this.placed(s))
    const p = await this.once('서버에 게시하는 중', () => this.need.server.publish(this.rootOf(s), plan(s, live && this.born.get(s.id) || jdk, modules), live, clean))
    s.synced = true
    if (p.kept?.length) this.need.tell(`${s.name}: 이전 배포 복사본에만 있던 파일이 있어 지우지 않고 옮겨 두었습니다. 필요한 파일은 외부 모듈 폴더로 옮기세요.\n${p.kept.join('\n')}`)
    const other = live && key(this.born.get(s.id) ?? jdk) !== key(jdk)
    if ((p.restart || other) && live) this.restart.add(s.id); else this.restart.delete(s.id)
    this.keep()
    if (other && !p.restart) { if (!quiet) this.need.tell(`${s.name}: 게시했습니다. 바꾼 JDK는 서버를 다시 시작해야 쓰입니다.`) }
    else if (p.restart && live) this.need.tell(`${s.name}: 이 변경은 실행 중인 Tomcat이 받아들이지 못합니다. 서버를 다시 시작하세요.`)
    else if (!quiet) this.need.tell(`${s.name}: 게시했습니다.${p.copied ? ` 파일 ${p.copied}개를 복사했습니다.` : ''}`)
  }
  async clean(s: Server) { if (await this.need.ask('게시한 내용을 비우고 다시 게시할까요?', `${s.name}\n\n서버 폴더에 복사된 프로젝트와 모듈 설정을 지우고 처음부터 다시 게시합니다. 프로젝트의 파일은 그대로 둡니다.`, 'Clean')) await this.publish(s, true) }
  async cleanWork(s: Server) {
    const live = this.live(s)
    if (!await this.need.ask('Tomcat 작업 폴더를 비울까요?', `${s.name}\n\n컴파일된 JSP가 들어 있는 work 폴더를 비웁니다. 다음 요청 때 다시 만들어집니다.${live ? '\n서버를 끄고 비웁니다.' : ''}`, '비우기')) return
    await this.stop(s)
    await this.need.server.cleanWork(this.rootOf(s), plan(s))
    this.need.tell(`${s.name}: 작업 폴더를 비웠습니다.`)
  }
  /** Asks the JVM of a running server something and shows the answer in the console. */
  async ask(s: Server, title: string, command: string) {
    const pid = await this.need.server.listener(this.livePort(s)), exe = this.runOf(s) && this.live(s) ? (this.born.get(s.id) ?? (await this.once('JDK를 찾는 중', () => this.placed(s))).jdk) + '\\bin\\jcmd.exe' : ''
    if (!pid || !exe) throw new Error('서버가 실행 중일 때 볼 수 있습니다.')
    await this.need.runs.start({ id: `watch:${s.id}:${command}`, title: `${title}: ${s.name}`, url: '', again: () => this.ask(s, title, command) }, { command: [exe, String(pid), command], dir: this.configs.get(s.id)!.dir })
  }

  // ---- files that change
  /** Publishes soon by itself, when the server runs and is set to. */
  private later(s: Server) {
    if (s.auto !== 'change' || !this.live(s)) return
    clearTimeout(this.waits.get(s.id))
    const go = () => {
      // Something else is on its way: try again after it.
      if (this.need.runs.busy) { this.waits.set(s.id, setTimeout(go, 500)); return }
      this.waits.delete(s.id)
      if (this.live(s) && !s.synced && this.servers.includes(s)) void this.publish(s, false, true).catch(e => this.need.tell(errorText(e)))
    }
    this.waits.set(s.id, setTimeout(go, s.interval * 1000))
  }
  saved(path: string) {
    for (const s of this.servers) {
      const c = this.configs.get(s.id)
      if (c && inside(c.dir, path)) { s.synced = false; if (this.live(s)) this.restart.add(s.id); void this.look(s).then(() => this.keep(), e => this.need.tell(errorText(e))); continue }
      // Served from where it stands, a change is there at once.
      if (s.direct || !s.modules.some(m => !m.external && inside(m.dir, path))) continue
      s.synced = false; this.keep(); this.later(s)
    }
  }
  built() { for (const s of this.servers) if (s.auto === 'build' && !s.synced && this.live(s)) setTimeout(() => { if (!this.need.runs.busy && !s.synced) void this.publish(s, false, true).catch(e => this.need.tell(errorText(e))) }, 0) }
  /** Puts projects on a server or takes them away. */
  place(s: Server, modules: Server['modules'], now: boolean) {
    const auto = s.auto
    // "Immediately" is this one time, whatever the server is set to.
    s.auto = 'never'; this.edit(s, { modules }); s.auto = auto; this.keep()
    return now && this.live(s) ? this.publish(s) : Promise.resolve()
  }
  module(m: WebModule, s: Server, external = false) { return asModule(m, s, external) }
}
