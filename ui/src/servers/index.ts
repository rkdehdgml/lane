import './servers.css'
import type { Command } from '../commands'
import type { Java } from '../java'
import { askText } from '../layers'
import type { Page } from '../pages'
import { ext, inside } from '../paths'
import type { Run, Runs } from '../runs'
import { errorText, type Host, type Place } from '../types'
import { Configs } from './configs'
import { Control, type Mode } from './control'
import { ServerPage } from './editor'
import type { ServersHost } from './host'
import { JunitView } from './junitview'
import { type LineTest, type Marks, type Tests as TestsType, Tests } from './tests'
import { Saved, type Server } from './model'
import { runtimeList } from './runtimes'
import { PropertiesView, ServersView } from './view'
import { Windows } from './windows'

export { tauriServers, type ServersHost } from './host'
export type { Marks, TestsType }

export interface ServersNeeds {
  server: ServersHost
  host: Pick<Host, 'java' | 'findText' | 'read' | 'pickFolder' | 'pickFile' | 'browse'>
  runs: Runs
  java: Java
  root(): string
  /** All open projects; their servers and web projects are listed together. */
  roots?(): string[]
  /** The page of a deleted server, if it was open, and the folder of its settings: nothing of them may stay open. */
  removed?(page: Page | null, dir: string): void
  /** The file in the editor, "" for none. */
  active(): { path: string; text: string } | null
  jdk(): string
  settingsXml(): string
  /** The Tomcat folder chosen before there were servers. */
  oldHome(): string
  /** Tomcat folders that were registered in the settings and among the tools. */
  moreHomes?(): string[]
  /** Opens the page of the settings with all Tomcats. */
  runtimes?(): void
  save(): Promise<boolean>
  ask(title: string, text: string, yes: string): Promise<boolean>
  keep?(title: string, text: string): Promise<boolean | null>
  tell(text: string): void
  go(p: Place): void
  /** A file by its name alone. */
  openNamed(name: string, line: number): void
  /** Brings one of the views of this folder to the front. */
  show(view: 'servers' | 'properties' | 'junit' | 'debug'): void
  showConsole(run: Run): void
  openPage(p: Page): void
  /** Something these views show changed: names, states, results. */
  changed(): void
  /** Where the lists are kept; the storage of the page when left out. */
  box?: Pick<Storage, 'getItem' | 'setItem'>
}
/** Everything about servers, run configurations and tests, behind one door. */
export class Servers {
  readonly control: Control
  readonly tests: Tests
  readonly servers: ServersView
  readonly properties: PropertiesView
  readonly junit: JunitView
  private configs: Configs
  private windows: Windows
  private pages = new Map<string, ServerPage>()
  constructor(private need: ServersNeeds) {
    const { runs, java, host } = need, fail = (e: unknown) => need.tell(errorText(e)), saved = new Saved(need.box), openFile = (path: string) => need.go({ path, line: 1, col: 0 }), pickFolder = () => host.pickFolder()
    const control = this.control = new Control({ server: need.server, host, runs, java, saved, root: need.root, roots: () => need.roots?.() ?? [], removed: (s, dir) => { const p = this.pages.get(s.id) ?? null; this.pages.delete(s.id); need.removed?.(p, dir) }, jdk: need.jdk, settingsHomes: () => [need.oldHome(), ...need.moreHomes?.() ?? []], ask: need.ask, tell: need.tell, showDebug: () => need.show('debug') })
    this.tests = new Tests({ host, runs, java, root: need.root, tell: need.tell, show: () => need.show('junit'), showDebug: () => need.show('debug') })
    this.windows = new Windows({ control, fail, pickFolder, showServers: () => need.show('servers'), active: () => need.active()?.path ?? '', runtimes: need.runtimes })
    this.configs = new Configs({ control, runs, tests: this.tests, host, root: need.root, jdk: need.jdk, settingsXml: need.settingsXml, fail, pickFolder, pickFile: (t, e) => host.pickFile(t, e), ask: need.ask, keep: need.keep, save: need.save, tell: need.tell })
    this.servers = new ServersView({ control, fail, openEditor: (s, tab) => this.openEditor(s, tab), newServer: () => void this.newServer(), runtimes: () => need.runtimes?.(), addRemove: s => this.addRemove(s), properties: () => need.show('properties'), openFile, browse: url => void host.browse(url).catch(fail),
      showConsole: s => { const r = control.runOf(s); if (r) need.showConsole(r) }, askName: (value, wrong) => askText('서버 이름 바꾸기', value, '바꾸기', wrong) })
    this.properties = new PropertiesView(control)
    this.junit = new JunitView({ tests: this.tests, fail, open: need.openNamed, go: n => void this.tests.place(n).then(p => { if (p) need.go(p); else need.tell('이 항목의 소스를 찾지 못했습니다.') }, fail) })
    control.watch.add(() => need.changed()); this.tests.watch.add(() => need.changed())
  }
  private do<T>(run: () => T | Promise<T>) { return (async () => { try { return await run() } catch (e) { this.need.tell(errorText(e)); return undefined } })() }

