import './setup.css'
import type { EditorView } from '@codemirror/view'
import type { Command } from '../commands'
import { ask } from '../layers'
import type { Page } from '../pages'
import { ext, key, same } from '../paths'
import { type Runs, savedRun } from '../runs'
import { Saved as Servers } from '../servers/model'
import type { RecentFile, Store, Theme } from '../store'
import { errorText, type FileText, type Host } from '../types'
import type { Facts, SetupHost, Tool } from './host'
import { applyKeys } from './keys'
import { launcher } from './launcher'
import { newProject } from './newproject'
import { openFolder } from './openfolder'
import { performancePage } from './performance'
import { plugins, readTools, toolsText } from './plugins'
import { preferences } from './preferences'
import { freshSetup, keepWorkspace, type Part, savedSetup, type SetupSaved, workspaceOf } from './saved'
import { TEAM_PLACE, teamSetup } from './teamsetup'
import { drawWelcome } from './welcome'

export { setupHost } from './tauri'
export type { SetupHost } from './host'
export { applyKeys, clashes, showKeys } from './keys'
export { freshSetup, savedSetup, type Part, type SetupSaved, type When } from './saved'

/** A line in the column "에이전트" of the first page. */
export interface SessionLine { sign: Element; name: string; text: string; state: string; waiting: boolean; go(): void }
export interface SetupNeeds {
  /** as it came, not the one that `Setup.host` made of it */
  host: Host
  setup: SetupHost
  store: Store
  /** whatever was kept under one name; undefined at first */
  saved(): unknown
  keep(s: SetupSaved): void
  /** the list of the program itself: its entries get their keys here */
  commands: Command[]
  root(): string
  projects(): string[]
  /** Opens one project beside the others; false when it did not work. */
  openProject(path: string): Promise<boolean>
  /** False when a person wants to keep something open. */
  closeProjects(): Promise<boolean>
  openFile(f: RecentFile): Promise<unknown>
  /** The files with a tab, the one in front last. */
  openFiles?(): RecentFile[]
  openPage(p: Page): void
  /** Shows the first page. */
  showWelcome(): void
  /** Runs a command of another part: share, newSession, agentPrefs. */
  run(id: string): void
  sessions(): SessionLine[]
  theme(t: Theme): void
  /** Settings of Java changed: a running analysis starts again. */
  javaRestart(): void
  refreshTree(): Promise<unknown>
  /** Panels were shown or hidden in the store. */
  layout(): void
  /** the editor on screen */
  view(): EditorView | null
  runs: Pick<Runs, 'busy' | 'watch'>
  /** the part about running of the file for a team, and taking it over */
  runText(): string
  takeRun(text: string): void
  tell(text: string): void
  /** The list of all Tomcats, as a page of the settings. */
  runtimes?(): HTMLElement
  /** The Tomcat of the settings changed. */
  tomcatChanged?(): void
  alert(a: { id: string; icon: 'warn' | 'branch'; title: string; text: string; button: string; run(): void }): void
  /** Loads a part now, before anybody uses it. */
  wake: Partial<Record<Part, () => unknown>>
  /** Asks about unsaved files, programs and agents before the program starts anew. */
  mayRestart(): Promise<boolean>
}
const legacy = new Set(['java', 'jsp', 'jspf', 'tag', 'sql', 'txt', 'properties'])
/** Tools with a switch that is not a part, and the commands that go with them. */
const HIDES: Record<string, string[]> = { links: ['links'], junit: ['junit'] }
const PART_OF: Partial<Record<Part, string[]>> = { server: ['runServer', 'debugServer', 'newServer'], db: ['db', 'crud'] }

/** New projects, folders, workspaces, settings, tools: everything behind one door. Nothing here runs by itself. */
export class Setup {
  saved: SetupSaved
  /** from the start of the program to the first page, in ms; 0 before it is known */
  startMs = 0
  /** the last build before a run, in ms */
  built = 0
  /** called when a measured value changed */
  readonly watch = new Set<() => void>()
  /** switches that hold until the program ends */
  private now = new Map<string, boolean>()
  private known: Promise<Facts> | null = null
  private look = document.createElement('style')
  private woken = new Set<Part>()
  constructor(readonly need: SetupNeeds) {
    this.saved = savedSetup(need.saved())
    let since = 0
    need.runs.watch.add(() => { const on = need.runs.busy === '컴파일하는 중'; if (on && !since) since = performance.now(); else if (!on && since) { this.built = Math.max(1, Math.round(performance.now() - since)); since = 0; for (const w of this.watch) w() } })
    document.head.append(this.look)
    this.applyLook()
  }
  /** Keeps a change and lets it count at once. */
  keep(change: Partial<SetupSaved>) { this.saved = { ...this.saved, ...change }; this.need.keep(this.saved); applyKeys(this.need.commands, this.saved); this.applyLook() }
  private applyLook() {
    const s = this.saved, css = (s.fontSize === 13 ? '' : `.cm-editor{font-size:${s.fontSize}px}`) + (s.wrap ? '.cm-editor .cm-content{white-space:break-spaces;word-break:break-word;overflow-wrap:anywhere;flex-shrink:1}' : '')
    if (this.look.textContent === css) return
    this.look.textContent = css
    // The editor measures its lines again.
    this.need.view()?.requestMeasure(); window.dispatchEvent(new Event('resize'))
  }

  // ---- the start
  /** Call once, when all commands are there. True when the choice of a workspace is on screen; then nothing else has to be opened. */
  async start(folder = ''): Promise<boolean> {
    applyKeys(this.need.commands, this.saved)
    await this.applyTools().catch(e => this.need.tell(errorText(e)))
    const s = this.saved
    // After a restart that the page about speed asked for, the choice comes also over a folder from the command line.
    if (folder && !s.askNext) { this.started(); return false }
    if (s.askNext) this.keep({ askNext: false })
    if (s.ask || s.askNext) { launcher(this, true); this.started(); return true }
    const w = workspaceOf(s, s.workspace)
    if (w) { this.active = w.path; if (w.folders.length) await this.open(w.folders, false) }
    this.started()
    return false
  }
  /** Opens the files again that were open before Lane started itself anew. */
  async reopen() {
    const all = this.saved.reopen
    if (!all.length) return
    this.keep({ reopen: [] })
    for (const f of all) if (this.need.projects().some(p => same(p, f.root)) && (await this.need.setup.times([f.path]).catch(() => [0]))[0]) await this.need.openFile(f)
  }
  /** Why a command that is switched off here does nothing; "" when it is not switched off. */
  offReason(id: string) {
    const part = (Object.keys(PART_OF) as Part[]).find(p => PART_OF[p]!.includes(id)), tool = Object.keys(HIDES).find(t => HIDES[t]!.includes(id)), names: Record<string, string> = { server: '서버 도구가', db: 'DB 도구가', links: '연결 검사가', junit: 'JUnit이' }
    const off = part && !(part === 'db' ? this.toolOn('db') : this.allows(part)) ? part : tool && !this.toolOn(tool) ? tool : ''
    return off ? `${names[off]} 꺼져 있습니다. Window > 성능 관리나 Help > 플러그인 관리에서 켤 수 있습니다.` : ''
  }
  /** The first page can be used. */
  started() { if (!this.startMs) void this.need.setup.sinceStart().then(ms => { this.startMs ||= ms; for (const w of this.watch) w() }, () => undefined) }
  /** Call after a project was opened or closed. */
  opened() {
    const all = this.need.projects()
    if (this.busy) return
    this.note()
    if (this.saved.added.some(a => a[0] === 'maven')) this.maven()
    if (all.length) { this.wake(); void this.checkTeam() }
  }
  private busy = false
  /** Path of the workspace on screen; "" when projects were opened without one, so that its list stays as it was. */
  active = ''
  /** projects of it that could not be opened now; their drive may only be away */
  private away: string[] = []
  /** Remembers the open projects for the workspace on screen. */
  private note() { if (this.active) this.keep(keepWorkspace(this.saved, this.active, [...this.need.projects(), ...this.away.filter(p => !this.need.projects().some(q => key(p) === key(q)))])) }
  private wake() { for (const [p, when] of Object.entries(this.saved.parts) as [Part, string][]) if (when === 'start' && !this.woken.has(p) && this.allows(p)) { this.woken.add(p); void Promise.resolve().then(() => this.need.wake[p]?.()).catch(e => this.need.tell(errorText(e))) } }
  /** Opens projects one after another. `build` gets the Java analysis ready at once. */
  async open(paths: string[], build: boolean) {
    const bad: string[] = []
    this.busy = true
    try { for (const p of paths) if (!await this.need.openProject(p)) bad.push(p) } finally { this.busy = false }
    this.away = [...this.away.filter(p => !paths.includes(p)), ...bad.filter(p => this.workspaceHas(p))]
    this.note()
    if (this.saved.added.some(a => a[0] === 'maven')) this.maven()
    if (bad.length < paths.length) { this.wake(); void this.checkTeam(); if (build && this.need.store.now.settings.java) await Promise.resolve(this.need.wake.java?.()).catch(e => this.need.tell(errorText(e))) }
  }