  /** After a folder was opened, once `runs.load()` was called for it. */
  async load() { this.tests.reset(); await this.do(() => this.control.load()) }
  /** To give to `Runs` as `more`: the configurations for the list in the top line. */
  choices() { return this.configs.choices() }
  /** Files were saved. */
  saved(path: string) { this.control.saved(path); if (ext(path) === 'java') this.tests.edited(path) }
  /** To give to `Runs` as `built`; also after "Clean". */
  built() { this.control.built() }

  openEditor(s: Server, tab?: 'overview' | 'modules') {
    let p = this.pages.get(s.id)
    if (!p || p.server !== s) { p = new ServerPage({ control: this.control, fail: e => this.need.tell(errorText(e)), pickFolder: () => this.need.host.pickFolder(), openFile: path => this.need.go({ path, line: 1, col: 0 }), addRemove: s => this.addRemove(s), runtime: p => void this.windows.runtime(p), launchConfig: s => this.configs.open(this.control.configOf(s).id) }, s, tab); this.pages.set(s.id, p) } else if (tab) p.open(tab)
    this.need.openPage(p)
  }
  newServer() { return this.do(async () => { if (!this.need.root()) throw new Error('서버는 프로젝트마다 저장됩니다. 프로젝트를 먼저 여세요. Tomcat은 Preferences의 Server > Runtime Environments에서 미리 등록할 수 있습니다.'); await this.control.findHomes(); this.windows.newServer() }) }
  /** The list of all Tomcats for the settings. Like in Eclipse it counts at once, not with Apply. */
  runtimes() { return runtimeList({ control: this.control, fail: e => this.need.tell(errorText(e)), ask: this.need.ask, edit: was => void this.windows.runtime({ was }) }) }
  addRemove(s: Server) { this.windows.addRemove(s) }
  /** Starts the server that was set for this project, or asks which one. */
  private starting = false
  runOnServer(debug = false) {
    // A second press while the first one is still at work means the same.
    if (this.starting) return Promise.resolve(undefined)
    this.starting = true
    return this.do(async () => {
      const c = this.control, mode: Mode = debug ? 'debug' : 'run', s = c.servers.find(s => s.id === c.here.always), m = c.moduleFor(this.need.active()?.path ?? '')
      if (!c.modules.length) await c.load(); else await c.findHomes()
      if (!s) { this.windows.runOnServer(s => c.start(s, mode)); return }
      if (m && !s.modules.some(x => x.dir === m.dir)) await c.place(s, [...s.modules, c.module(m, s)], false)
      this.need.show('servers')
      await c.start(s, mode)
    }).finally(() => { this.starting = false })
  }
  /** Address and context path under which a server here has the project of a file, running ones first; "" for none. */
  urlOf(path: string) {
    if (!path) return ''
    const c = this.control, all = c.servers.flatMap(s => s.modules.map(m => ({ s, m }))).sort((a, b) => Number(c.live(b.s)) - Number(c.live(a.s)) || b.m.dir.length - a.m.dir.length), hit = all.find(x => inside(x.m.dir, path)) ?? all.find(x => inside(path, x.m.dir)), port = hit ? c.livePort(hit.s) : 0
    return hit && port ? `http://localhost:${port}${hit.m.path.replace(/\/+$/, '')}` : ''
  }
  async runConfig() { if (!this.need.runs.info) await this.need.runs.load(); this.configs.open() }
  /** The tests of the file in the editor, or all when it has none. */
  runTests(debug = false) { return this.do(async () => { const f = this.need.active(), mine = !!f && this.tests.marks(f.path, f.text).tests.length > 0; await (mine ? this.tests.runFile(f.path, f.text, undefined, debug) : this.tests.runAll(debug)) }) }
  /** "실행" and "디버그" above a test method. */
  runLine(path: string, text: string, t: LineTest, debug: boolean) { return this.do(() => this.tests.runFile(path, text, t, debug)) }
  /** What the editor shows on the lines of a file. */
  marks(path: string, text: string): Marks { return this.tests.marks(path, text) }

  /** Folders with the settings of the servers, for the item Servers of the project tree. */
  folders() { return this.control.servers.flatMap(s => { const c = this.control.configs.get(s.id); return c ? [{ name: s.name + '-config', path: c.dir, files: c.files }] : [] }) }
  isConfig(path: string) { return this.folders().some(f => inside(f.path, path)) }
  /** For the menus and the keys. */
  commands(): Command[] {
    const root = () => !!this.need.root()
    return [
      { id: 'runServer', name: 'Run on Server', keys: 'Alt+Shift+X, R', when: root, run: () => this.runOnServer() },
      { id: 'debugServer', name: 'Debug on Server', keys: 'F11', when: root, run: () => this.runOnServer(true) },
      { id: 'newServer', name: 'New Server…', keys: '', when: root, run: () => this.newServer() },
      { id: 'junit', name: 'JUnit Test', keys: 'Alt+Shift+X, T', when: root, run: () => this.runTests() },
      { id: 'runConfig', name: 'Run Configurations…', keys: '', when: root, run: () => this.runConfig() },
    ]
  }
}