  // ---- parts and tools
  allows(p: Part) { return p === 'java' ? this.need.store.now.settings.java : this.saved.parts[p] !== 'off' }
  canSwitch(id: string) { return /^(java|lombok|links|junit|db|git|maven)$|^(driver|lang):/.test(id) }
  toolOn(id: string) {
    const now = this.now.get(id)
    if (now !== undefined) return now
    return id === 'java' ? this.need.store.now.settings.java : id === 'git' || id === 'maven' || id === 'db' ? this.allows(id) : !this.saved.off.includes(id)
  }
  setTool(id: string, on: boolean) { return this.setTools({ [id]: on }) }
  /** `now`: only until the program ends. */
  async setTools(all: Record<string, boolean>, now = false) {
    const java = this.toolOn('java'), lombok = this.toolOn('lombok'), maven = this.toolOn('maven')
    if (now) for (const [id, on] of Object.entries(all)) this.now.set(id, on)
    else {
      const off = new Set(this.saved.off), parts = { ...this.saved.parts }
      for (const [id, on] of Object.entries(all)) {
        this.now.delete(id)
        if (id === 'java') this.need.store.set({ settings: { ...this.need.store.now.settings, java: on } })
        else if (id === 'git' || id === 'maven' || id === 'db') parts[id] = on ? 'first' : 'off'
        else if (on) off.delete(id); else off.add(id)
      }
      this.keep({ off: [...off], parts })
    }
    await this.applyTools()
    if (java !== this.toolOn('java') || lombok !== this.toolOn('lombok') || maven !== this.toolOn('maven')) this.need.javaRestart()
  }
  /** Tells the program what it has to know. */
  applyTools() { return this.need.setup.lombok(this.toolOn('lombok')) }
  /** The Tomcat that a person chose, else the one of the first server of this project. */
  get tomcat() { const root = this.need.root(); return this.saved.tomcat || (root ? new Servers().here(root).servers.find(s => s.home)?.home ?? '' : '') }
  tools(): Promise<Tool[]> { const g = this.need.store.now.settings, t = this.tomcat, added = [...this.saved.added]; if (t && !added.some(a => a[0] === 'tomcat:' + t.toLowerCase())) added.push(['tomcat:' + t.toLowerCase(), t]); return this.need.setup.tools({ root: this.need.root(), settings: g.maven, heap: g.heap, jdk: g.jdk, added }) }
  register(id: string, path: string) {
    if (id === 'jdk') { this.need.store.set({ settings: { ...this.need.store.now.settings, jdk: path } }); this.need.javaRestart(); return }
    if (id === 'maven') { this.keep({ added: [...this.saved.added.filter(a => a[0] !== id), [id, path]] }); this.maven(); return }
    this.keep({ added: [...this.saved.added.filter(a => a[0] !== id), [id, path]], ...id.startsWith('tomcat:') && !this.saved.tomcat ? { tomcat: path } : {} })
  }
  /** The command of Maven that a person registered, for every open project without its own. */
  private maven() {
    const mvn = this.saved.added.find(a => a[0] === 'maven')?.[1], runs = { ...this.need.store.now.runs }
    let more = false
    if (mvn) for (const p of this.need.projects()) { const r = runs[key(p)] ?? savedRun({}); if (!r.mvn) { runs[key(p)] = { ...r, mvn }; more = true } }
    if (more) this.need.store.set({ runs })
  }
  private workspaceHas(p: string) { return !!this.active && !!workspaceOf(this.saved, this.active)?.folders.some(f => key(f) === key(p)) }
  backupTools(name: string) { return this.need.setup.backup('tools', toolsText(name, this)) }
  /** null: as Lane was installed */
  async restoreTools(text: string | null) {
    const f = freshSetup(), t = text === null ? { off: f.off, added: f.added, parts: f.parts, tomcat: '', java: true, jdk: '' } : readTools(text)
    this.now.clear()
    this.need.store.set({ settings: { ...this.need.store.now.settings, java: t.java, jdk: t.jdk } })
    this.keep({ off: t.off, added: t.added, parts: t.parts, tomcat: t.tomcat })
    await this.applyTools(); this.need.javaRestart()
  }
  /** What this computer has for new projects; asked once. */
  facts() { return this.known ??= this.need.setup.facts(this.need.store.now.settings.jdk ? [this.need.store.now.settings.jdk] : []).catch(e => { this.known = null; throw e }) }
  /** Joins the settings that `java.ts` sends to the analysis. */
  javaConfig() { const f = this.saved.formatter; return { import: { maven: { enabled: this.toolOn('maven') } }, ...f ? { format: { settings: { url: f } } } : {} } }
  /** Adds the switches to commands: what is off is neither in the lists nor on the keys. */
  guard(commands: Command[]) {
    for (const c of commands) {
      const part = (Object.keys(PART_OF) as Part[]).find(p => PART_OF[p]!.includes(c.id)), tool = Object.keys(HIDES).find(t => HIDES[t]!.includes(c.id)), was = c.when
      if (part || tool) c.when = () => (!part || (part === 'db' ? this.toolOn('db') : this.allows(part))) && (!tool || this.toolOn(tool)) && (!was || was())
    }
    return commands
  }
  /** The host for the rest of the program: what is switched off does not start, whoever asks for it. */
  host(h: Host): Host {
    const off = (name: string) => Promise.reject(new Error(`${name} 꺼져 있습니다. Window > 성능 관리나 Help > 플러그인 관리에서 켤 수 있습니다.`))
    const git = new Proxy(h.git, { get: (g, k) => { const f = g[k as keyof typeof g] as unknown; return typeof f !== 'function' ? f : (...a: unknown[]) => this.toolOn('git') ? (f as (...a: unknown[]) => unknown).apply(g, a) : off('Git이') } })
    const add = (jars: string[]) => { const all = [...jars]; for (const [id, p] of this.saved.added) if (id.startsWith('driver:') && !all.some(j => key(j) === key(p))) all.push(p); return all.filter(j => this.toolOn('driver:' + j.toLowerCase())) }
    // A file with English letters only is the same in both encodings; the wish of a person decides for the first Korean letter.
    const wish = (f: FileText): FileText => this.saved.encoding === 'EUC-KR' && f.encoding === 'UTF-8' && !f.bom && legacy.has(ext(f.path)) && /^[\x00-\x7f]*$/.test(f.text) && !/(?:encoding|charset)\s*=\s*["']?\s*utf-?8/i.test(f.text.slice(0, 2048)) ? { ...f, encoding: 'EUC-KR' } : f
    return { ...h, git,
      list: async (dir, all) => { const got = await h.list(dir, all); return this.saved.dots ? got : got.filter(e => !e.name.startsWith('.')) },
      read: async path => wish(await h.read(path)),
      findText: (root, q, max) => this.saved.skipBig ? h.findText(root, q, max) : this.need.setup.findText(root, q, max, true), findFiles: (root, t, max) => this.saved.skipBig ? h.findFiles(root, t, max) : this.need.setup.findFiles(root, t, max, true),
      lang: { ...h.lang, find: async kind => this.allows('lang') && this.toolOn('lang:' + kind) ? h.lang.find(kind) : '' },
      db: { drivers: async (root, settings) => add(await h.db.drivers(root, settings)), start: (hear, end) => this.toolOn('db') ? h.db.start(hear, end) : off('DB 도구가') },
      project: async root => { const p = await h.project(root); return this.toolOn('maven') ? p : { ...p, maven: false } },
      tomcat: (root, plan) => this.allows('server') ? h.tomcat(root, plan) : off('서버 도구가'),
    }
  }

  // ---- the file of a team
  sawTeam(root: string, text: string) { if (this.saved.team.seen[key(root)] !== text) this.keep({ team: { ...this.saved.team, seen: Object.fromEntries([...Object.entries(this.saved.team.seen).filter(([k]) => k !== key(root)), [key(root), text]].slice(-20)) } }) }
  private checked = new Map<string, number>()
  /** Call when the window comes back to the front. Reads the file only when its time changed. */
  async checkTeam() {
    const root = this.need.root()
    if (!root || !this.saved.team.watch) return
    const path = `${root}\\${TEAM_PLACE}`, [time = 0] = await this.need.setup.times([path]).catch(() => [0])
    if (!time || this.checked.get(key(root)) === time) return
    this.checked.set(key(root), time)
    const text = (await this.need.host.read(path).catch(() => null))?.text
    if (text === undefined) return
    const seen = this.saved.team.seen[key(root)]
    if (seen === text) return
    this.need.alert({ id: 'team:' + key(root), icon: 'warn', title: seen === undefined ? '이 프로젝트에 팀 설정이 있습니다' : '팀 설정이 바뀌었습니다', text: '내 설정과 비교하고 다른 항목만 적용할 수 있습니다.', button: '비교하기', run: () => this.teamSetup() })
  }

  // ---- windows and pages
  async askYes(title: string, text: string, yes: string, cancel = true) { return ask(title, text, [{ text: yes, value: true, main: true }, ...cancel ? [{ text: '취소', value: false }] : []], !cancel) }
  askOne(title: string, text: string, all: [string, string][]) { return ask(title, text, [...all.map(([value, text], i) => ({ value, text, main: !i })), { value: '', text: '취소' }], '') }
  newProject() { newProject(this) }
  folder(start: { path?: string; way?: 'plain' | 'import' } = {}) { openFolder(this, start) }
  workspace() { launcher(this) }
  settings(page?: string) { preferences(this, page) }
  plugins() { plugins(this) }
  teamSetup() { teamSetup(this) }
  performance() { this.need.openPage(performancePage(this)) }
  /** Draws "무엇을 이어서 할까요?" into its place. */
  welcome(host: HTMLElement) { return drawWelcome(host, this) }

  /** For the menus and the keys; the program takes its own "folder", "settings" and "welcome" out for these. */
  commands(): Command[] {
    const { need } = this, line = async (name: 'deleteLine' | 'copyLineDown') => { const v = need.view(); if (v) (await import('@codemirror/commands'))[name](v) }, editing = () => !!need.view()?.hasFocus
    return [
      { id: 'newProject', name: '새 프로젝트', keys: '', run: () => this.newProject() }, { id: 'folder', name: '폴더 또는 프로젝트 열기', keys: 'Ctrl+O', run: () => this.folder() }, { id: 'openProjects', name: '폴더에서 프로젝트 찾아 열기', keys: '', run: () => this.folder({ way: 'import' }) },
      { id: 'workspace', name: '작업공간 바꾸기', keys: '', run: () => this.workspace() }, { id: 'settings', name: '설정', keys: 'Ctrl+,', run: () => this.settings() }, { id: 'performance', name: '성능 관리', keys: '', run: () => this.performance() },
      { id: 'plugins', name: '플러그인 관리', keys: '', run: () => this.plugins() }, { id: 'teamSetup', name: '팀 설정 적용', keys: '', run: () => this.teamSetup() }, { id: 'welcome', name: '시작 화면', keys: '', run: () => need.showWelcome() },
      { id: 'deleteLine', name: '줄 삭제', keys: 'Ctrl+D', when: editing, repeat: true, run: () => line('deleteLine') }, { id: 'copyLine', name: '줄 복사', keys: 'Ctrl+Alt+Down', when: editing, repeat: true, run: () => line('copyLineDown') },
    ]
  }
}
