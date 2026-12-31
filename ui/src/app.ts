import { josa } from './josa'
import type { ViewUpdate } from '@codemirror/view'
import { Vcs } from './vcs'
import { Servers } from './servers'
import { testLens } from './servers/lens'
import type { Command } from './commands'
import { h } from './dom'
import type { Editor } from './editor'
import type { Break } from './debug'
import { FindText } from './findtext'
import { History } from './history'
import { CrudPage, type CrudTable, type Made } from './crudpage'
import { linkPage } from './linkpage'
import { type Ask, type LinkReport, named, type NamePlan, Tools } from './tools'
import { DbPage } from './dbpage'
import { httpIcon, HttpPage } from './httppage'
import { bugIcon, fileIcon, icon, logo, testIcon, bulbIcon } from './icons'
import { browserKey, matches, chord, heldKey } from './keys'
import { Calm } from './latest'
import { ask, askForm, askSome, askText, layerOpen, tell } from './layers'
import { info } from './info'
import { base, ext, below, folder, inside, key, same } from './paths'
import { type Page, Pages } from './pages'
import { Requests } from './requests'
import { isJava, isVirtual, Java } from './java'
import { Langs } from './lang'
import { Bottom } from './bottom'
import type { Console } from './console'
import { problemSpots, Spots } from './lists'
import { type CodeAction, type Command as ServerCommand, type DocSymbol, type Location, type WorkspaceEdit, toUri } from './lsp'
import { places } from './places'
import { dots, popup } from './popup'
import { applyEdit } from './workedit'
import { Runs, type RunSaved, savedRun, utf8 } from './runs'
import { RunView } from './runview'
import { RouteLine } from './routeline'
import { SearchAll } from './searchall'
import { takeTeam, teamText } from './team'
import { DoubleShift } from './shift'
import { Setup } from './setup'
import { SCHEMES } from './setup/keys'
import { type RecentFile, Store, type Theme, type View } from './store'
import { type Doc, Tabs } from './tabs'
import { Tree } from './tree'
import { TreeView } from './treeview'
import { type Entry, errorText, type Host, type Place, type Step } from './types'
import { version } from '../package.json'
import { windowBar } from './windowbar'
import { MenuBar } from './menubar'
import { Group } from './group'
import { AnyFile, blank, encodingName, kindOf, noText } from './anyfile'
import { Agents, type AgentCommand, type Screen } from './agents'
import { agentIcon } from './agents/marks'
import { stateNames } from './agents/session'
import { Outline } from './outline'
import { LinkBox } from './pair'
import { Above } from './above'
import { MapperCheck } from './mappercheck'
import { fixTitle, layerFixes } from './makemethod'
import { kin, nameKind, refactorBox } from './refactor'
import { readStatement, statementsOf, type Statement } from './mappersql'
import { DebugView, valuesIn } from './debugview'
import { Problems } from './problems'

const SHOWN = 7
/** Stands among the projects for the settings of all servers; no folder of the disk. */
const SERVERS = 'lane:servers'
const debugTabs = ['console', 'shell'] as const
const tabsOf = { main: ['problems', 'console', 'servers', 'terminal'], servers: ['problems', 'properties', 'servers', 'data', 'console'], debug: debugTabs, beside: ['problems', 'console'], plain: ['terminal', 'problems'] }
const themeNames: Record<Theme, string> = { system: '시스템 설정', light: '밝게', dark: '어둡게' }
/** Screens of the agents that fill the window, with their place on the rail. */
type Room = 'agents' | 'workflow' | 'chat' | 'notes'
const rooms: Record<Exclude<Screen, 'side' | 'agentPrefs'>, string> = { agents: '에이전트', workflow: '워크플로', flows: '진행 중인 흐름', chat: '대화방', notes: '노트' }
/** Files that can be part of a request; they have the request line above them. */
const webFile = (path: string) => /\.(java|jsp|jspf|tag|xml)$/i.test(path)
const endings: Record<string, string> = { '\n': 'LF', '\r\n': 'CRLF', '\r': 'CR' }

export class App {
  readonly store: Store
  readonly tabs: Tabs
  readonly history = new History()
  /** The project of the file on screen; everything that works on one project takes this one. */
  root = ''
  /** All open projects, as they stand in the tree. */
  projects: string[] = []
  tree: Tree | null = null
  readonly commands: Command[] = []
  readonly setup: Setup
  private runsWatch = new Set<() => void>()
  private ed: typeof import('./editor') | undefined
  private editor: Editor | undefined
  private treeView = new TreeView((path, stay) => void this.go({ path, line: 0, col: 0 }, false, stay), (e, at, key) => void this.fileMenu(e, at, key).catch(x => tell(errorText(x))))
  private route: RouteLine
  private any: AnyFile
  readonly search: SearchAll
  readonly finder: FindText
  private shift = new DoubleShift()
  private shown: Doc | null = null
  private folderTurn = 0
  private focusCalm: Calm

  // The fixed parts of the page.
  private tabBar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': '열린 파일' })
  /** Beside the row, not in it: it would lie over the last file when the row is scrolled. */
  private tabMore = h('button', { class: 'tabdots', title: '편집기 메뉴', 'aria-label': '편집기 메뉴', onclick: (e: Event) => void this.tabMenu(e.currentTarget as HTMLElement) }, icon('more'))
  private tabRow = h('div', { class: 'tabrow' }, this.tabBar, this.tabMore)
  private banner = h('div', { class: 'banner', hidden: true, role: 'alert' })
  private paper = h('div', { class: 'paper' })
  private startBox = h('div', { class: 'startbox' })
  private work = h('div', { class: 'work', hidden: true })
  private status = h('footer', { class: 'status' })
  private left = h('section', { class: 'panel left', 'aria-label': '왼쪽 패널' })
  private projectBox = h('div', { class: 'view' })
  private emptyBox = h('div', { class: 'view' })
  private rail: Record<View | 'changes' | 'db' | Room, HTMLButtonElement>
  readonly agents: Agents
  /** The session beside the editor instead of the Outline. */
  private beside = false
  private rightBox = h('div', { class: 'rightcol' })
  private fullBox = h('div', { class: 'fullbox', hidden: true })
  private middle = h('div', { class: 'middle' })
  readonly menus: MenuBar
  private runName = h('span', { class: 'name' }, '실행할 것 고르기')
  private requests: Requests
  readonly vcs: Vcs
  readonly servers: Servers
  private serverTools = h('span', { class: 'svtools', hidden: true })
  /** Servers, Properties or the databases stand below: the tabs of that view. */
  private atServers = false
  /** The tabs below that belong to what is on the page, and the sizes that go with them. */
  private get mode() { return this.debugs ? 'debug' : this.beside ? 'beside' : this.plainFile ? 'plain' : this.atServers ? 'servers' : 'main' }
  private get plainFile() { const d = this.tabs?.active; return !!d && !this.pages.on && !this.welcome && !webFile(d.path) && !isVirtual(d.path) }
  private wasPlain = false
  private belowBefore: Bottom['on'] = null
  private tools: Tools
  private runs: Runs
  private runView: RunView
  private debugView: DebugView
  private runBox = h('div', { class: 'view' })
  private pageBox = h('div', { class: 'pagebox', hidden: true })
  readonly java: Java
  readonly langs: Langs
  readonly bottom: Bottom
  private problems: Problems
  private outlineView: Outline
  private consoleTab: Group
  private terminalTab: Group
  private uses: Spots
  private consoles = new Set<Console>()
  private names = new Map<string, string>()
  readonly pages = new Pages(() => this.draw())
  private split = h('div', { class: 'split', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': '왼쪽 패널 너비', tabindex: '0' })
  private bar: Record<'create' | 'test' | 'plugins' | 'save' | 'settings' | 'runPicked' | 'debugPicked' | 'stopPicked', HTMLButtonElement>

  constructor(private host: Host, private page: HTMLElement, store = new Store()) {
    this.store = store
    this.setup = this.makeSetup(host)
    host = this.setup.host(host)
    const read = host.read.bind(host)
    // Classes out of a library are opened like files, but come from the Java server.
    host = this.host = { ...host, read: async path => {
      if (isVirtual(path)) return this.java.readClass(path)
      if (noText(path)) return blank(path)
      // What is no text still gets its tab, with ways to open it elsewhere.
      try { return await read(path) } catch (e) { if (/^텍스트가 아닌 파일/.test(errorText(e))) return blank(path); throw e }
    } }
    this.java = new Java({
      host: host.java, file: p => this.host.read(p), read: async p => (await this.host.read(p)).text, root: () => this.root, roots: () => this.projects, settings: () => { const s = this.store.now.settings; return { on: s.java, auto: s.auto, heap: s.heap, idle: s.idle, jdk: s.jdk, maven: s.maven } }, more: () => this.setup.javaConfig(),
      changed: path => this.javaChanged(path), apply: async e => { await this.workEdit(e); return true }, tell,
    })
    this.langs = new Langs(host, { file: p => this.host.read(p), root: () => this.root, roots: () => this.projects, settings: () => ({ on: true, heap: 0, idle: this.store.now.settings.idle, jdk: '', maven: '' }), changed: path => this.javaChanged(path), apply: async e => { await this.workEdit(e); return true }, tell })
    this.problems = new Problems(() => this.root, p => void this.go(p))
    this.uses = new Spots(() => this.root, p => void this.go(p))
    const more = (title: string, run: () => unknown) => h('button', { class: 'tool small', title, 'aria-label': title, onclick: () => void Promise.resolve(run()).catch(e => tell(errorText(e))) }, icon('plus', 14))
    this.consoleTab = new Group('console', 'Console', '실행하면 출력이 여기에 나옵니다.')
    // One output needs no row of tabs: its own line above it says what it is.
    this.consoleTab.el.classList.add('lone')
    this.terminalTab = new Group('terminal', 'Terminal', '여기를 누르면 터미널을 엽니다.', () => void this.terminal(this.root).catch(e => tell(errorText(e))), more('새 터미널 (Ctrl+`)', () => this.terminal(this.root)))
    this.terminalTab.el.querySelector<HTMLElement>('.gempty')!.addEventListener('click', () => this.terminalTab.shown())
    this.outlineView = new Outline({ host, root: () => this.root, symbols: async d => { const s = this.smart(d.path); return s ? await s.symbols(d) ?? [] : null }, go: p => void this.go(p) })
    this.bottom = new Bottom({ get: () => { const s = this.store.now, m = this.mode; return m === 'debug' ? s.debugBottom : m === 'servers' ? s.serverBottom : s.bottom === 222 ? m === 'plain' ? 190 : m === 'beside' ? 196 : 222 : s.bottom }, set: px => this.store.set(this.debugs ? { debugBottom: px } : this.atServers ? { serverBottom: px } : { bottom: px }), shown: bottomShown => { this.store.set({ bottomShown }); if (bottomShown && this.welcome && this.root) { this.welcome = false; this.draw() } } }, [this.serverTools])
    // Left in front without a shell, the view would start one again and take the keys away from the text.
    this.terminalTab.emptied = () => { if (this.bottom.visible && this.bottom.on === this.terminalTab) this.bottom.show(this.problemTab) }
    this.bottom.picked = p => {
      // Problems and Console stand among the tabs of the servers too; only another tab leaves them.
      this.atServers = ['servers', 'properties', 'data'].includes(p.id) || this.atServers && (p.id === 'problems' || p.id === 'console')
      this.serverTools.hidden = p.id !== 'servers'
      this.bottom.only(tabsOf[this.mode])
    }
    this.tabs = new Tabs({
      host,
      makeState: async f => {
        // The file may get another name while its tab is open.
        const named = this.placeOf(f.path)
        const [ed, lang] = await Promise.all([this.loadEditor(), this.langs.find(f.path)]), open = () => this.tabs.docs.map(d => ({ path: d.path, doc: d.state.doc }))
        return ed.makeState(f, u => this.heard(u), isJava(f.path) || isVirtual(f.path) ? [isVirtual(f.path) ? [] : ed.breakParts(l => this.toggleBreak(named.path, l), (l, at) => void this.breakMenu(named.path, l, at)), ed.javaParts(this.java, () => this.shown, ed.common(f.path, open), (d, i) => void this.definition(d, i), (o, m) => this.sqlOf(o, m)), isVirtual(f.path) ? [] : testLens(this.servers.tests, f.path, (t, d) => void this.servers.runLine(named.path, this.shown?.path === named.path ? this.shown.state.doc.toString() : f.text, t, d))] : lang ? ed.javaParts(lang, () => this.shown, ed.common(f.path, open), (d, i) => void this.definition(d, i)) : ed.plainParts(f.path, open))
      },
      apply: (d, s) => this.editor!.apply(d, s),
      reloadParts: i => this.ed!.reloadParts(i),
      askUnsaved: docs => ask('저장하지 않은 파일이 있습니다', docs.length === 1 ? `${docs[0]!.name}의 변경 내용을 저장할까요?` : `파일 ${docs.length}개의 변경 내용을 저장할까요?\n\n${docs.slice(0, 10).map(d => d.name).join('\n')}${docs.length > 10 ? `\n외 ${docs.length - 10}개` : ''}`,
        [{ text: '저장', value: 'save', main: true }, { text: '저장 안 함', value: 'drop' }, { text: '취소', value: 'cancel' }], 'cancel'),
      askGone: d => ask('디스크에 파일이 없습니다', `${d.name} 파일이 지워졌거나 이름이 바뀌었습니다.\n${d.path}\n\n이 자리에 다시 만들고 화면의 내용을 저장할까요?`, [{ text: '다시 만들기', value: true, main: true }, { text: '취소', value: false }], false),
      create: p => this.host.create(folder(p), base(p), false, ''),
      encodingFor: p => this.firstEncoding(p),
      askConflict: d => ask('디스크의 파일이 바뀌었습니다', `${d.name} 파일을 다른 프로그램이 고쳤습니다.\n다시 읽으면 화면의 내용이 디스크의 내용으로 바뀝니다. 고치던 내용은 Ctrl+Z로 되돌릴 수 있습니다.`,
        [{ text: '다시 읽기', value: 'reload', main: true }, { text: '취소', value: 'cancel' }], 'cancel'),
      tell,
      changed: () => this.draw(),
    })
    const go = (p: Place) => void this.go(p)
    this.any = new AnyFile({ root: p => this.owner(p), host, tell, openNamed: (n, l) => void this.openNamed(n, l).catch(e => tell(errorText(e))), changed: d => { if (this.any.way(d) === 'plain') this.editor!.plain(d); else void this.editor!.colour(d); this.draw() }, edit: (d, text) => this.editor!.apply(d, { changes: { from: 0, to: d.state.doc.length, insert: text }, userEvent: 'input' }) })
    this.route = new RouteLine({ host, root: () => this.root, go, stop: (s, all) => {
      const x = s.steps.at(-1)!, run = async () => {
        if (s.kind === 'url') { this.http().pick(x.label); return }
        if (s.kind === 'table') { await this.db().pick(s.label); return }
        if (s.kind === 'mapper' || s.kind === 'view') await this.openPair(all, s.kind); else await this.go({ path: x.path, line: x.line, col: 0 })
      }
      run().catch(e => tell(errorText(e)))
    }, menu: (s, at) => void (async () => {
      const items = s.kind === 'table' ? s.steps[0]!.label.split(', ').map(value => ({ text: value, side: '테이블', value: { table: value, step: null as Step | null } })) : s.steps.filter(x => x.path).map(x => ({ text: `${base(x.path)}만 열기`, side: x.label, value: { table: '', step: x as Step | null } }))
      const got = await popup('요청 경로', items, at)
      if (got?.table) await this.db().pick(got.table); else if (got?.step) await this.go({ path: got.step.path, line: got.step.line, col: 0 })
    })().catch(e => tell(errorText(e))) })
    this.requests = new Requests({ host, root: () => this.root, go, roots: () => this.projects, send: (e, r) => this.http().fill(e, r) })
    const vcsPage: Page = { id: 'vcs', title: '변경과 커밋', icon: () => icon('branch'), el: h('div'), full: true, shown: () => this.vcs.shown() }
    this.vcs = new Vcs({
      host, vcs: host.vcs, projects: () => [this.root, ...this.projects.filter(p => p !== this.root)].filter(Boolean), unsaved: () => this.tabs.unsaved.map(d => d.path), here: () => this.shown && !isVirtual(this.shown.path) ? this.shown.path : '', open: path => void this.go({ path, line: 0, col: 0 }),
      touched: () => this.focusCalm.poke(0), saved: () => this.store.now.vcs, save: vcs => this.store.set({ vcs }), show: () => this.pages.open(vcsPage), tell, who: p => this.agents.core.sessions.find(s => [...s.files].some(f => same(f, p)))?.name ?? '',
    })
    vcsPage.el = this.vcs.el
    this.vcs.onchange = () => { this.treeView.update(); this.drawStatus() }
    this.treeView.side = n => n.parent ? n.entry.dir ? '' : this.vcs.mark(n.entry.path) : (v => !v ? '' : v.way !== 'none' ? v.name : this.loose.has(key(n.entry.path)) ? '일반 폴더' : '형상관리 없음')(this.vcs.of(n.entry.path))
    const saved = () => this.store.now.runs[key(this.root)] ?? savedRun({ home: Object.values(this.store.now.runs).find(r => r.home)?.home, mvn: Object.values(this.store.now.runs).find(r => r.mvn)?.mvn })
    const keepRun = (c: Partial<RunSaved>) => this.store.set({ runs: { ...this.store.now.runs, [key(this.root)]: { ...saved(), ...c } } })
    this.tools = new Tools(host)
    this.runs = new Runs({
      outside: () => this.outside(),
      host, java: this.java, root: () => this.root, saved, keep: keepRun, jdk: () => this.store.now.settings.jdk, settingsXml: () => this.store.now.settings.maven, breaks: () => this.breaks, tell, more: () => this.servers?.choices() ?? [], built: () => this.servers.built(), traps: () => this.store.now.traps.filter(t => t.on).map(t => t.name),
      makeConsole: async () => { const { Console } = await import('./console'), c = new Console({ term: this.host.term, open: (n, l) => void this.openNamed(n, l) }); this.consoles.add(c); return c },
      show: r => { this.bottom.open(this.consoleTab); this.consoleTab.open({ id: r.id, title: r.title, el: h('div', { class: 'view' }, h('div', { class: 'cname' }, h('span', { class: 'name', title: r.label ?? r.title }, r.label ?? r.title), h('button', { class: 'x', title: '닫기', 'aria-label': `${r.title} 닫기`, tabindex: '-1', onclick: () => { const p = this.consoleTab.all.find(q => q.id === r.id); if (p) void this.consoleTab.drop(p) } }, icon('close', 11))), r.console.el), shown: () => r.console.resize(), close: async () => {
        if (!r.ended && !await ask(`${josa(r.title, '이')} 실행 중입니다`, '끝내고 닫을까요?', [{ text: '끝내기', value: true, main: true }, { text: '취소', value: false }], false)) return false
        await this.runs.stop(r); this.consoles.delete(r.console); r.console.dispose()
        const i = this.runs.all.indexOf(r); if (i >= 0) this.runs.all.splice(i, 1)
        this.runView.draw(); return true
      } }) },
      save: async () => { const all = this.tabs.unsaved; if (!all.length) return true; if (!await ask('저장하고 실행할까요?', `저장하지 않은 파일이 있습니다.\n\n${all.slice(0, 10).map(d => d.name).join('\n')}`, [{ text: '저장하고 실행', value: true, main: true }, { text: '취소', value: false }], false)) return false; await this.save(all); return !this.tabs.unsaved.length },
      ask: (title, text, yes) => ask(title, text, [{ text: yes, value: true }, { text: '취소', value: false, main: true }], false),
      changed: () => { this.runView.draw(); this.debugView.draw(); this.drawBar() },
      stand: f => { void (async () => {
        const n = ++this.standTurn
        if (this.stood && this.ed) { const d = this.tabs.find(this.stood); if (d) this.editor?.apply(d, this.ed.nowSpec(0)) }
        this.stood = ''
        if (!f?.path) return
        if (this.store.now.view !== 'run' || !this.showsLeft) this.view('run')
        if (!await this.go({ path: f.path, line: f.line, col: 0 }) || n !== this.standTurn) return
        const d = this.tabs.find(f.path); if (!d) return
        this.stood = f.path; this.editor!.apply(d, this.ed!.nowSpec(f.line))
        const all = await this.runs.debug?.variables().catch(() => []) ?? []
        if (n === this.standTurn && f.line > 0 && f.line <= d.state.doc.lines) this.editor!.apply(d, this.ed!.nowSpec(f.line, valuesIn(d.state.doc.line(f.line).text, all)))
      })() },
    })
    this.runView = new RunView({
      runs: this.runs, root: () => this.root, saved, keep: keepRun, tell, go,
      show: r => { const p = this.consoleTab.all.find(q => q.id === r.id); if (p) { this.bottom.open(this.consoleTab); this.consoleTab.open(p) } }, browse: url => { this.store.set({ http: { ...this.store.now.http, base: url.replace(/\/$/, '') } }); void this.host.browse(url).catch(e => tell(errorText(e))) },
      pickFolder: () => this.host.pickFolder(), pickFile: (t, e) => this.host.pickFile(t, e), askText: async (t, v, y) => await askText(t, v, y) ?? '',
    })
    this.debugView = new DebugView({
      runs: () => this.runs.all, now: () => this.runs.debug, root: () => this.root, breaks: () => this.breaks, tell, go, stop: r => this.runs.stop(r),
      setBreak: (b, c) => { const rest = this.breaks.filter(x => !(same(x.path, b.path) && x.line === b.line)); this.setBreaks(c ? [...rest, { ...b, ...c }] : rest); this.drawBreaks(b.path) },
      traps: () => this.store.now.traps, setTraps: traps => { this.store.set({ traps }); this.debugView.draw(); for (const r of this.runs.all) r.debug?.trap().catch(e => tell(errorText(e))) },
      menu: (b, at) => void this.breakMenu(b.path, b.line, at), askText: async (t, v, y) => await askText(t, v, y) ?? '',
    })
    this.agents = this.makeAgents()
    this.agents.onchange = () => { if (this.bar) this.drawBar() }
    this.servers = new Servers({
      server: host.server, host, runs: this.runs, java: this.java, root: () => this.root, roots: () => this.projects,
      removed: (page, dir) => { const p = page && this.pages.all.find(q => q.id === page.id); if (p) this.pages.close(p); if (dir) void this.tabs.close(this.tabs.docs.filter(d => inside(dir, d.path))).catch(e => tell(errorText(e))) }, active: () => this.shown && !this.pages.on ? { path: this.shown.path, text: this.shown.state.doc.toString() } : null,
      jdk: () => this.store.now.settings.jdk, settingsXml: () => this.store.now.settings.maven, oldHome: () => saved().home, moreHomes: () => [this.setup.saved.tomcat, ...this.setup.saved.added.filter(a => a[0].startsWith('tomcat:')).map(a => a[1])], runtimes: () => this.setup.settings('runtimes'), save: async () => { const all = this.tabs.unsaved; if (all.length) await this.save(all); return !this.tabs.unsaved.length },
      ask: (title, text, yes) => ask(title, text, [{ text: yes, value: true, main: true }, { text: '취소', value: false }], false),
      keep: (title, text) => ask<boolean | null>(title, text, [{ text: '저장', value: true, main: true }, { text: '저장 안 함', value: false }, { text: '취소', value: null }], null), tell, go, openNamed: (n, l) => void this.openNamed(n, l).catch(e => tell(errorText(e))),
      show: v => { if (v === 'debug') this.view('run'); else if (v === 'junit') this.showTests(); else this.bottom.open(this.servers[v]) }, showConsole: r => { const p = this.consoleTab.all.find(q => q.id === r.id); if (p) { this.bottom.open(this.consoleTab); this.consoleTab.open(p) } },
      openPage: p => this.pages.open(p), changed: () => { if (this.bar) this.drawBar(); void this.treeServers(); this.tested() },
    })
    this.testBox.append(this.testStub, this.servers.junit.el)
    this.serverTools.append(this.servers.servers.tools)
    const own = this.setup.commands()
    this.commands.push(...this.setup.guard([...own, ...[...this.makeCommands(), ...this.servers.commands()].filter(c => !own.some(o => o.id === c.id))]))
    this.runs.watch.add(() => { for (const f of this.runsWatch) f() })
    this.search = new SearchAll({ host, root: () => this.root, recent: () => this.store.now.files.filter(f => same(f.root, this.root)).slice(0, 8).map(f => f.path), commands: this.commands, go, roots: () => this.projects, tables: () => (this.dbPage?.names() ?? []).map(t => ({ ...t, open: () => { this.db(); return t.open() } })), run: c => this.run(c), used: () => this.store.now.used, sessions: () => this.agents.core.sessions.map(s => ({ name: s.name, side: base(s.root), open: () => this.agents.open(s) })) })
    this.finder = new FindText({ host, root: () => this.root, unsaved: () => this.tabs.unsaved.length, go, roots: () => this.projects, openFiles: () => this.tabs.docs.map(d => ({ path: d.path, text: d.state.doc.toString() })), keep: (spots, text) => { this.toMain(); this.uses.set(spots, text); this.bottom.open({ id: 'uses', title: 'Search', el: this.uses.el, shown: () => this.uses.seen(), close: () => true }); this.uses.focus() } })
    this.focusCalm = new Calm(150, async () => { void this.setup.checkTeam(); this.above.reset(); await this.tabs.checkAll(); await this.outside(); await this.tree?.refresh(); if (this.shown && this.ed) this.route.at(this.ed.placeOf(this.shown), true); await this.loadRequests() })
    const button = (id: string, name: Parameters<typeof icon>[0], text = '') => {
      const c = this.commands.find(c => c.id === id)!, title = c.name + (c.keys ? ` (${c.keys})` : '')
      return h('button', { class: text ? 'tool text' : 'tool', title, 'aria-label': title, onclick: () => this.run(c) }, icon(name), text)
    }
    const side = (id: string, name: Parameters<typeof icon>[0], text: string) => { const b = button(id, name, text); b.className = 'rb'; b.replaceChildren(icon(name, 20), h('span', null, text)); return b }
    this.menus = new MenuBar(this.commands, c => this.run(c))
    this.rail = { project: side('panel', 'code', '프로젝트'), run: side('run', 'bug', 'Debug'), changes: side('changes', 'branch', '형상관리'), db: side('db', 'database', 'Database'), agents: side('agents', 'grid', '에이전트'), workflow: side('workflow', 'flow', '워크플로'), chat: side('chat', 'chat', '대화방'), notes: side('notes', 'note', '노트') }
    const named = (b: HTMLButtonElement, title: string) => { b.title = title; b.setAttribute('aria-label', title); return b }
    const test = named(button('junit', 'check'), 'JUnit Test'); test.replaceChildren(testIcon(17))
    this.bar = { create: named(button('newProject', 'plus'), 'New'), test, plugins: side('plugins', 'plug', '플러그인'), save: named(button('save', 'save'), 'Save'), runPicked: button('runPicked', 'play'), debugPicked: button('debugPicked', 'bug'), stopPicked: button('stopPicked', 'stop'), settings: side('settings', 'gear', '설정') }
    for (const k of ['runPicked', 'debugPicked', 'stopPicked'] as const) this.bar[k].classList.add(k)
  }

  private makeSetup(host: Host) {
    const app = this
    return new Setup({
      host, setup: host.setup, store: this.store, commands: this.commands, root: () => this.root, projects: () => this.projects, tell,
      saved: () => { try { return JSON.parse(localStorage.getItem('lane-setup') ?? 'null') } catch { return null } }, keep: s => localStorage.setItem('lane-setup', JSON.stringify(s)),
      openProject: p => this.openFolder(p), closeProjects: async () => { for (const p of [...this.projects]) if (!await this.closeProject(p)) return false; return true }, openFile: f => this.openRecent(f),
      openFiles: () => [...this.tabs.docs].sort((a, b) => Number(a === this.shown) - Number(b === this.shown)).filter(d => !isVirtual(d.path) && this.projects.some(p => inside(p, d.path))).map(d => ({ path: d.path, root: this.owner(d.path) })),
      openPage: p => { this.toMain(); this.pages.open(this.pages.all.find(q => q.id === p.id) ?? p) }, showWelcome: () => { this.pages.hide(); this.welcome = true; this.startKey = ''; this.draw() },
      run: id => { const c = this.commands.find(c => c.id === id); if (c) this.run(c) }, sessions: () => this.agents.core.sessions.map(s => ({ sign: agentIcon(s.agent), name: s.name, text: [base(s.root), s.question?.text.split('\n')[0]!.slice(0, 80) || s.doing].filter(Boolean).join(', '), state: stateNames[s.state], waiting: s.state === 'waiting', go: () => this.agents.open(s) })),
      runtimes: () => this.servers.runtimes(), tomcatChanged: () => void this.servers.control.findHomes().catch(e => tell(errorText(e))),
      theme: theme => this.recolour(theme), javaRestart: () => { const was = this.java.state; this.java.stop(); if (was !== 'off' && this.store.now.settings.java) this.java.start().catch(() => undefined) },
      refreshTree: async () => { await this.tree?.refresh() }, layout: () => this.draw(), view: () => this.editor?.view ?? null, runs: { get busy() { return app.runs?.busy ?? '' }, watch: this.runsWatch },
      runText: () => teamText(this.store, key(this.root)), takeRun: t => { takeTeam(this.store, key(this.root), t); this.runView.draw() }, alert: a => this.agents.alert(a),
      wake: { java: () => this.java.start(), server: () => this.servers.load(), maven: () => this.runs.load(), git: () => this.vcs.refresh(), db: () => this.root ? this.tools.ask('crudTables', { root: this.root }) : undefined, lang: async () => { for (const l of this.langs.list) await l.start() } },
      mayRestart: async () => { if (!await this.tabs.mayEnd() || !await this.vcs.mayEnd() || !await this.agents.mayClose()) return false; this.vcs.dispose(); await this.agents.dispose(); return true },
    })
  }
  private testsRun = false
  /** Tells the list of things to look at how the tests ended. */
  private tested() {
    const t = this.servers?.tests, was = this.testsRun
    if (!t || was === t.running) return
    this.testsRun = t.running
    if (t.running) return
    const n = t.counts, bad = n.failures + n.errors
    if (bad) this.agents.testsFailed(`JUnit 테스트 ${bad}건 실패`, `${n.total}개 중 ${n.passed}개 통과`); else if (n.passed) this.agents.testsPassed()
  }
  private makeAgents() {
    const h2 = this.host
    return new Agents({
      host: h2.agents, files: h2, root: () => this.root, projects: () => this.root ? [this.root, ...this.projects.filter(p => !same(p, this.root))] : [],
      here: () => { const d = this.shown; if (!d || isVirtual(d.path) || !this.ed) return null; const { main } = d.state.selection, line = (n: number) => d.state.doc.lineAt(n).number; return { path: d.path, line: line(main.from), to: line(main.to), text: d.state.sliceDoc(main.from, main.to) } },
      problems: () => problemSpots(new Map([this.java, ...this.langs.list].flatMap(j => [...j.problems])), k => this.names.get(k) ?? k).map(s => ({ path: s.path, line: s.line, text: s.text, error: s.level === 1 })),
      unsaved: () => this.tabs.unsaved.map(d => d.path),
      route: async () => this.shown && !isVirtual(this.shown.path) ? this.route.files(this.ed!.placeOf(this.shown)) : [],
      tables: async () => await this.dbPage?.summary() ?? '',
      serverError: () => this.runs.all.filter(r => r.url).at(-1)?.console.lastError() ?? '',
      links: async () => { const d = this.shown; if (!d) throw new Error('편집기에 JSP나 매퍼, 컨트롤러 파일을 여세요.'); const r = await this.tools.ask<LinkReport>('check', { root: this.root, file: d.path, line: this.ed!.placeOf(d).line }); if (!r.rows.length) return { title: r.title, all: 0, bad: 0, none: r.message || '검사할 이름이 없습니다.' }; return { title: r.title, all: r.rows.length, bad: r.rows.filter(x => x.state === 'MISSING').length } },
      tests: root => this.testCommand(root),
      doc: path => { const d = this.tabs.find(path); return d ? { state: d.state, dirty: d.dirty, apply: s => this.editor!.apply(d, s), save: () => this.save([d]) } : null },
      disk: async paths => { this.java.disk(paths); await this.tabs.checkAll(); await this.tree?.refresh(); this.mapperCheck.again(); this.route.at(this.shown && this.ed ? this.ed.placeOf(this.shown) : null, true); await this.loadRequests() },
      open: p => this.go(p), openNamed: (n, l) => void this.openNamed(n, l, true).catch(e => tell(errorText(e))),
      show: s => this.showAgents(s),
      showChanges: (path?: string, root?: string) => void this.vcs.open(root || (path ? this.owner(path) : '') || this.root, path ?? '').catch(e => tell(errorText(e))),
      showTests: () => this.showTests(), preferences: page => this.setup.settings(page), tell,
    })
  }
  /** How the build tool runs all tests; null without one. */
  private async testCommand(root = this.root) {
    const p = await this.host.project(root), saved = this.store.now.runs[key(root)]?.mvn, xml = this.store.now.settings.maven, env: Record<string, string> = {}
    if (!p.maven && !p.gradle) return p.scripts.includes('test') ? { command: utf8(['npm.cmd', 'test'], true), env } : null
    const jdk = this.store.now.settings.jdk || (await this.host.java.info(root, [])).jdks[0]?.path
    if (jdk) env.JAVA_HOME = jdk
    return { command: utf8(p.maven ? [saved || p.mavenCommand || 'mvn.cmd', ...xml ? ['-s', xml] : [], '-q', 'test'] : [root + '\\gradlew.bat', 'test'], true), env }
  }
  private showAgents(s: Screen) {
    if (s === 'agentPrefs') { this.agents.commands.agentPrefs(); return }
    if (s !== 'side') { this.pages.open(this.pages.all.find(p => p.id === s) ?? { id: s, title: rooms[s], icon: () => icon(s === 'chat' ? 'chat' : s === 'notes' ? 'note' : s === 'agents' ? 'terminal' : 'flow'), el: this.agents.screens[s], full: true, shown: () => this.agents.shown(s) }); return }
    this.beside = true
    this.toMain()
    this.draw()
    this.agents.shown('side')
  }
  /** Back from a page that fills the window to files and panels. */
  private toMain() { this.welcome = false; this.endPair(); if (this.pages.on?.full) this.pages.hide() }

  private makeCommands(): Command[] {
    const names: Record<AgentCommand, [string, string]> = { newSession: ['새 에이전트 세션', 'Ctrl+N'], agents: ['에이전트 세션 나눠 보기', ''], sendFile: ['지금 파일을 세션에 보내기', ''], workflow: ['워크플로 시작', ''], flows: ['진행 중인 흐름', ''], chat: ['대화방', ''], accounts: ['계정과 사용량', ''], notes: ['노트', ''], agentPrefs: ['에이전트 설정', ''] }
    const inJava = () => this.isJava() && !this.pages.on && !isVirtual(this.shown!.path) && this.java.can(this.shown!.path), file = () => !!this.tabs.active, root = () => !!this.root, writes = () => !!this.shown && !this.pages.on && !this.shown.info.readOnly
    return [
      { id: 'save', name: '저장', keys: 'Ctrl+S', when: () => this.agents.editingNote || file(), run: () => this.agents.saveHere() || this.save([this.tabs.active!]) },
      { id: 'saveAll', name: '모두 저장', keys: 'Ctrl+Shift+S', when: file, run: () => this.save(this.tabs.unsaved) },
      { id: 'close', name: '탭 닫기', keys: 'Ctrl+W', when: () => file() || !!this.pages.on, run: () => this.pages.on ? this.pages.on.full ? this.pages.hide() : this.pages.close(this.pages.on) : this.tabs.close([this.tabs.active!]) },
      { id: 'closeAll', name: '모든 탭 닫기', keys: 'Ctrl+Shift+W', when: file, run: () => this.tabs.close([...this.tabs.docs]) },
      { id: 'next', name: '다음 탭', keys: 'Ctrl+Tab', when: file, repeat: true, run: () => { this.tabs.step(1); this.editor?.focus() } },
      { id: 'previous', name: '이전 탭', keys: 'Ctrl+Shift+Tab', when: file, repeat: true, run: () => { this.tabs.step(-1); this.editor?.focus() } },
      { id: 'everywhere', name: '통합 검색', keys: 'Shift Shift', run: () => this.search.open() },
      { id: 'find', name: '전체 내용 검색', keys: 'Ctrl+H', when: root, run: () => this.finder.open(this.chosen()) },
      { id: 'palette', name: '명령 실행', keys: 'Ctrl+3', run: () => this.search.open('commands') },
      { id: 'openResource', name: '파일 이름으로 열기', keys: 'Ctrl+Shift+R', when: root, run: () => this.search.open('files') },
      { id: 'openFile', name: '파일 열기', keys: '', run: async () => { const path = await this.host.pickFile('파일 열기', '*'); if (path) await this.go({ path, line: 0, col: 0 }) } },
      { id: 'exit', name: 'Lane 끝내기', keys: '', run: () => this.host.window.close() },
      { id: 'undo', name: '되돌리기', keys: '', when: writes, run: () => this.editor!.act('undo') },
      { id: 'redo', name: '다시 하기', keys: '', when: writes, run: () => this.editor!.act('redo') },
      { id: 'assist', name: '자동완성', keys: '', shown: 'Ctrl+Space', when: writes, run: () => this.editor!.act('assist') },
      { id: 'comment', name: '주석 넣기/빼기', keys: 'Ctrl+/', when: writes, run: () => this.editor!.act('comment') },
      { id: 'pickRun', name: '실행할 것 고르기', keys: '', when: root, run: () => this.pickRun() },
      { id: 'runPicked', name: '고른 것 실행', keys: '', when: root, run: () => this.runPicked(false) },
      { id: 'debugPicked', name: '고른 것 디버그', keys: '', when: root, run: () => this.runPicked(true) },
      { id: 'stopPicked', name: '실행 끝내기', keys: '', when: () => this.runs.running.length > 0, run: () => this.stopPicked() },
      { id: 'light', name: '밝은 화면', keys: '', on: () => this.store.now.theme === 'light', run: () => this.recolour('light') },
      { id: 'dark', name: '어두운 화면', keys: '', on: () => this.store.now.theme === 'dark', run: () => this.recolour('dark') },
      { id: 'findHere', name: '이 파일에서 찾기·바꾸기', keys: 'Ctrl+F', when: file, run: () => this.editor?.find() },
      { id: 'line', name: '줄 번호로 이동', keys: 'Ctrl+L', when: file, run: () => this.editor?.line() },
      { id: 'chain', name: '컨트롤러·매퍼·JSP 함께 열기', keys: 'Ctrl+Alt+M', when: () => file() && root(), run: () => this.openChain() },
      { id: 'back', name: '이전 위치로', keys: 'Ctrl+Alt+Left', when: () => this.history.canGo(-1), run: () => this.travel(-1) },
      { id: 'forward', name: '다음 위치로', keys: 'Ctrl+Alt+Right', when: () => this.history.canGo(1), run: () => this.travel(1) },
      { id: 'reveal', name: '열린 파일을 트리에서 보기', keys: 'Alt+F1', when: () => file() && root(), run: () => this.reveal() },
      { id: 'refresh', name: '프로젝트 트리 새로 고침', keys: '', when: root, run: () => this.tree!.refresh() },
      { id: 'all', name: '숨긴 폴더 보이기/숨기기 (.git, target 등)', keys: '', when: root, run: () => { this.store.set({ all: !this.store.now.all }); this.draw(); return this.tree!.setAll(this.store.now.all) } },
      { id: 'panel', name: '프로젝트 패널 보이기/숨기기', keys: 'Alt+1', run: () => this.view('project') },
      { id: 'requests', name: 'URL 목록 (HTTP 화면)', keys: 'Alt+2', when: root, run: () => { this.http(); this.requests.focus() } },
      { id: 'commit', name: '커밋', keys: 'Ctrl+#', when: root, run: () => this.vcs.commit() }, { id: 'switchBranch', name: '브랜치 전환', keys: '', when: root, run: () => this.vcs.switchBranch() },
      { id: 'mavenUpdate', name: 'Maven 프로젝트 업데이트', keys: 'Alt+F5', when: () => root() && this.store.now.settings.java, run: () => this.mavenUpdate() },
      { id: 'blockSelection', name: '블록 선택', keys: 'Alt+Shift+A', when: writes, on: () => this.blockOn, run: () => { this.blockOn = this.editor!.toggleBlock(); tell(this.blockOn ? '블록 선택을 켰습니다. 끌면 여러 줄의 같은 칸을 고릅니다.' : '블록 선택을 껐습니다.') } },
      { id: 'keymap', name: '키 배열 바꾸기', keys: '', run: () => this.pickKeymap() },
      { id: 'changes', name: '변경과 커밋', keys: 'Alt+3', run: () => this.vcs.commands.changes() }, { id: 'fileHistory', name: '이 파일의 형상관리 이력', keys: '', when: () => !!this.shown && !isVirtual(this.shown.path) && !!this.owner(this.shown.path), run: () => this.vcs.history(this.owner(this.shown!.path), this.shown!.path) }, { id: 'share', name: '형상관리에 연결…', keys: '', run: () => this.vcs.commands.share() },
      { id: 'run', name: 'Debug 화면 보이기/숨기기', keys: 'Alt+9', run: () => { this.view('run'); return this.loadRequests() } },
      { id: 'runAgain', name: '마지막에 실행한 것 다시 실행', keys: 'Ctrl+F11', when: () => !!this.runs.all.length, run: () => this.runs.all.at(-1)!.again() },
      { id: 'debugFile', name: '이 파일의 main 디버그', keys: 'F11', when: () => !!this.mainHere(), run: () => this.runs.main(this.mainHere()!, true) },
      { id: 'break', name: '중단점 넣기/빼기', keys: 'Ctrl+Shift+B', when: () => this.isJava() && !isVirtual(this.shown!.path), run: () => { const p = this.ed!.placeOf(this.shown!), line = this.ed!.breakLine(this.shown!.state, p.line); if (line) this.toggleBreak(p.path, line); else tell('이 아래에는 실행할 코드가 없어 중단점을 놓을 수 없습니다.') } },
      { id: 'resume', name: '계속 실행 (디버그)', keys: 'F8', when: () => !!this.runs.debug?.stopped, run: () => this.runs.debug!.go() },
      { id: 'over', name: '한 줄 실행 (디버그)', keys: 'F6', when: () => !!this.runs.debug?.stopped, repeat: true, run: () => this.runs.debug!.next() },
      { id: 'into', name: '메서드 안으로 (디버그)', keys: 'F5', when: () => !!this.runs.debug?.stopped, run: () => this.runs.debug!.into() },
      { id: 'out', name: '메서드 밖으로 (디버그)', keys: 'F7', when: () => !!this.runs.debug?.stopped, run: () => this.runs.debug!.out() },
      { id: 'left', name: '왼쪽 패널 보이기/숨기기', keys: '', run: () => { this.store.set({ leftShown: !this.store.now.leftShown }); this.draw(); return this.loadRequests() } },
      { id: 'definition', name: '정의로 이동 (Ctrl+클릭)', keys: 'F3 / F12', when: () => this.knows() && !document.querySelector('.cm-search'), run: () => this.definition() },
      { id: 'implementation', name: '구현으로 이동', keys: 'Ctrl+F3', when: () => this.knows(), run: () => this.definition(this.shown!, undefined, 'implementation') },
      { id: 'uses', name: '사용한 곳 찾기', keys: 'Ctrl+Shift+G', when: () => this.knows(), run: () => this.findUses() },
      { id: 'rename', name: '이름 바꾸기 (쓰는 곳 모두)', keys: 'Alt+Shift+R', when: () => this.knows(), run: () => this.renameSymbol() },
      { id: 'fix', name: '빠른 수정', keys: 'Ctrl+1', when: () => this.knows(), run: () => this.quickFix() },
      { id: 'imports', name: 'import 정리', keys: 'Ctrl+Shift+O', when: () => this.knows(), run: () => this.organize() },
      { id: 'format', name: '코드 정렬', keys: 'Ctrl+Shift+F', when: () => this.knows(), run: () => this.format() },
      { id: 'accessors', name: 'getter와 setter 만들기', keys: '', when: inJava, run: () => this.makeAccessors() },
      { id: 'extract', name: '고른 코드를 메서드로 빼기', keys: 'Alt+Shift+M', when: inJava, run: () => this.extractMethod() },
      { id: 'move', name: '다른 패키지로 옮기기', keys: 'Alt+Shift+V', when: inJava, run: () => this.moveType() },
      { id: 'openType', name: '클래스 이름으로 열기', keys: 'Ctrl+Shift+T', when: () => root() && this.store.now.settings.java, run: () => this.search.open('classes') },
      { id: 'clean', name: '프로젝트를 모두 다시 컴파일', keys: '', when: () => root() && this.store.now.settings.java, run: () => this.clean() },
      { id: 'autoBuild', name: '저장할 때 자동으로 컴파일', keys: '', on: () => this.store.now.settings.auto, run: () => { const settings = this.store.now.settings; this.store.set({ settings: { ...settings, auto: !settings.auto } }); this.java.configure(); tell(settings.auto ? '자동 컴파일을 껐습니다. 실행할 때는 컴파일합니다.' : '저장할 때 자동으로 컴파일합니다.') } },
      { id: 'properties', name: '프로젝트 속성', keys: '', when: root, run: () => this.properties() },
      { id: 'about', name: 'Lane 정보', keys: '', run: () => info('Lane', [['버전', version], ['화면', navigator.userAgent.match(/Edg\/[\d.]+/)?.[0].replace('Edg/', 'WebView2 ') ?? '브라우저'], ['Java 분석', 'Eclipse JDT Language Server 1.64.0'], ['라이선스', '설치 폴더의 runtime\\LICENSES.txt']]) },
      { id: 'outline', name: '이 파일의 메서드와 필드', keys: 'Ctrl+F12', when: () => this.knows(), run: () => this.outline() },
      { id: 'problems', name: '문제 목록', keys: 'Alt+6', when: root, run: () => { this.showProblems() } },
      { id: 'javaRestart', name: 'Java 분석 다시 시작', keys: '', when: root, run: async () => { this.java.stop(); await this.java.start() } },
      { id: 'terminal', name: '새 터미널', keys: 'Ctrl+`', run: () => this.terminal(this.root) },
      { id: 'bottom', name: '아래 패널 보이기/숨기기', keys: 'Alt+0', when: root, run: () => { if (this.bottom.visible) { this.bottom.hide(); this.editor?.focus() } else this.bottom.show() } },
      { id: 'right', name: 'Outline 보이기/숨기기', keys: '', run: () => { this.store.set({ rightShown: !this.store.now.rightShown }); this.draw() } },
      { id: 'tasks', name: 'Task List 보기', keys: '', when: root, run: () => { this.store.set({ rightShown: true }); this.draw(); this.outlineView.show('tasks') } },
      { id: 'newFile', name: '새 파일', keys: 'Ctrl+Alt+N', when: root, run: () => this.newFile(this.here(), false) },
      { id: 'newFolder', name: '새 폴더', keys: '', when: root, run: () => this.newFile(this.here(), true) },
      { id: 'links', name: '화면과 SQL 이름 검사 (JSP와 매퍼)', keys: 'Ctrl+Alt+L', when: () => file() && root() && !this.pages.on, run: () => this.checkLinks(this.ed!.placeOf(this.shown!)) },
      { id: 'crud', name: '테이블로 코드 만들기', keys: 'Ctrl+Alt+G', when: root, run: () => this.crudFromFiles() },
      { id: 'http', name: 'HTTP 요청 보내기', keys: 'Alt+5', run: () => this.http().focus() },
      { id: 'db', name: 'DB 열기', keys: 'Alt+4', run: () => this.db().focus() },
      { id: 'theme', name: '화면 색을 시스템 설정에 맞추기', keys: '', on: () => this.store.now.theme === 'system', run: () => this.recolour('system') },
      ...(Object.keys(names) as AgentCommand[]).map((id): Command => ({ id, name: names[id][0], keys: names[id][1], run: () => this.agents.commands[id]() })),
    ]
  }
  /** Runs a command; whatever goes wrong inside is shown. */
  private run(c: Command) {
    if (c.when && !c.when()) { const why = this.setup.offReason(c.id); if (why) tell(why); return }
    this.store.set({ used: [c.id, ...this.store.now.used.filter(x => x !== c.id)].slice(0, 20) })
    void (async () => { try { await c.run() } catch (e) { tell(errorText(e)) } })()
  }

  private get showsLeft() { return this.store.now.leftShown }
  /** The debug screen: its own three columns and lower tabs. */
  private get debugs() { return !!this.root && !this.welcome && !this.pages.on && !this.pair && this.store.now.view === 'run' && this.showsLeft }
  /** Shows a view of the left panel; asked for again, the panel goes away. */
  private view(view: View) {
    const same = this.showsLeft && this.store.now.view === view && !this.pair && !this.welcome && !this.pages.on?.full && !this.beside
    this.toMain()
    if (view === 'project') this.beside = false
    this.store.set({ view, leftShown: !same })
    this.draw()
    if (same) this.editor?.focus()
  }
  /** Brings the view on the left up to date. */
  private async loadRequests() {
    void this.vcs.refresh().catch(e => console.warn('vcs', e))
    if (!this.root) return
    if (this.outlineView.tasksShown) this.outlineView.later()
    if (this.pages.on?.id === 'http') await this.requests.load()
    if (!this.showsLeft || this.pages.on?.full) return
    if (this.store.now.view === 'run') await this.runs.load()
  }
  async begin() {
    this.build()
    this.theme()
    this.draw()
    this.listen()
    const start = await this.host.startFolder().catch(() => '')
    if (start) await this.openFolder(start)
    await this.setup.start(start)
    // Bring the editor in while nothing else happens, so that the first file opens at once.
    setTimeout(() => void this.loadEditor().catch(() => undefined), 400)
  }
  private build() {
    this.problemTab.el = this.problems.el
    this.drawLink()
    const tool = (id: string, name: Parameters<typeof icon>[0]) => { const c = this.commands.find(c => c.id === id)!; return h('button', { class: 'tool small', id: 'tool-' + id, title: c.name, 'aria-label': c.name, onclick: () => this.run(c) }, icon(name, 14)) }
    const everywhere = h('button', { class: 'everywhere', onclick: () => this.search.open() }, icon('search'), h('span', null, '통합 검색'), h('kbd', null, 'Shift Shift'))
    this.projectBox.append(h('div', { class: 'phead' }, h('div', { class: 'vtabs', role: 'tablist', 'aria-label': '왼쪽 패널' }, ...this.leftTabs), h('span', { class: 'gap' }), tool('all', 'filter'), this.linkButton, dots('Project Explorer 메뉴', () => [...['newFile', 'newFolder', 'refresh'].map((id, i) => { const c = this.commands.find(c => c.id === id)!; return { text: c.name, side: c.keys, cut: i === 2, off: !!c.when && !c.when(), value: () => this.run(c) } }), { text: '모두 접기', off: !this.tree, value: () => this.tree?.closeAll() }])), this.treeView.host, this.testBox)
    this.emptyBox.append(h('div', { class: 'nothing' }, h('p', null, '폴더를 열면 여기에 파일과 요청 목록이 나옵니다.'), h('button', { class: 'button', onclick: () => this.setup.folder() }, '폴더 열기')))
    this.runBox.append(h('div', { class: 'phead' }, bugIcon(), h('span', { class: 'name' }, 'Debug'), h('span', { class: 'gap' }), dots('Debug 메뉴', () => ['runConfig', 'stopPicked'].flatMap(id => { const c = this.commands.find(c => c.id === id); return c ? [{ text: c.name, side: c.keys, off: !!c.when && !c.when(), value: () => this.run(c) }] : [] }))), this.debugView.left, this.runView.el)
    this.left.append(this.projectBox, this.runBox, this.emptyBox)
    this.work.append(this.tabRow, this.route.host, this.any.bar, this.banner, this.editRow, this.any.view, this.pageBox)
    this.rightBox.append(this.outlineView.el, this.agents.panel)
    this.middle.append(h('section', { class: 'panel center-panel', 'aria-label': '편집' }, this.startBox, this.blankBox, this.work), this.bottom.grip, this.bottom.host, this.linkBox.el)
    const drag = { 'data-drag': true }, home = h('button', { class: 'home', title: '시작 화면', 'aria-label': '시작 화면', onclick: () => this.run(this.commands.find(c => c.id === 'welcome')!) }, logo(26))
    const pick = h('button', { class: 'tool text pickrun', 'aria-label': '실행 구성 고르기', title: '실행 구성 고르기', onclick: () => this.run(this.commands.find(c => c.id === 'pickRun')!) }, icon('server'), this.runName, icon('down', 12))
    const top = h('header', { class: 'top', ...drag }, home, this.menus.el, h('div', { class: 'tools' }, this.bar.create, this.bar.save, this.bar.test, pick, this.bar.runPicked, this.bar.debugPicked, this.bar.stopPicked), everywhere, this.agents.button)
    this.page.before(windowBar(this.host.window, top))
    this.page.append(top,
      h('main', null, h('nav', { class: 'rail', 'aria-label': '화면' }, this.rail.project, this.rail.run, this.rail.changes, this.rail.db, h('span', { class: 'railline' }), this.rail.agents, this.rail.workflow, this.rail.chat, this.rail.notes, h('span', { class: 'gap' }), this.bar.plugins, this.bar.settings), this.left, this.split, this.middle, this.rightBox, this.debugView.right, this.fullBox), this.status)
    this.resizer()
  }
  private resizer() {
    const side = () => this.debugs ? 'debugLeft' as const : 'left' as const
    const set = (w: number) => { this.store.now[side()] = Math.round(Math.max(160, Math.min(w, Math.max(160, Math.min(900, this.page.clientWidth - 420))))); this.left.style.width = this.store.now[side()] + 'px' }
    this.split.addEventListener('pointerdown', e => {
      if (e.button !== 0) return
      e.preventDefault()
      const from = e.clientX - this.left.offsetWidth
      const move = (m: PointerEvent) => set(m.clientX - from)
      const end = () => { this.split.removeEventListener('pointermove', move); this.split.classList.remove('on'); this.store.set({}) }
      this.split.setPointerCapture(e.pointerId)
      this.split.classList.add('on')
      this.split.addEventListener('pointermove', move)
      this.split.addEventListener('lostpointercapture', end, { once: true })
    })
    this.split.addEventListener('dblclick', () => { set(this.debugs ? 366 : 300); this.store.set({}) })
    this.split.addEventListener('keydown', e => { const by = e.key === 'ArrowLeft' ? -16 : e.key === 'ArrowRight' ? 16 : 0; if (by) { e.preventDefault(); set(this.store.now[side()] + by); this.store.set({}) } })
    this.left.style.width = this.store.now.left + 'px'
  }
  // ---- Project Explorer and JUnit share the left panel
  private leftTabs = (['Project Explorer', 'JUnit'] as const).map((name, i) => h('button', { class: i ? 'vtab' : 'vtab on', role: 'tab', 'aria-selected': String(!i), onclick: () => { this.testsOpen = false; this.leftTab(i === 1); this.draw() } }, i ? testIcon(15) : icon('folder', 15), name))
  /** Folders that are no project: there is no build file, no web folder and no sources. */
  private loose = new Set<string>()
  private async lookLoose() { const got = await this.host.setup.look([...this.projects]).catch(() => []); this.loose = new Set(got.filter(f => !f.problem && !f.project).map(f => key(f.path))); this.treeView.update() }
  private testBox = h('div', { class: 'tests', hidden: true })
  /** What the tab says before there is any result. */
  private testStub = h('div', { class: 'nothing' }, h('p', null, '최근 테스트 결과를 여기에서 봅니다.'), h('button', { class: 'button', onclick: () => this.showTests() }, '테스트 화면 열기'))
  private testsOpen = false
  private showTests() { this.testsOpen = true; this.toMain(); this.store.set({ view: 'project', leftShown: true }); this.leftTab(true); this.draw() }
  /** The folders with the settings of the servers, among the projects. */
  private async treeServers() {
    const some = this.servers.folders(), at = some.map(f => f.name + f.path).join('|')
    if (!this.tree || at === this.serversSeen) return
    this.serversSeen = at
    const was = this.tree.picked, node = this.tree.root(SERVERS)
    if (!some.length) { this.tree.drop(SERVERS); return }
    if (!node) this.tree.place({ name: 'Servers', path: SERVERS, dir: true }); else await this.tree.refresh()
    if (was) this.tree.pick(was)
  }
  private serversSeen = ''
  private dataTab = { id: 'data', title: 'Data Source Explorer', el: h('div', { class: 'view dsview' }), shown: () => this.drawData() }
  private drawData() {
    const all = this.store.now.dbs, open = (d: typeof all[number]) => { this.db().open(d) }
    this.dataTab.el.replaceChildren(...all.length ? all.map(d => h('button', { class: 'xrow', title: d.url, onclick: () => open(d) }, icon('database', 14), h('span', { class: 'name' }, d.name || d.url), h('span', { class: 'side' }, d.user))) : [h('p', { class: 'xnote' }, '등록한 DB 연결이 없습니다.'), h('button', { class: 'button', onclick: () => void this.db() }, '연결 추가')])
  }
  private get testing() { return this.testsOpen && !this.testBox.hidden && this.store.now.view === 'project' }
  private leftTab(tests: boolean) {
    this.leftTabs.forEach((t, i) => { const on = (i === 1) === tests; t.classList.toggle('on', on); t.setAttribute('aria-selected', String(on)) })
    this.testBox.hidden = !tests; this.treeView.host.hidden = tests
    this.testStub.hidden = this.testsOpen; this.servers.junit.el.hidden = !this.testsOpen
    if (!tests) this.treeView.update()
    this.left.style.width = this.leftWidth + 'px'
  }
  private get leftWidth() { const s = this.store.now; const own = s.left !== 300; return this.debugs ? s.debugLeft : this.testing ? Math.max(336, s.left) : own ? s.left : this.mode === 'plain' ? 310 : this.mode === 'beside' ? 264 : s.left }
  // ---- shared settings

  // ---- tools that read the whole project
  private async checkLinks(p: Place) {
    if (this.tabs.unsaved.length) tell('저장한 내용으로 검사합니다. 고치던 내용은 저장해야 반영됩니다.')
    const r = await this.tools.ask<LinkReport>('check', { root: this.root, file: p.path, line: p.line })
    this.pages.open({ id: 'links', title: '이름 검사', icon: () => icon('flow'), el: linkPage(r, s => void this.go(s), () => void this.checkLinks(p).catch(e => tell(errorText(e)))) })
  }
  private async crudFromFiles() {
    const all = await this.tools.ask<{ name: string; note: string; origin: string }[]>('crudTables', { root: this.root })
    if (!all.length) { tell('프로젝트의 SQL 파일에서 CREATE TABLE을 찾지 못했습니다. DB 메뉴에서 연결한 뒤 테이블 옆의 + 를 누르세요.'); return }
    const t = await popup('어느 테이블로 만들까요?', all.map(value => ({ text: value.name, side: `${value.note ? value.note + '  ' : ''}${base(value.origin)}`, value })), { x: innerWidth / 2 - 220, y: 120 })
    if (t) this.crud({ name: t.name, schema: '', origin: t.origin }, this.tools.ask)
  }
  private crud(table: { name: string; schema: string; origin: string }, ask: Ask, tables?: CrudTable[]) {
    const old = this.pages.all.find(p => p.id === 'crud')
    if (old) this.pages.close(old)
    const p = new CrudPage({ ask, root: () => this.root, show: async (el, n, t) => (await this.loadEditor()).readView(el, n, t), tell, write: (f, e) => this.writeMade(f, e), tables, close: () => { const q = this.pages.all.find(p => p.id === 'crud'); if (q) this.pages.close(q); this.toMain() }, read: async p => (await this.host.read(p)).text, compare: async (el, p, a, b) => (await this.loadEditor()).compare(el, p, a, b),
      replace: async files => { let n = 0; try { for (const f of files) { const old = await this.host.read(f.path); await this.host.save({ ...old, text: f.text }); n++ } } finally { await this.tabs.checkAll(); await this.loadRequests() } return n } }, table)
    this.pages.open({ id: 'crud', title: '코드 만들기', icon: () => icon('plus'), full: true, el: p.el, closed: () => p.dispose() })
  }
  private async writeMade(files: Made[], encoding: string) {
    const made: string[] = []
    try {
      for (const f of files) {
        const other = encoding !== 'UTF-8' && isJava(f.path), path = await this.host.create(this.root, f.path, false, other ? '' : f.text)
        made.push(path)
        if (other) { const file = await this.host.read(path); await this.host.save({ ...file, text: f.text, encoding, bom: false, eol: '\r\n' }) }
      }
    } finally { this.java.disk(made, 1); await this.tree?.refresh(); await this.loadRequests() }
    return made.length
  }

  // ---- breakpoints
  private stood = ''
  private standTurn = 0
  /** The project a file belongs to: the innermost one, or "". */
  private owner(path: string) { return this.projects.filter(p => inside(p, path)).sort((a, b) => b.length - a.length)[0] ?? '' }
  private get breaks() { return this.projects.flatMap(p => this.store.now.breaks[key(p)] ?? []) }
  private setBreaks(all: Break[]) { this.store.set({ breaks: { ...this.store.now.breaks, ...Object.fromEntries(this.projects.map(p => [key(p), all.filter(b => same(this.owner(b.path) || this.root, p)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : a.line - b.line)])) } }); this.runView.draw(); this.debugView.draw() }
  private drawBreaks(path: string) { const d = this.tabs.find(path); if (d && this.ed) this.editor?.apply(d, this.ed.breakSpec(this.breaks.filter(b => same(b.path, path)))); void this.runs.sync(path) }
  private toggleBreak(path: string, line: number) {
    const all = this.breaks.filter(b => !(same(b.path, path) && b.line === line))
    if (all.length === this.breaks.length) all.push({ path, line, condition: '' })
    this.setBreaks(all); this.drawBreaks(path)
  }
  private async breakMenu(path: string, line: number, at: { x: number; y: number }) {
    const has = this.breaks.find(b => same(b.path, path) && b.line === line)
    const what = await popup('중단점', [{ text: has ? '중단점 빼기' : '중단점 넣기', value: 'toggle' }, { text: has?.condition ? '조건 고치기' : '조건을 정해 멈추기', value: 'when' }], at)
    if (what === 'toggle') this.toggleBreak(path, line)
    if (what !== 'when') return
    const condition = await askText('이 식이 참일 때만 멈추기', has?.condition ?? '', '확인')
    if (!condition) return
    this.setBreaks([...this.breaks.filter(b => b !== has), { path, line, condition }]); this.drawBreaks(path)
  }
  /** Breakpoints move with the text. */
  private followBreaks(d: Doc) {
    const mine = this.breaks.filter(b => same(b.path, d.path))
    if (!mine.length) return
    const now = this.ed!.breaksOf(d.state)
    if (now.length === mine.length && now.every((b, i) => b.line === mine[i]!.line)) return
    this.setBreaks([...this.breaks.filter(b => !same(b.path, d.path)), ...now.map(b => ({ path: d.path, ...b }))])
  }
  private mainHere() { const p = this.shown?.path; return p && !this.pages.on ? this.runs.mains.find(m => same(m.path, p)) : undefined }

  private httpPage: HttpPage | null = null
  private http() {
    const p = this.httpPage ??= new HttpPage({ served: p => this.servers.urlOf(p), host: this.host, show: async (el, n, t) => (await this.loadEditor()).readView(el, n, t), root: () => this.root, saved: () => this.store.now.http, keep: http => this.store.set({ http }), list: this.requests.parts, listMenu: () => [{ text: '다시 읽기', value: () => this.requests.load() }, { text: '모두 펼치기', value: () => this.requests.fold(false), cut: true }, { text: '모두 접기', value: () => this.requests.fold(true) }] })
    this.pages.open(this.pages.all.find(q => q.id === 'http') ?? { id: 'http', title: 'HTTP 요청', icon: httpIcon, full: true, el: p.el, closed: () => { p.dispose(); this.httpPage = null } })
    void this.requests.load()
    return p
  }
  private dbPage: DbPage | null = null
  private db() {
    const p = this.dbPage ??= new DbPage({
      host: this.host, root: () => this.root, maven: () => this.store.now.settings.maven, saved: () => this.store.now.dbs, keep: dbs => this.store.set({ dbs }), tell,
      sql: async (el, t, names, run) => (await this.loadEditor()).sqlView(el, t, names, run), pickFile: (t, e) => this.host.pickFile(t, e), ask: (title, text, yes) => ask(title, text, [{ text: yes, value: true }, { text: '취소', value: false, main: true }], false),
      crud: (t, ask, all) => this.crud({ name: t.name, schema: t.schema, origin: '' }, ask, all.map(x => ({ name: x.name, schema: x.schema, origin: '' }))), show: async (el, n, t) => (await this.loadEditor()).readView(el, n, t),
      mapper: { files: async () => [...new Set((await this.host.findText(this.root, { text: '</(mapper|sqlMap)\\s*>', case: true, word: false, regex: true, files: '*.xml' }, 2000)).hits.map(x => x.path))], read: async p => this.tabs.find(p)?.state.doc.toString() ?? (await this.host.read(p)).text,
        insert: async (p, at, insert, line) => { if (!await this.go({ path: p, line: 0, col: 0 })) return; this.editor!.apply(this.tabs.find(p)!, { changes: { from: at, insert }, userEvent: 'input' }); await this.go({ path: p, line, col: 0 }) } },
      hints: async () => !this.root ? [] : [...new Set((await this.host.findText(this.root, { text: 'jdbc:[a-z0-9]+:[^\\s"\'<>]+', case: false, word: false, regex: true, files: '*.properties,*.yml,*.yaml,*.xml' }, 60)).hits.filter(x => !/^\s*(#|<!--)/.test(x.text)).map(x => x.text.slice(x.from, x.to).replace(/&amp;/g, '&').replace(/^jdbc:log4jdbc:/, 'jdbc:')).filter(u => !u.includes('${')))],
    })
    this.pages.open(this.pages.all.find(q => q.id === 'db') ?? { id: 'db', title: 'DB', icon: () => icon('database'), full: true, el: p.el, closed: () => { p.dispose(); this.dbPage = null } })
    return p
  }
  private theme() {
    const t = this.store.now.theme
    document.documentElement.dataset.theme = t
  }

  private recolour(theme: Theme) { this.store.set({ theme }); this.theme(); for (const c of this.consoles) c.recolour(); tell(`화면 색: ${themeNames[theme]}`) }

  // ---- what the buttons of the top line start
  private get choice() { return this.runs.choices().find(c => c.id === this.runs.picked) }
  private async pickRun() {
    if (!this.runs.info) await this.runs.load()
    const all = this.runs.choices(), box = this.page.querySelector('.pickrun')!.getBoundingClientRect()
    const sign = (c: { id: string; side: string }) => /Tomcat/i.test(c.id + c.side) ? icon('server') : c.side === 'JUnit' ? testIcon() : c.side.startsWith('Java') ? fileIcon('a.java') : icon(/^npm/.test(c.side) ? 'terminal' : 'cube')
    const id = await popup('실행할 것', [...all.map(c => ({ text: c.title, side: c.side, value: c.id, icon: sign(c) })), { text: 'Run Configurations…', value: 'lane:configs', cut: all.length > 0 }], { x: box.left, y: box.bottom + 4 })
    if (id === 'lane:configs') { this.run(this.commands.find(c => c.id === 'runConfig')!); return null }
    if (!id) return null
    this.runs.pick(id)
    this.drawBar()
    return this.choice ?? null
  }
  private async runPicked(debug: boolean) {
    if (!this.runs.info) await this.runs.load()
    // Without a choice a web project asks for its server; anything else asks what.
    if (!this.choice && this.runs.choices().some(c => c.id === 'tomcat')) { await this.servers.runOnServer(debug); return }
    const c = this.choice ?? await this.pickRun()
    if (!c) return
    if (c.id === 'tomcat') { await this.servers.runOnServer(debug); return }
    if (debug && !c.debugs) { tell(`${josa(c.title, '은')} 디버그할 수 없습니다. 실행만 됩니다.`); return }
    await c.run(debug)
  }
  private async stopPicked() {
    const all = this.runs.running
    if (!all.length) return
    const box = this.bar.stopPicked.getBoundingClientRect(), r = all.length === 1 ? all[0]! : all.find(r => r.id === this.runs.picked) ?? await popup('끝낼 것', all.map(value => ({ text: value.title, value })), { x: box.left, y: box.bottom + 4 })
    if (r) await this.runs.stop(r)
  }

  private half: { keys: string; until: number } | null = null
  private listen() {
    window.addEventListener('keydown', e => {
      const fire = this.shift.feed(e)
      if (!fire && e.code.startsWith('Shift')) return
      // The second key of two, soon after the first.
      if (this.half && !heldKey(e)) {
        const first = this.half, c = performance.now() < first.until && !layerOpen() ? this.commands.find(c => c.keys && c.keys.split(', ')[0] === first.keys && chord(c.keys, e, true)) : undefined
        this.half = null
        if (c || e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); if (c) this.run(c); return }
      }
      const pre = this.commands.find(c => c.keys && chord(c.keys, e, false))
      if (pre && !layerOpen()) { e.preventDefault(); e.stopPropagation(); this.half = { keys: pre.keys!.split(', ')[0]!, until: performance.now() + 3000 }; return }
      const hit = this.commands.filter(c => c.keys && matches(c.keys, e)), c = hit.find(c => !c.when || c.when()) ?? (hit[0]?.id === 'definition' ? undefined : hit[0])
      // A terminal needs Ctrl with a letter for itself.
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code.startsWith('Key') && e.target instanceof Element && e.target.closest('.console')) { if (browserKey(e)) e.preventDefault(); return }
      // A question or a search is open: its own keys only, but still no reloading of the page.
      if (c || browserKey(e)) e.preventDefault()
      if (!c || layerOpen()) return
      e.stopPropagation()
      if (!e.repeat || c.repeat) this.run(c)
    }, true)
    window.addEventListener('keyup', e => { if (this.shift.feed(e) && this.setup.saved.doubleShift && !layerOpen()) this.search.open() }, true)
    for (const t of ['mousedown', 'wheel', 'blur'] as const) window.addEventListener(t, () => this.shift.reset(), { capture: true, passive: true })
    // The browser's own menu offers "reload", which would lose unsaved text. Text fields keep theirs.
    window.addEventListener('contextmenu', e => { if (!(e.target instanceof Element && e.target.closest('input, .cm-content'))) e.preventDefault() })
    for (const t of ['dragover', 'drop'] as const) window.addEventListener(t, e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() })
    const focus = () => this.focusCalm.poke()
    window.addEventListener('focus', focus)
    this.host.onFocus(focus).catch(e => console.warn(e))
    this.host.onClose(async () => { if (!await this.tabs.mayEnd() || !await this.vcs.mayEnd() || !await this.agents.mayClose()) return false; this.vcs.dispose(); await this.agents.dispose(); return true }).catch(e => tell(errorText(e)))
  }

  private async loadEditor() {
    this.ed ??= await import('./editor')
    this.editor ??= this.first = this.makeEditor(this.paper)
    return this.ed
  }
  private first: Editor | undefined
  private makeEditor(at: HTMLElement) { return new this.ed!.Editor(at, e => tell(`글자 색을 준비하지 못했습니다: ${errorText(e)}`)) }

  // ---- a page and its mapper side by side
  /** `left` the page, `right` what the other side can show, `on` what it shows; `from` where the request begins. */
  private pair: { left: string; right: string[]; on: string; from: Step; busy: number } | null = null
  /** The editor on the left; only there while two are on screen. */
  private second: Editor | null = null
  private leftHead = h('div', { class: 'tabs' })
  private rightHead = h('div', { class: 'tabs', role: 'tablist' })
  private leftPaper = h('div', { class: 'paper', onfocusin: () => { const d = this.pair && this.tabs.find(this.pair.left); if (d && d !== this.tabs.active) this.tabs.show(d) } })
  private leftPane = h('section', { class: 'pane', 'aria-label': 'JSP', hidden: true }, this.leftHead, this.leftPaper)
  private editRow = h('div', { class: 'editrow' }, this.leftPane, h('section', { class: 'pane', 'aria-label': '코드', onfocusin: () => { const d = this.pair && this.tabs.find(this.pair.on); if (d && d !== this.tabs.active) this.tabs.show(d) } }, this.rightHead, this.paper))
  private linkBox = new LinkBox((r, go) => {
    for (const s of [r.jsp, r.mapper]) { const d = s && this.tabs.find(s.path); if (d) this.editor!.apply(d, this.ed!.mateSpec(s.line)) }
    if (go) for (const s of [r.mapper, r.jsp]) if (s && this.pair) void this.go({ path: s.path, line: s.line, col: s.col })
  })
  private async openPair(steps: Step[], want: 'view' | 'mapper' = 'mapper') {
    const view = steps.find(s => s.kind === 'view' && s.path), sql = steps.find(s => s.kind === 'sql' && s.path) ?? steps.find(s => s.kind === 'mapper' && s.path), top = steps.find(s => s.kind === 'controller' && s.path)
    if (!view || !sql || !top) {
      const one = want === 'view' ? view : sql
      if (one) await this.go({ path: one.path, line: one.line, col: 0 }); else tell(view ? '이 요청이 쓰는 매퍼를 찾지 못했습니다.' : '이 요청이 여는 화면을 찾지 못했습니다.')
      return
    }
    this.toMain()
    for (const s of [view, sql, top]) if (!await this.tabs.open(s.path, false)) return
    this.route.steps = steps
    this.pair = { left: this.tabs.find(view.path)!.path, right: [this.tabs.find(sql.path)!.path, this.tabs.find(top.path)!.path], on: this.tabs.find(sql.path)!.path, from: top, busy: 0 }
    this.route.hold([view.path, sql.path])
    this.linkBox.wait('이름을 맞춰 보는 중입니다.')
    await this.go({ path: sql.path, line: sql.line, col: 0 })
    if (want === 'view') await this.go({ path: view.path, line: 0, col: 0 })
    await this.checkPair()
  }
  private endPair() {
    if (!this.pair) return
    this.pair = null
    for (const d of this.tabs.docs) this.editor!.apply(d, this.ed!.mateSpec(0))
    const s = this.second; this.second = null; this.editor = this.first
    s?.show(null); s?.dispose()
    this.route.hold(null)
    this.shown = null
  }
  /** Says again which names fit, by what is on the disk. */
  private async checkPair() {
    const p = this.pair
    if (!p) return
    const turn = ++p.busy
    try {
      // The method may have moved since.
      const text = this.tabs.find(p.from.path)?.state.doc, name = p.from.label.split('.').at(-1)!
      if (text) { let best = 0; for (let i = 1; i <= text.lines; i++) if (new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\s*\\(`).test(text.line(i).text) && (!best || Math.abs(i - p.from.line) < Math.abs(best - p.from.line))) best = i; if (best) p.from = { ...p.from, line: best } }
      const r = await this.tools.ask<LinkReport>('check', { root: this.root, file: p.from.path, line: p.from.line })
      if (p === this.pair && turn === p.busy) this.linkBox.set(r)
    } catch (e) { if (p === this.pair && turn === p.busy) this.linkBox.wait(errorText(e)) }
  }
  /** Which editor shows what, when two are on screen. */
  private showPair(doc: Doc) {
    const p = this.pair!, left = this.tabs.find(p.left)!
    if (doc !== left && p.on !== doc.path) { p.on = doc.path; this.route.hold([p.left, p.on]) }
    this.first!.show(this.tabs.find(p.on)!)
    this.second ??= this.makeEditor(this.leftPaper)
    this.second.show(left)
    this.editor = doc === left ? this.second : this.first
  }
  private drawPair(on: boolean) {
    this.leftPane.hidden = this.rightHead.hidden = this.linkBox.el.hidden = !on
    this.middle.classList.toggle('pair', on)
    this.tabRow.hidden = on
    if (!on) return
    const tab = (path: string, now: boolean) => { const d = this.tabs.find(path); return d ? h('div', { class: now ? 'tab on' : 'tab', role: 'tab', 'aria-selected': String(now), title: path, onmousedown: (e: MouseEvent) => { if (e.button !== 0) return; e.preventDefault(); this.tabs.show(d); this.editor!.focus() } }, fileIcon(path), h('span', null, d.name), d.dirty ? h('span', { class: 'dot shown', title: '저장하지 않음' }) : null) : null }
    this.leftHead.replaceChildren(...[tab(this.pair!.left, true)].filter(x => x !== null))
    this.rightHead.replaceChildren(...this.pair!.right.map(p => tab(p, p === this.pair!.on)).filter(x => x !== null))
  }
  private async runStatement(doc: Doc, s: Statement, act: 'run' | 'plan') {
    const got = readStatement(doc.state.doc.toString(), s), key1 = s.name
    let values: Record<string, string> = {}
    if (got.names.length) {
      const all = await askForm(s.id, got.names, this.asked.get(key1) ?? {}, act === 'run' ? 'SQL 실행' : '실행 계획', '비워 두면 NULL입니다. 목록은 쉼표로 나눠 적습니다.')
      if (!all) return
      this.asked.set(key1, values = all)
    }
    await this.db().put(got.sql(values), act)
  }
  private asked = new Map<string, Record<string, string>>()
  /** The words above the statements of a mapper. */
  private mapperLens(doc: Doc) {
    if (!/\.xml$/i.test(doc.path)) return
    const text = doc.state.doc.toString()
    if (!/<(mapper|sqlMap)\b/.test(text)) return
    const now = () => statementsOf(doc.state.doc.toString()), go = (id: string, act: 'run' | 'plan') => { const s = now().find(x => x.id === id); if (s) this.runStatement(doc, s, act).catch(e => tell(errorText(e))) }
    this.editor!.apply(doc, this.ed!.lensSpec(statementsOf(text).map(s => ({ line: s.line, parts: [
      { text: 'SQL 실행', run: () => go(s.id, 'run') }, { text: '실행 계획', run: () => go(s.id, 'plan') },
      { text: s.name.split('.').slice(-2).join('.'), title: `${josa(s.name, '으로')} 가기`, run: () => { const at = now().find(x => x.id === s.id); if (at) void this.toMapper(doc, at.line).catch(e => tell(errorText(e))) } },
    ] }))))
  }
  private async toMapper(doc: Doc, line: number) {
    const m = (await this.host.steps(this.root, doc.path, line)).find(s => s.kind === 'mapper')
    if (m) await this.go({ path: m.path, line: m.line, col: 0 }); else tell('이 SQL을 부르는 Java 메서드를 찾지 못했습니다.')
  }
  private mapperCheck = new MapperCheck({ mappers: r => this.host.mappers(r), read: p => this.host.read(p) }, () => this.projects, p => this.tabs.find(p)?.state.doc.toString() ?? null, () => this.listCalm.poke())
  /** Words above the methods, names before arguments, bars at changed lines. */
  private above = new Above({
    host: { endpoints: r => this.host.endpoints(r), git: { past: p => this.host.git.past(p) } }, java: () => this.java, root: p => this.owner(p), ed: () => this.ed,
    now: () => { const doc = this.shown, v = this.editor?.view; if (!doc || !v || this.pages.on || isVirtual(doc.path) || !this.any.inEditor(doc)) return null; const l = (i: number) => doc.state.doc.lineAt(Math.min(i, doc.state.doc.length)).number; return { doc, from: l(v.viewport.from), to: l(v.viewport.to) } },
    apply: (d, s) => this.editor?.apply(d, s), url: u => { try { this.http().pick(u) } catch (e) { tell(errorText(e)) } }, refs: got => void this.list('사용한 곳', got).catch(e => tell(errorText(e))),
    open: (uri, r) => void this.go({ path: this.java.path(uri), line: r.start.line + 1, col: r.start.character }),
  })
  /** What other programs wrote since the last look: Java and the servers hear of it as if it had been saved here. */
  private lookedAt = Date.now()
  private wrote = new Map<string, number>()
  private async outside() {
    const since = this.lookedAt, now = Date.now(), roots = [...this.projects]
    if (!roots.length) return
    const all = await this.host.setup.changed(roots, since).catch(() => null)
    if (!all) return
    this.lookedAt = now
    const other = all.filter(([p, at]) => at > (this.wrote.get(key(p)) ?? 0)).map(([p]) => p)
    this.wrote.clear()
    if (!other.length) return
    this.java.disk(other)
    for (const p of other) if (!roots.some(r => same(r, p))) this.servers.saved(p)
  }
  private lensCalm = new Calm(600, () => { if (this.shown) this.mapperLens(this.shown) })

  /** The text of a document changed, on screen or not. */
  private edited(doc: Doc) { this.lensCalm.poke(); this.above.look(); this.mapperCheck.edited(this.owner(doc.path), doc.path, () => this.tabs.find(doc.path)?.state.doc.toString() ?? null); this.followBreaks(doc); this.tabs.touched(doc); this.java.touched(doc); this.langs.of(doc.path)?.touched(doc) }
  private heard(u: ViewUpdate) {
    const doc = [this.first, this.second].find(e => e?.view === u.view)?.current
    if (u.viewportChanged) this.above.look()
    if (!doc || (!u.docChanged && !u.selectionSet && !u.transactions.length)) return
    doc.state = u.state
    if (u.docChanged) this.edited(doc)
    if (doc !== this.shown) return
    if (this.pair && u.selectionSet) { const at = u.state.doc.lineAt(u.state.selection.main.head).number; this.linkBox.at(r => [r.jsp, r.mapper].some(s => s && s.line === at && same(s.path, doc.path))) }
    if (u.docChanged || u.selectionSet) {
      const p = this.ed!.placeOf(doc)
      if (!this.jumping) { if (u.transactions.some(t => t.isUserEvent('select.pointer'))) this.history.visit(p); else this.history.follow(p) }
      this.route.at(p)
      this.drawStatus()
      this.drawBar()
      this.agents.look()
    }
  }
  private jumping = false

  // ---- actions
  async pickFolder() { const f = await this.host.pickFolder(); if (f) await this.openFolder(f) }
  /** Opens a project beside those that are open. */
  async openFolder(path: string): Promise<boolean> {
    const known = this.projects.find(p => same(p, path))
    if (known) { this.toMain(); this.use(known); await this.tree?.refresh(); if (await this.tree?.reveal(known)) this.treeView.seen(); this.draw(); return true }
    const turn = ++this.folderTurn
    try { await this.host.list(path, this.store.now.all) } catch (e) {
      if (await ask('폴더를 열지 못했습니다', `${path}\n\n${errorText(e)}`, this.store.now.folders.some(f => same(f, path)) ? [{ text: '그대로 두기', value: false, main: true }, { text: '목록에서 빼기', value: true }] : [{ text: '확인', value: false, main: true }], false)) { this.store.dropFolder(path); this.draw() }
      return false
    }
    if (turn !== this.folderTurn) return false
    const first = !this.projects.length, entry = { name: base(path), path, dir: true }
    this.projects.push(path)
    void this.lookLoose()
    this.toMain()
    // The file on screen says which project is the present one.
    this.use((this.tabs.active && this.owner(this.tabs.active.path)) || path)
    this.store.addFolder(path)
    if (!this.tree) { const read = places((d, a) => this.host.list(d, a)); this.tree = new Tree([], async (d, a) => d === SERVERS ? this.servers.folders().map(f => ({ name: f.name, path: f.path, dir: true })) : read(d, a), () => this.treeView.update(), this.store.now.all); this.treeView.set(this.tree) }
    if (first) {
      this.fillProblems()
      for (const p of [this.problemTab, this.consoleTab, this.servers.servers, this.servers.properties, this.dataTab, this.terminalTab, this.debugView.shell]) this.bottom.add(p)
      if (this.store.now.bottomShown) this.bottom.show()
    }
    this.draw()
    this.outlineView.later(0)
    void this.java.projects().catch(e => console.warn(e))
    await this.tree.add(entry)
    await this.loadRequests()
    // The servers list the web projects of all folders, also of one that did not become the present one.
    if (!same(this.root, path)) void this.servers.load()
    this.setup.opened()
    return true
  }
  /** Makes a project the present one. Files, terminals and running programs stay as they are. */
  private use(root: string) {
    if (same(root, this.root)) return
    this.root = root
    this.runs.info = null; this.runs.mains = []
    this.search.reset()
    this.finder.reset()
    this.requests.reset()
    this.agents.look()
    this.mapperCheck.again()
    // What is picked to run belongs to the project: its name is shown once that is known.
    void this.servers.load().finally(() => { if (this.bar) this.drawBar() })
    if (root) void this.loadRequests().catch(e => tell(errorText(e)))
  }
  /** Takes a project out of the window; nothing happens to its files. False when a person wants to keep it open. */
  async closeProject(path: string): Promise<boolean> {
    const mine = this.projects.find(p => same(p, path))
    if (!mine) return true
    if (!await this.tabs.close(this.tabs.docs.filter(d => same(this.owner(d.path), mine)))) return false
    this.projects.splice(this.projects.indexOf(mine), 1)
    this.tree?.drop(mine)
    if (!this.projects.length) { this.java.reset(); this.langs.reset(); this.names.clear(); this.fillProblems() } else void this.java.projects().catch(e => console.warn(e))
    if (same(this.root, mine)) this.use(this.projects[0] ?? ''); else void this.servers.load()
    this.setup.opened()
    this.draw()
    return true
  }
  private async openRecent(f: RecentFile) {
    if (!this.projects.some(p => same(p, f.root)) && !await this.openFolder(f.root)) return
    await this.go({ path: f.path, line: 0, col: 0 }, true)
  }
  /** Opens a file at a place; line 0 keeps the cursor where it was. */
  async go(place: Place, recent = false, stay = false): Promise<boolean> {
    if (this.welcome) { this.welcome = false; this.draw() }
    const from = document.activeElement
    let doc: Doc | null
    try { doc = await this.tabs.open(place.path) } catch (e) {
      if (!recent) tell(errorText(e))
      else if (await ask('파일을 열지 못했습니다', `${place.path}\n\n${errorText(e)}`, [{ text: '그대로 두기', value: false, main: true }, { text: '목록에서 빼기', value: true }], false)) { this.store.dropFile(place.path); this.draw() }
      return false
    }
    if (!doc || this.tabs.active !== doc) return false
    this.pages.hide()
    if (place.line > 0) this.jump(place)
    // Who went on to write somewhere else while the file was read keeps the keys there.
    const at = document.activeElement, moved = at !== from && !!at?.matches('input, textarea, select') && !at.closest('.cm-editor')
    if (!stay && !moved) this.editor!.focus()
    return true
  }
  private jump(place: Place) {
    this.jumping = true
    try { this.editor!.goTo(place) } finally { this.jumping = false }
    this.history.visit(this.ed!.placeOf(this.shown!))
    this.drawBar()
  }
  private async travel(step: 1 | -1) {
    const p = this.history.go(step)
    if (!p) return
    this.travelling = true
    try {
      const doc = await this.tabs.open(p.path)
      if (!doc || this.tabs.active !== doc) return
      this.pages.hide()
      this.jumping = true
      this.editor!.goTo(p)
      this.history.follow(this.ed!.placeOf(doc))
      this.editor!.focus()
    } catch (e) { tell(errorText(e)); this.history.drop(p.path) } finally { this.jumping = this.travelling = false; this.drawBar() }
  }
  private travelling = false
  private async save(docs: Doc[]) {
    let some = false
    for (const d of docs) if (d.dirty || d.trouble === 'gone') some = await this.tabs.save(d) || some
    this.runs.saved(); this.above.saved(docs.map(d => d.path)); for (const d of docs) if (!d.dirty) { this.wrote.set(key(d.path), Date.now()); if (!isVirtual(d.path)) this.store.addFile(d.path, this.owner(d.path) || folder(d.path), true); this.vcs.wrote(d.path); this.servers.saved(d.path) }
    for (const d of docs) if (!d.dirty) { this.java.saved(d.path); this.langs.of(d.path)?.saved(d.path) }
    for (const p of new Set(docs.map(d => d.path))) if (this.breaks.some(b => same(b.path, p))) void this.runs.sync(p)
    if (some && this.pair) void this.checkPair()
    if (some) { this.mapperCheck.again(); this.route.at(this.shown && this.ed!.placeOf(this.shown), true); await this.loadRequests() }
  }
  private async openChain() {
    const at = this.ed!.placeOf(this.tabs.active!), steps = await this.host.steps(this.root, at.path, at.line)
    if (steps.some(s => s.kind === 'view' && s.path) && steps.some(s => s.kind === 'sql' || s.kind === 'mapper')) { await this.openPair(steps); return }
    const doc = this.tabs.active!, files = await this.route.files(this.ed!.placeOf(doc))
    if (!files.length) { tell('커서가 있는 곳과 이어진 요청을 찾지 못했습니다.'); return }
    const before = this.tabs.docs.length
    // From the last to the first: each one is put right behind the tab on screen.
    for (const f of files.reverse()) try { await this.tabs.open(f, false) } catch (e) { tell(errorText(e)) }
    tell(this.tabs.docs.length > before ? `요청 파일 ${this.tabs.docs.length - before}개를 열었습니다.` : '요청 파일이 이미 모두 열려 있습니다.')
  }
  /** Shows the file on screen in the tree, with its folders opened while the tree is linked with the editor. */
  private async follow(path: string) {
    if (this.store.now.link) await this.tree?.reveal(path); else this.tree?.follow(path)
    if (this.tabs.active && !same(this.tabs.active.path, path)) this.tree?.follow(this.tabs.active.path)
    this.treeView.seen()
  }
  private linkButton = h('button', { class: 'tool small', id: 'tool-link', title: '편집기와 연결', 'aria-label': '편집기와 연결', onclick: () => { this.store.set({ link: !this.store.now.link }); this.drawLink(); const d = this.tabs.active; if (d) void this.follow(d.path) } }, icon('link', 14))
  private drawLink() { this.linkButton.setAttribute('aria-pressed', String(this.store.now.link)) }
  private async reveal() {
    if (!this.showsLeft || this.store.now.view !== 'project') { this.store.set({ leftShown: true, view: 'project' }); this.draw() }
    if (await this.tree!.reveal(this.tabs.active!.path)) this.treeView.seen()
    else tell('이 파일은 열린 폴더의 트리에 없습니다.')
  }
  /** One line of selected text, to start a search with. */
  private chosen() {
    if (!this.shown) return ''
    const { state } = this.shown, { from, to } = state.selection.main
    return to - from > 200 || state.doc.lineAt(from).to < to ? '' : state.sliceDoc(from, to)
  }

  // ---- drawing
  private title = ''
  private startKey = ''
  /** The start screen over an open folder. */
  private welcome = false
  private blankBox = h('div', { class: 'blank', hidden: true }, h('p', null, '왼쪽에서 파일을 고르거나 ', h('kbd', null, 'Shift Shift'), '로 찾아 여세요.'))
  private draw() {
    const doc = this.tabs.active, page = this.pages.on, { leftShown, view } = this.store.now
    if (this.pair && (!doc || ![this.pair.left, ...this.pair.right].some(p => same(p, doc.path)) || [this.pair.left, ...this.pair.right].some(p => !this.tabs.find(p)))) this.endPair()
    this.left.hidden = this.split.hidden = !leftShown
    this.rightBox.hidden = !this.store.now.rightShown || !this.root || !!page || this.beside
    this.emptyBox.hidden = !!this.root
    this.projectBox.hidden = !this.root || view !== 'project'
    this.runBox.hidden = !this.root || view !== 'run'
    if (!this.runBox.hidden) { this.runView.draw(); this.debugView.draw() }
    if (this.pages.on?.id === 'http') this.requests.seen()
    if (!this.projectBox.hidden) this.treeView.update()
    if (page) this.welcome = false
    const welcome = this.welcome || !this.root && !doc && !page
    const two = !!this.pair && !page && !welcome
    if (welcome) this.left.hidden = this.split.hidden = this.rightBox.hidden = true
    // The two places of a session's terminal must never be on the page together: the hidden one would take it away.
    const session = this.agents.screens.side, there = this.beside && !!this.root && !page && !welcome
    if (!there) session.remove(); else if (!session.isConnected) this.rightBox.after(session)
    const full = !welcome && page?.full ? page : null
    this.fullBox.hidden = !full; this.middle.hidden = !!full
    if (full) this.left.hidden = this.split.hidden = true
    if (this.fullBox.firstChild !== (full?.el ?? null)) this.fullBox.replaceChildren(...full ? [full.el] : [])
    const debugs = this.debugs
    this.debugView.right.hidden = !debugs; if (debugs) this.rightBox.hidden = true
    this.left.style.width = this.leftWidth + 'px'
    if (doc && doc !== this.shown && this.atServers && ['problems', 'console'].includes(this.bottom.on?.id ?? '')) this.atServers = false
    const plainNow = this.mode === 'plain'
    if (plainNow && !this.wasPlain) this.belowBefore = this.bottom.on
    // Only looked past: an empty terminal left in front would start a shell.
    if (!plainNow && this.wasPlain && this.bottom.on === this.terminalTab && !this.terminalTab.all.length) this.bottom.on = this.belowBefore ?? this.problemTab
    this.bottom.only(tabsOf[this.mode])
    // An ordinary file has the terminal below it. No shell is started for it before somebody asks for one.
    if (plainNow && !this.wasPlain) { this.bottom.on = this.terminalTab; this.bottom.draw() }
    this.wasPlain = plainNow
    this.middle.classList.toggle('alone', !!page && (page.id.startsWith('server:') || page.id === 'performance'))
    this.bottom.host.classList.toggle('away', welcome || two); this.bottom.grip.classList.toggle('away', welcome || two)
    if (two) this.left.hidden = this.split.hidden = this.rightBox.hidden = true
    this.work.hidden = welcome || (!doc && !page)
    this.blankBox.hidden = welcome || !!doc || !!page
    this.startBox.hidden = !welcome
    this.pageBox.hidden = !page || !!full
    const plain = !!doc && !page && !webFile(doc.path) && !isVirtual(doc.path)
    this.any.draw(page ? null : doc, plain)
    this.editRow.hidden = !!page || !!doc && !this.any.inEditor(doc)
    this.route.host.hidden = !!page || plain
    if (plain || this.testing) this.rightBox.hidden = true
    { const el = full ? null : page?.el ?? null; if (this.pageBox.firstChild !== el) this.pageBox.replaceChildren(...el ? [el] : []) }
    if (doc && doc !== this.shown) { const own = this.owner(doc.path); if (own) this.use(own) }
    this.drawPair(two)
    if (doc !== this.shown) {
      this.shown = doc
      if (doc) this.opened = [...this.opened.filter(p => p !== doc.path && this.tabs.find(p)), doc.path]
      if (this.pair && doc) this.showPair(doc); else this.editor?.show(doc)
      if (doc) {
        const p = this.ed!.placeOf(doc)
        if (!this.travelling) this.history.visit(p)
        if (!isVirtual(doc.path)) this.store.addFile(doc.path, this.owner(doc.path) || folder(doc.path))
        void this.follow(doc.path)
        this.route.at(p)
        this.above.look()
      } else this.route.at(null)
    }
    for (const d of this.tabs.docs) if (!this.coloured.has(d)) { this.coloured.add(d); this.mapperLens(d); if (d.info.encoding) void this.editor!.colour(d); if (isJava(d.path)) { this.java.add(d); this.marks(d); this.drawBreaks(d.path) } else this.langs.of(d.path)?.add(d) }
    for (const p of this.told) if (!this.tabs.find(p)) { this.java.drop(p); this.langs.of(p)?.drop(p) }
    this.told = this.tabs.docs.map(d => d.path)
    if (welcome) {
      const k = JSON.stringify([this.store.now.folders, this.store.now.files, this.agents.core.sessions.map(s => [s.id, s.name, s.state])])
      if (k !== this.startKey) { this.startKey = k; void this.setup.welcome(this.startBox).catch(e => tell(errorText(e))) }
    }
    this.drawTabs()
    this.drawBanner()
    this.drawStatus()
    this.drawBar()
    this.agents.look()
    const title = [page ? page.title : doc && (doc.dirty ? '● ' : '') + doc.name, this.root && base(this.root), 'Lane'].filter(Boolean).join(' - ')
    if (title !== this.title) { this.title = title; document.title = title; this.host.setTitle(title).catch(e => console.warn(e)) }
  }
  private coloured = new WeakSet<Doc>()
  /** Paths in the order they were last looked at. */
  private opened: string[] = []
  private told: string[] = []

  // ---- Java
  private isJava() { return !!this.shown && !this.pages.on && this.java.can(this.shown.path) }
  /** The server that knows a file. */
  private smart(path = this.shown?.path ?? ''): Java | null { const l = this.langs.of(path); return this.java.can(path) ? this.java : l?.can(path) ? l : null }
  private knows() { return !this.pages.on && !!this.smart() }
  private marks(d: Doc) { const all = (this.smart(d.path) ?? this.java).problems.get(key(d.path)) ?? []; if (this.ed) { try { this.editor?.apply(d, this.ed.showMarks(d.state, all)) } catch (e) { console.warn(e) } } }
  private listCalm = new Calm(300, () => this.fillProblems())
  private javaState = ''
  private javaChanged(path?: string) {
    const state = [this.java, ...this.langs.list].map(l => l.state).join()
    if (state !== this.javaState) { this.javaState = state; this.listCalm.poke(); this.above.look() }
    this.outlineView.later()
    if (path) { this.names.set(key(path), path); const d = this.tabs.find(path); if (d) this.marks(d); this.listCalm.poke() }
    this.drawStatus()
  }
  private fillProblems() {
    this.agents.look()
    const spots = problemSpots(new Map([this.java, ...this.langs.list].flatMap(j => [...j.problems])), k => this.names.get(k) ?? k).concat(this.mapperCheck.spots, this.todos()), errors = spots.filter(s => s.level === 1).length
    this.problems.set(spots, spots.length || this.java.state === 'ready' || this.langs.list.some(l => l.state === 'ready') ? spots.length ? `오류 ${errors.toLocaleString()}개, 경고 ${spots.filter(s => (s.level ?? 1) === 2).length.toLocaleString()}개` : '문제가 없습니다.' : this.javaText())
    this.drawStatus()
  }
  /** What is still to do in the open files; the whole folder has its own list. */
  private todos() {
    const all: Parameters<Problems['set']>[0] = []
    for (const d of this.tabs.docs) if (!isVirtual(d.path) && /^(java|jspf?|xml|js|ts|tsx|jsx|css|sql|py|sh)$/.test(ext(d.path)) && d.state.doc.length < 500_000) {
      let n = 0
      for (const line of d.state.doc.iterLines()) { n++; const m = /(?:\/\/|\/\*|\*|<!--|--|#).*?\b((?:TODO|FIXME)\b.*)/.exec(line); if (m) all.push({ path: d.path, line: n, col: line.indexOf(m[1]!), text: m[1]!.replace(/\s*(\*\/|--%?>)\s*$/, '').trim(), level: 3, kind: 'Task' }) }
    }
    return all
  }
  private javaText() { const j = this.java; return !this.store.now.settings.java ? 'Java 분석이 꺼져 있습니다.' : j.state === 'starting' ? `Java 분석 준비 중 ${j.note}` : j.state === 'failed' ? `Java 분석을 시작하지 못했습니다. ${j.note}` : j.state === 'off' ? 'Java 파일을 열면 분석을 시작합니다.' : 'Java 분석 켜짐' }
  private problemTab = { id: 'problems', title: 'Problems', el: h('div', { class: 'view' }), shown: () => this.problems.seen() }
  private showProblems() { this.fillProblems(); this.bottom.open(this.problemTab); if (this.java.state === 'off' && !this.langs.list.length) this.java.start().then(() => this.fillProblems(), () => this.fillProblems()) }
  private spot(l: Location): Place { return { path: (this.smart() ?? this.java).path(l.uri), line: l.range.start.line + 1, col: l.range.start.character } }
  private async definition(doc = this.shown!, i?: number, what: 'definition' | 'implementation' = 'definition') {
    const got = await this.smart(doc.path)!.places(doc, what, i).catch(e => { tell(errorText(e)); return null })
    if (!got) return
    if (!got.length) { tell(what === 'definition' ? '정의를 찾지 못했습니다.' : '구현을 찾지 못했습니다.'); return }
    if (got.length === 1) { await this.go(this.spot(got[0]!)); return }
    await this.list(what === 'definition' ? '정의' : '구현', got)
  }
  private async list(title: string, got: Location[]) {
    const lines = new Map<string, string[]>(), spots = []
    for (const l of got.slice(0, 2000)) {
      const p = this.spot(l), k = key(p.path)
      if (!lines.has(k) && lines.size < 300) lines.set(k, this.tabs.find(p.path)?.state.doc.toString().split('\n') ?? await this.host.read(p.path).then(f => f.text.split('\n'), () => []))
      const raw = lines.get(k)?.[p.line - 1] ?? '', lead = raw.length - raw.trimStart().length, end = l.range.end.line === l.range.start.line ? l.range.end.character : raw.length
      spots.push({ ...p, endCol: end, text: raw.trim().slice(0, 300), mark: [Math.max(0, p.col - lead), Math.max(0, end - lead)] as [number, number] })
    }
    this.uses.set(spots, `${title}: ${got.length.toLocaleString()}곳`)
    this.bottom.open({ id: 'uses', title: 'Search', el: this.uses.el, shown: () => this.uses.seen(), close: () => true })
    this.uses.focus()
  }
  private async findUses() {
    const got = await this.smart()!.places(this.shown!, 'references')
    if (got.length) await this.list('사용한 곳', got); else tell('사용한 곳이 없습니다.')
  }
  private async renameSymbol() {
    const doc = this.shown!, server = this.smart()!, { state } = doc, word = state.wordAt(state.selection.main.head), old = await server.renameable(doc).then(t => t || (server.java || !word ? '' : state.sliceDoc(word.from, word.to)), () => server.java || !word ? '' : state.sliceDoc(word.from, word.to))
    if (!old) { tell('이름을 바꿀 수 있는 곳에 커서를 두세요.'); return }
    const what = server.java ? await this.namedAt(doc, old).catch(() => null) : null
    const home = server.java ? await this.java.places(doc, 'definition').then(async ([d]) => d && { path: this.java.path(d.uri), at: d.range.start, kind: nameKind(await this.java.symbolsOf(d.uri), d.range.start.line, d.range.start.character) }).catch(() => null) : null
    const around = home?.kind ? await this.java.symbolsOf(toUri(home.path)).then(all => kin(all, home.at), () => null) : null, siblings = around?.all ?? [], mark = around ? around.me.name.replace(/^[^(]*/, '') : ''
    const got = await refactorBox({
      title: `${home?.kind ? home.kind + ' ' : ''}이름 바꾸기`, target: what && what.kind !== 'type' ? `${what.owner.split(/[.$]/).at(-1)}.${old}` : old, old, together: !!what, home: home?.path ?? doc.path,
      find: async name => {
        const taken = home && home.kind && siblings.find(s => s.name.replace(/\(.*$/s, '') === name && (home.kind === '메서드' ? s.name.slice(name.length) === mark : s.kind !== 6))
        if (taken) throw new Error(`${josa(taken.name, '은')} 이 클래스에 이미 있습니다. 다른 이름을 쓰세요.`)
        const java = await server.rename(doc, name)
        if (!java) return null
        // Mappers and pages know the name too, which Java itself cannot tell.
        const open = Object.fromEntries(this.tabs.unsaved.map(d => [d.path, d.state.doc.toString()])), none: NamePlan = { edits: [], doubts: [] }
        const plan = what ? await this.tools.ask<NamePlan>('rename', { root: this.root, kind: what.kind, owner: what.owner, old, now: name, open }).catch(e => { tell(`JSP와 매퍼는 살펴보지 못했습니다. ${errorText(e)}`); return none }) : none
        const words = what || home?.kind ? await this.host.findText(this.root, { text: old, case: true, word: true, regex: false, files: '*.md,*.txt,*.adoc' }, 60).then(r => r.hits.map(x => ({ path: x.path, line: x.line, col: x.from })), () => []) : []
        return { java, plan, words }
      },
      text: async path => this.tabs.find(path)?.state.doc.toString() ?? (await this.host.read(path)).text,
      compare: (el, path, a, b) => this.ed!.twoSides(el, path, a, b),
    })
    if (!got) { server.release(); this.editor?.focus(); return }
    const files = await this.workEdit(got.edit)
    tell(`파일 ${files.toLocaleString()}개에서 ${josa(`'${old}'`, '을')} ${josa(`'${got.name}'`, '으로')} 바꿨습니다.`)
    this.editor?.focus()
  }
  /** What the name at the cursor is, by the file that declares it. */
  private async namedAt(doc: Doc, old: string) {
    const [at] = await this.java.places(doc, 'definition')
    if (!at || !this.java.path(at.uri).toLowerCase().startsWith(this.root.toLowerCase())) return null
    const n = named(await this.java.symbolsOf(at.uri), at.range.start.line, at.range.start.character, old)
    return n && { ...n, uri: at.uri }
  }
  private async workEdit(edit: WorkspaceEdit) {
    try {
      return await applyEdit(edit, { host: this.host, tabs: this.tabs, change: (d, changes) => { this.editor!.apply(d, { changes, userEvent: 'input.edit' }); if (d !== this.shown) this.edited(d) }, moved: (a, b) => this.moved(a, b), written: p => this.java.disk(p) })
    } finally { this.java.release(); for (const l of this.langs.list) l.release(); this.runs.saved(); for (const d of this.tabs.docs) if (!d.dirty) this.java.saved(d.path); void this.tree?.refresh() }
  }
  private cursorAt() { const r = this.editor?.view.dom.querySelector('.cm-cursor-primary')?.getBoundingClientRect(), p = this.paper.getBoundingClientRect(); return r ? { x: r.left, y: r.bottom + 4 } : { x: p.left + 60, y: p.top + 40 } }
  private async makeAccessors() {
    const doc = this.shown!, all = (await this.java.accessors(doc) ?? []).filter(f => f.generateGetter || f.generateSetter)
    if (!all.length) { tell('만들 getter와 setter가 없습니다. 클래스 안에 커서를 두세요.'); return }
    const some = await askSome('Generate Getters and Setters', all.map(value => ({ text: value.fieldName, side: `${value.typeName}  ${[value.generateGetter && 'getter', value.generateSetter && 'setter'].filter(Boolean).join(', ')}`, value })), '만들기')
    const edit = some && await this.java.makeAccessors(doc, some)
    if (edit) { await this.workEdit(edit); tell(`필드 ${some.length}개의 getter와 setter를 만들었습니다.`) }
    this.editor?.focus()
  }
  private async extractMethod() {
    const doc = this.shown!, { main } = doc.state.selection, before = doc.state.doc
    if (main.empty) { tell('메서드로 뺄 코드를 먼저 고르세요.'); return }
    const got = await this.java.extract(doc, 4, this.ed!.indentOf(before.toString()) !== '\t')
    if (!got?.edit || got.errorMessage) { tell(got?.errorMessage || '고른 코드는 메서드로 뺄 수 없습니다. 문장 전체를 고르세요.'); return }
    if (doc.state.doc !== before) { tell('그사이에 내용이 바뀌었습니다. 다시 하세요.'); return }
    await this.workEdit(got.edit)
    // The new method has a stand-in name; the person gives it the right one.
    const names = (t: string) => new Set([...t.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*(?=\s*\()/gu)].map(m => m[0])), had = names(before.toString()), now = doc.state.doc.toString(), made = [...names(now)].find(n => !had.has(n))
    const at = made ? now.search(new RegExp(`(?<![\\p{L}\\p{N}_$])${made.replace(/\$/g, '\\$')}\\s*\\(`, 'u')) : -1
    if (at >= 0 && doc === this.shown) { const l = doc.state.doc.lineAt(at); this.editor!.goTo({ line: l.number, col: at - l.from }); this.editor!.focus(); await this.renameSymbol() }
  }
  private async moveType() {
    const doc = this.shown!
    if (this.tabs.unsaved.length) { tell('저장한 뒤에 옮길 수 있습니다.'); return }
    const got = await this.java.destinations(doc.path), all = (got?.destinations ?? []).filter(d => !d.isParentOfSelectedFile)
    if (!all.length) { tell(got?.errorMessage || '옮길 다른 패키지가 없습니다.'); return }
    const to = await popup(`${josa(doc.name, '을')} 옮길 패키지`, all.map(value => ({ text: value.isDefaultPackage ? '(기본 패키지)' : value.displayName, side: `${value.project}${/[\\/]src[\\/]test[\\/]/.test(value.path) ? ' · src/test' : /[\\/]src[\\/]main[\\/]/.test(value.path) ? ' · src/main' : ''}`, value })), this.cursorAt())
    const r = to && await this.java.move(doc.path, to)
    if (!r) return
    if (!r.edit || r.errorMessage) { tell(r.errorMessage || '옮기지 못했습니다.'); return }
    const files = await this.workEdit(r.edit)
    tell(`${josa(doc.name, '을')} 옮기고 파일 ${files.toLocaleString()}개를 고쳤습니다.`)
  }
  private blockOn = false
  private async pickKeymap() {
    const now = this.setup.saved.scheme, v = await popup('키 배열', SCHEMES.map(([value, text]) => ({ text, side: value === now ? '지금' : '', value, off: value === now })), { x: innerWidth / 2 - 160, y: 120 })
    if (!v) return
    const own = Object.keys(this.setup.saved.custom).length
    if (own && !await ask('키 배열을 바꿀까요?', `직접 정한 단축키 ${own}개가 지워집니다.`, [{ text: '바꾸기', value: true, main: true }, { text: '취소', value: false }], false)) return
    this.setup.keep({ scheme: v, custom: {} })
    tell(`키 배열을 ${josa(SCHEMES.find(s => s[0] === v)![1], '으로')} 바꿨습니다.`)
  }
  private async mavenUpdate() {
    const p = await this.host.project(this.root)
    if (!p.maven) { tell('이 프로젝트에는 pom.xml이 없습니다.'); return }
    if (!await this.saveFirst('저장하고 업데이트할까요?')) return
    tell('pom.xml의 설정을 다시 읽습니다.')
    await this.java.start()
    this.java.reconfigure(this.root + '\\pom.xml')
    await this.runs.load()
  }
  private async clean() {
    if (!await this.saveFirst('저장하고 다시 컴파일할까요?')) return
    tell('모두 다시 컴파일하는 중입니다.')
    await this.java.start()
    const got = await this.java.rebuild()
    this.fillProblems()
    tell(got === 1 ? '다시 컴파일했습니다. 오류가 없습니다.' : got === 2 ? '다시 컴파일했습니다. 오류가 있습니다. Problems에서 확인하세요.' : '다시 컴파일하지 못했습니다.')
  }
  private async saveFirst(title: string) {
    const all = this.tabs.unsaved
    if (!all.length) return true
    if (!await ask(title, `저장하지 않은 파일이 있습니다.\n\n${all.slice(0, 10).map(d => d.name).join('\n')}`, [{ text: '저장', value: true, main: true }, { text: '취소', value: false }], false)) return false
    await this.save(all)
    return !this.tabs.unsaved.length
  }
  private async properties() {
    const [p, git, java] = await Promise.all([this.host.project(this.root), this.host.git.status(this.root).catch(() => null), this.host.java.info(this.root, this.store.now.settings.jdk ? [this.store.now.settings.jdk] : []).catch(() => null)])
    info(`Properties for ${base(this.root)}`, [['위치', this.root], ['종류', [p.webapp && '웹', p.maven && 'Maven', p.gradle && 'Gradle', p.scripts.length && 'npm'].filter(Boolean).join(', ') || '일반 폴더'], ['웹 폴더', p.webapp], ['JDK', java?.jdks.map(j => `${j.version}  ${j.path}`).join('\n') ?? ''], ['형상관리', git ? `Git  ${git.branch}` : '연결 안 함'], ['저장소', git?.top ?? '']])
  }
  /** The mapper statement that carries the name of a method; the service often has the same name as its mapper. */
  private async sqlOf(owner: string, method: string) {
    const all = (await this.host.mappers(this.owner(this.shown?.path ?? '') || this.root)).filter(m => m.ids.some(i => i[0] === method || i[0].endsWith('.' + method))), stem = owner.replace(/(Service(Impl)?|Mapper|DAO|Dao)$/, '')
    const m = all.find(m => m.ns.split('.').at(-1) === owner) ?? all.find(m => m.ns.split('.').at(-1)!.replace(/(Mapper|DAO|Dao)$/, '') === stem)
    return m ? { file: base(m.path), id: method } : null
  }
  private async quickFix() {
    const doc = this.shown!, server = this.smart()!, got = (await server.actions(doc) ?? []).filter(a => !('disabled' in a && a.disabled))
    const layers = server.java ? await layerFixes(doc, { host: this.host, java: this.java, root: p => this.owner(p), text: async p => this.tabs.find(p)?.state.doc.toString() ?? (await this.host.read(p)).text, apply: e => this.workEdit(e), go: async (p, mark) => { const d = await this.tabs.open(p); if (d) { const i = d.state.doc.toString().indexOf(mark), l = d.state.doc.lineAt(Math.max(0, i)); await this.go({ path: p, line: l.number, col: i - l.from }) } }, tell }).catch(e => { console.warn(e); return [] }) : []
    // What repairs the line comes first, then what makes the method, then what only rewrites.
    const own = got.map(value => ({ text: fixTitle(value.title), icon: bulbIcon(), value: value as CodeAction | ServerCommand | (() => Promise<void>) })), first = own.filter((_, i) => /^quickfix/.test((got[i] as CodeAction).kind ?? '')), rest = own.filter(o => !first.includes(o))
    const seen = new Set<string>()
    const all = [...first, ...layers.map(l => ({ text: l.title, icon: icon('plus', 14), value: l.run })), ...rest].filter(o => !seen.has(o.text) && seen.add(o.text)).slice(0, 40)
    if (all.length) {
      const a = await popup<CodeAction | ServerCommand | (() => Promise<void>)>('빠른 수정', all, this.cursorAt(), '빠른 수정 (Ctrl+1)')
      if (typeof a === 'function') await a(); else if (a) await server.act(a)
      this.editor?.focus()
      return
    }
    tell('여기서 고칠 방법이 없습니다.')
  }
  private async organize() {
    const server = this.smart()!, doc = this.shown!, was = doc.state.doc, before = this.java.problems.get(key(doc.path)) ?? [], got = await server.actions(doc, ['source.organizeImports'])
    if (got?.[0]) await server.act(got[0])
    // Names with several classes to choose from are left alone by the server, without a word.
    // 16777218: a type that is not known, in any language of the messages.
    const text = was.toString(), lines = text.split('\n'), open = [...new Set(before.flatMap(p => String(p.code) === '16777218' ? lines[p.range.start.line]?.slice(p.range.start.character, p.range.end.character) ?? [] : []))].filter(n => /^[A-Z][\w$]*$/.test(n) && !new RegExp(`^\\s*import\\s+(static\\s+)?[\\w.]+\\.${n.replace(/\$/g, '\\$')}\\s*;`, 'm').test(doc.state.doc.toString()))
    if (open.length) tell(`import를 정하지 못한 이름: ${open.slice(0, 8).join(', ')}\n그 이름에 커서를 두고 Ctrl+1을 누르면 고를 수 있습니다.`); else if (!got?.[0]) tell('정리할 import가 없습니다.')
  }
  private async format() {
    const doc = this.shown!, was = doc.state.doc, unit = this.ed!.indentOf(was.toString()), edits = await this.smart()!.format(doc, 4, unit !== '\t')
    if (doc.state.doc !== was) { tell('정렬하는 동안 내용이 바뀌었습니다. 다시 하세요.'); return }
    if (!edits?.length) return
    // Only the space between the words changes, so the cursor stays before the same one.
    const solid = (s: string) => s.replace(/\s/g, ''), head = doc.state.selection.main.head, at = solid(was.sliceString(0, head)).length, all = solid(was.toString())
    this.editor!.apply(doc, { changes: this.ed!.changes(was, edits), userEvent: 'input.format' })
    const text = doc.state.doc.toString()
    if (solid(text) !== all) return
    // At the end of a word it stays there; before one it goes to where that begins now.
    const after = head > 0 && /\S/.test(was.sliceString(head - 1, head))
    let i = 0
    for (let n = 0; i < text.length && (n < at || !after && /\s/.test(text[i]!)); i++) if (!/\s/.test(text[i]!)) n++
    this.editor!.apply(doc, { selection: { anchor: i }, scrollIntoView: true })
  }
  private async outline() {
    const doc = this.shown!, all: { text: string; side: string; value: DocSymbol }[] = [], add = (l: DocSymbol[], depth: number) => { for (const s of l) { all.push({ text: '\u2003'.repeat(depth) + s.name, side: s.detail?.replace(/^\s*:\s*/, '') ?? '', value: s }); add(s.children ?? [], depth + 1) } }
    add(await this.smart()!.symbols(doc) ?? [], 0)
    if (!all.length) { tell('이 파일에서 보여 줄 것이 없습니다.'); return }
    const p = this.paper.getBoundingClientRect(), s = await popup('이 파일의 메서드와 필드', all, { x: p.left + 60, y: p.top + 12 })
    if (s) await this.go({ path: doc.path, line: s.selectionRange.start.line + 1, col: s.selectionRange.start.character }); else this.editor?.focus()
  }

  // ---- files
  private here() { const p = this.tree?.picked?.entry, n = p?.path === SERVERS ? undefined : p, d = this.tabs.active; return n ? n.dir ? n.path : folder(n.path) : d && inside(this.root, d.path) ? folder(d.path) : this.root }
  private held: { path: string }[] = []
  /** The path of a file as it is now, for what was bound when it was opened. */
  private placeOf(path: string) { this.held = this.held.filter(p => this.tabs.find(p.path)); const p = { path }; this.held.push(p); return p }
  private moved(from: string, to: string) {
    const now = (p: string) => to + p.slice(from.length), ends = this.tabs.docs.filter(d => inside(from, d.path) && ext(d.path) !== ext(now(d.path)))
    for (const p of this.held) if (inside(from, p.path)) p.path = now(p.path)
    if (this.breaks.some(b => inside(from, b.path))) this.setBreaks(this.breaks.map(b => inside(from, b.path) ? { ...b, path: now(b.path) } : b))
    this.history.moved(from, to)
    for (const d of this.tabs.docs) if (inside(from, d.path)) { this.java.drop(d.path); this.langs.of(d.path)?.drop(d.path); this.coloured.delete(d) }
    this.tabs.moved(from, to)
    for (const d of ends) { this.editor?.plain(d); void this.editor?.colour(d) }
    this.java.disk([from], 3); this.java.disk([to], 1)
  }
  private spoken = new Map<string, Promise<string>>()
  /** What the first letter that is not English in a file is written in: its own declaration decides, then the other files of the project. */
  private async firstEncoding(path: string) {
    const text = this.tabs.find(path)?.state.doc.sliceString(0, 2048) ?? '', root = this.owner(path)
    if (!root || !/^(java|jspf?|tag|sql|properties)$/.test(ext(path)) || /(?:encoding|charset)\s*=\s*["']?\s*utf-?8/i.test(text)) return ''
    const k = key(root); if (!this.spoken.has(k)) { this.spoken.set(k, this.host.setup.encoding(root)); setTimeout(() => this.spoken.delete(k), 600_000) }
    return await this.spoken.get(k) === 'EUC-KR' ? 'EUC-KR' : ''
  }
  private async newFile(dir: string, isFolder: boolean) {
    const name = await askText(isFolder ? `새 폴더 (${below(this.root, dir) || base(dir)})` : `새 파일 (${below(this.root, dir) || base(dir)})`, '', '만들기')
    if (!name) return
    const stem = base(name).replace(/\.java$/i, ''), where = folder(dir + '\\' + name.replace(/\//g, '\\')) + '\\', src = /^.*[\\/]src[\\/](?:main|test)[\\/]java[\\/](.*)$/i.exec(where) ?? /^(?:.*?[\\/])?src[\\/](.*)$/i.exec(below(this.owner(where) || this.root, where) + '\\')
    const pack = src?.[1]?.replace(/[\\/]+$/, '').replace(/[\\/]/g, '.') ?? ''
    const text = !isFolder && /\.java$/i.test(name) && /^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(stem) ? `${pack ? `package ${pack};\n\n` : ''}public ${/(Mapper|Service|Repository)$/.test(stem) ? 'interface' : 'class'} ${stem} {\n\n}\n` : ''
    const path = await this.host.create(dir, name, isFolder, text)
    this.java.disk([path], 1)
    await this.tree!.refresh()
    await this.tree!.reveal(path); this.treeView.seen()
    if (!isFolder) await this.go({ path, line: 0, col: 0 })
  }
  private async fileMenu(e: Entry, at: { x: number; y: number }, hot = '') {
    if (e.path === SERVERS) { if (!hot) this.bottom.open(this.servers.servers); return }
    const top = this.projects.some(p => same(p, e.path)), dir = e.dir ? e.path : folder(e.path)
    const what = hot === 'F2' ? 'rename' : hot === 'Delete' ? 'remove' : await popup(e.name, [
      ...e.dir ? [] : [{ text: '열기', side: 'Enter', value: 'open' }], { text: '새 파일', side: 'Ctrl+Alt+N', value: 'file' }, { text: '새 폴더', value: 'folder' }, { text: '이름 바꾸기', side: 'F2', value: 'rename', off: top }, { text: '삭제', side: 'Delete', value: 'remove', off: top },
      { text: '여기서 터미널 열기', value: 'terminal' }, { text: '경로 복사', value: 'copy' }, { text: '형상관리 이력 (Show History)', value: 'history', cut: true }, { text: '형상관리 화면 (Synchronize)', value: 'sync' }, ...top ? [{ text: '프로젝트 닫기', side: '파일은 그대로', value: 'close' }] : []], at)
    if (what === 'close') await this.closeProject(e.path)
    if (what === 'open') await this.go({ path: e.path, line: 0, col: 0 })
    if (what === 'file' || what === 'folder') await this.newFile(dir, what === 'folder')
    if (what === 'terminal') await this.terminal(dir)
    if (what === 'copy') await navigator.clipboard.writeText(e.path)
    if (what === 'history') await this.vcs.history(this.owner(e.path) || this.root, e.path)
    if (what === 'sync') await this.vcs.open(this.owner(e.path) || this.root)
    if (top) return
    if (what === 'rename') {
      const own = base(e.path), dot = e.dir ? -1 : own.lastIndexOf('.'), name = await askText('새 이름', own, '바꾸기', t => t === own ? '지금 이름과 같습니다.' : /[\\/:*?"<>|]/.test(t) || /^\.+$/.test(t) ? '이름에 \\ / : * ? " < > | 는 쓸 수 없습니다.' : '', [0, dot > 0 ? dot : own.length])
      if (!name) return
      const to = folder(e.path).replace(/\\$/, '') + '\\' + name
      await this.host.rename(e.path, to)
      this.moved(e.path, to)
      await this.tree!.refresh(); await this.tree!.reveal(to); this.treeView.seen(); this.draw()
    }
    if (what === 'remove') {
      const open = this.tabs.docs.filter(d => inside(e.path, d.path)), dirty = open.filter(d => d.dirty)
      if (!await ask(`${e.dir ? '폴더' : '파일'}를 삭제할까요?`.replace('파일를', '파일을'), `${below(this.root, e.path)}\n\n휴지통으로 옮깁니다.${dirty.length ? `\n저장하지 않은 내용이 있는 파일: ${dirty.map(d => d.name).join(', ')}` : ''}`, [{ text: '삭제', value: true }, { text: '취소', value: false, main: true }], false)) return
      await this.host.remove(e.path)
      this.java.disk([e.path], 3)
      await this.tabs.close(open.filter(d => !d.dirty))
      await this.tabs.checkAll()
      await this.tree!.refresh()
    }
  }

  // ---- terminals
  private count = 0
  private async terminal(dir: string) {
    const [{ Console }, shell] = await Promise.all([import('./console'), this.host.term.shell()])
    const c = new Console({ term: this.host.term, open: (n, l) => void this.openNamed(n, l) }, true), id = `term${++this.count}`
    this.consoles.add(c)
    // First the shell, then the tab: an empty tab coming into sight starts a shell of its own.
    this.terminalTab.open({ id, title: `PowerShell ${this.count}`, el: c.el, shown: () => c.resize(), close: () => { this.consoles.delete(c); c.dispose(); return true } })
    this.bottom.show(this.terminalTab)
    c.onend = () => { /* its last lines stay readable */ }
    await c.run({ command: shell, dir: dir || 'C:\\' })
    // Never away from a person who writes meanwhile.
    if (!document.activeElement?.closest('.cm-editor, input, textarea') || this.terminalTab.el.contains(document.activeElement)) c.focus()
  }
  /** `both`: a mapper or a page that belongs to a request is shown with its other half. */
  private async openNamed(name: string, line: number, both = false) {
    const got = (await this.host.findFiles(this.root, name, 20)).filter(f => f.name.toLowerCase() === name.toLowerCase())
    if (!got.length) { tell(`${name} 파일이 이 프로젝트에 없습니다.`); return }
    const p = got.length === 1 ? got[0]!.path : await popup(name, got.map(f => ({ text: f.name, side: f.folder, value: f.path })), { x: innerWidth / 2 - 200, y: innerHeight / 3 })
    if (!p) return
    if (both && /\.(xml|jspf?)$/i.test(p)) {
      // A mapper belongs to a request by its statements, not by its first line: the first one with a page is taken.
      const at = [Math.max(1, line)]
      if (/xml$/i.test(p) && line < 2) at.push(...(await this.host.mappers(this.owner(p) || this.root).catch(() => [])).filter(m => same(m.path, p)).flatMap(m => m.ids.map(i => i[1])).slice(0, 40))
      for (const l of at) {
        const steps = await this.host.steps(this.owner(p) || this.root, p, l).catch(() => [])
        if (steps.some(s => s.kind === 'controller' && s.path) && steps.some(s => s.kind === 'view' && s.path) && steps.some(s => (s.kind === 'sql' || s.kind === 'mapper') && s.path)) { await this.openPair(steps, /xml$/i.test(p) ? 'mapper' : 'view'); return }
      }
    }
    await this.go({ path: p, line, col: 0 })
  }
  private drawBar() {
    const able = (id: string) => { const c = this.commands.find(c => c.id === id)!; return !c.when || c.when() }
    this.bar.save.disabled = !this.agents.editingNote && !this.tabs.active?.dirty
    // One button stands for the screen: a page without its own belongs to the project, the first page to none.
    const page = this.pages.on?.id, room = page === 'flows' ? 'workflow' : page, own = ['agents', 'workflow', 'chat', 'notes', 'db', 'settings', 'vcs'].includes(room ?? '')
    const v0 = page ? own || page === 'welcome' ? '' : 'project' : this.welcome || !this.root ? '' : this.beside ? '' : this.store.now.view
    for (const v of ['project', 'run'] as const) this.rail[v].setAttribute('aria-pressed', String(v0 === v))
    this.rail.changes.setAttribute('aria-pressed', String(page === 'vcs'))
    for (const r of ['agents', 'workflow', 'chat', 'notes'] as const) this.rail[r].setAttribute('aria-pressed', String(room === r || r === 'agents' && !page && this.beside && !this.welcome))
    this.rail.db.setAttribute('aria-pressed', String(this.pages.on?.id === 'db'))
    this.bar.settings.setAttribute('aria-pressed', String(this.pages.on?.id === 'settings'))
    for (const k of ['runPicked', 'debugPicked', 'stopPicked'] as const) this.bar[k].disabled = !able(k) || (k !== 'stopPicked' && !!this.runs.busy)
    this.bar.test.disabled = !able('junit')
    { const c = this.choice, web = !c || /tomcat/i.test(c.id + c.side); for (const [k, word] of [['runPicked', 'Run'], ['debugPicked', 'Debug'], ['stopPicked', '']] as const) { const t = !word ? 'Terminate' : web ? `${word} on Server` : `${word}: ${c.title}`; this.bar[k].title = t; this.bar[k].setAttribute('aria-label', t) } }
    this.runName.textContent = this.root ? this.choice?.title ?? '실행할 것 고르기' : '폴더를 여세요'
    document.getElementById('tool-all')?.setAttribute('aria-pressed', String(this.store.now.all))
  }
  private drawTabs() {
    const { docs, active } = this.tabs
    const names = new Map<string, number>()
    for (const d of docs) names.set(d.name, (names.get(d.name) ?? 0) + 1)
    const pageTab = (p: Page) => {
      const close = h('button', { class: 'x', title: '닫기 (Ctrl+W)', 'aria-label': `${p.title} 닫기`, tabindex: '-1', onclick: () => this.pages.close(p) }, icon('close', 12)), on = p === this.pages.on
      return h('div', { class: on ? 'tab on' : 'tab', role: 'tab', 'aria-selected': String(on), title: p.title, onmousedown: (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); else if (e.button === 0 && !close.contains(e.target as Node)) this.pages.open(p) }, onauxclick: (e: MouseEvent) => { if (e.button === 1) this.pages.close(p) } }, p.icon(), h('span', null, p.title), close)
    }
    // The seven opened last stay in the row; the older ones are behind a button.
    const seen = docs.length > SHOWN ? [...docs].sort((a, b) => this.opened.indexOf(b.path) - this.opened.indexOf(a.path)).slice(0, SHOWN) : docs, away = docs.filter(d => !seen.includes(d))
    if (active && away.includes(active)) { away.splice(away.indexOf(active), 1); away.push(seen.pop()!); seen.push(active) }
    const more = away.length ? h('button', { class: 'tabmore', title: '가려진 파일', 'aria-label': `가려진 파일 ${away.length}개`, onclick: () => void (async () => { const r = more!.getBoundingClientRect(), d = await popup('열린 파일', away.map(value => ({ text: value.name, side: below(this.owner(value.path), folder(value.path)) || folder(value.path), value })), { x: r.left - 180, y: r.bottom + 4 }); if (d) await this.go({ path: d.path, line: 0, col: 0 }) })() }, `»${away.length}`) : null
    this.tabMore.hidden = !docs.length && !this.pages.all.some(p => !p.full)
    this.tabBar.replaceChildren(...docs.filter(d => seen.includes(d)).map(d => {
      const on = d === active && !this.pages.on
      const close = h('button', { class: 'x', title: '닫기 (Ctrl+W)', 'aria-label': `${d.name} 닫기`, tabindex: '-1', onclick: (e: Event) => { e.stopPropagation(); void this.tabs.close([d]) } }, h('span', { class: 'dot' }), icon('close', 12))
      const tab = h('div', { class: ['tab', on && 'on', d.dirty && 'dirty', d.trouble === 'gone' && 'bad'].filter(Boolean).join(' '), role: 'tab', 'aria-selected': String(on), 'aria-label': d.name + (d.dirty ? ' (저장 안 됨)' : ''), title: d.path }, fileIcon(d.path), h('span', null, d.name), names.get(d.name)! > 1 && h('span', { class: 'side' }, base(folder(d.path))), close)
      tab.addEventListener('mousedown', e => { if (e.button === 1) e.preventDefault(); else if (e.button === 0 && !close.contains(e.target as Node)) { e.preventDefault(); void this.go({ path: d.path, line: 0, col: 0 }) } })
      tab.addEventListener('auxclick', e => { if (e.button === 1) void this.tabs.close([d]) })
      return tab
    }), ...more ? [more] : [], ...this.pages.all.filter(p => !p.full).map(pageTab))
    this.tabBar.querySelector('.on')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }
  private async tabMenu(at: HTMLElement) {
    const { docs, active } = this.tabs, r = at.getBoundingClientRect(), doc = this.pages.on ? null : active
    const go = await popup<() => unknown>('편집기 메뉴', [
      { text: '탭 닫기', side: 'Ctrl+W', value: () => this.run(this.commands.find(c => c.id === 'close')!) },
      { text: '다른 탭 모두 닫기', value: () => this.tabs.close(docs.filter(d => d !== doc)), off: !doc || docs.length < 2 },
      { text: '모든 탭 닫기', side: 'Ctrl+Shift+W', value: () => this.tabs.close([...docs]), off: !docs.length },
      { text: '모두 저장', side: 'Ctrl+Shift+S', value: () => this.save(this.tabs.unsaved), off: !this.tabs.unsaved.length, cut: true },
      { text: 'Project Explorer에서 보기', value: async () => { if (!doc) return; this.toMain(); if (await this.tree?.reveal(doc.path)) this.treeView.seen() }, off: !doc || isVirtual(doc.path), cut: true },
      { text: '형상관리 이력 (Show History)', value: () => this.vcs.history(this.owner(doc!.path), doc!.path), off: !doc || isVirtual(doc.path) || !this.owner(doc.path) },
      { text: '경로 복사', value: () => navigator.clipboard.writeText(doc!.path), off: !doc || isVirtual(doc.path) },
    ], { x: r.right - 260, y: r.bottom + 4 })
    try { await go?.() } catch (e) { tell(errorText(e)) }
  }
  private drawBanner() {
    const d = this.tabs.active, b = (text: string, run: () => void) => h('button', { class: 'button slim', onclick: run }, text)
    const parts = !d || this.pages.on ? [] : d.trouble === 'gone' ? ['디스크에서 이 파일을 찾을 수 없습니다. 지워졌거나 이름이 바뀌었습니다.', b('다시 만들기', () => void this.save([d])), b('다시 확인', () => void this.tabs.check(d)), b('탭 닫기', () => void this.tabs.close([d]))]
      : d.trouble === 'changed' ? ['디스크의 파일이 바뀌어 이대로는 저장할 수 없습니다.', b('다시 읽기', () => void this.tabs.reloadNow(d))]
      : d.info.readOnly && d.info.encoding ? [`읽기 전용: ${d.info.readOnly}`] : []
    this.banner.hidden = !parts.length
    this.banner.className = d?.trouble ? 'banner warn' : 'banner'
    this.banner.replaceChildren(...parts)
  }
  /** The tool of the project on screen with its branch: each project has its own. */
  private get branch() { const root = this.pages.on?.id === 'vcs' && this.vcs.shownRoot || this.root, v = root ? this.vcs.of(root) : null; return !v || v.way === 'none' ? '' : v.way === 'git' ? v.branch : v.name }
  private levels = new Map<string, string>()
  /** The Java a file is written for, once the analysis knows it; "" before that. */
  private levelOf(path: string) {
    if (!isJava(path) || isVirtual(path) || this.java.state !== 'ready') return ''
    const k = key(folder(path)), got = this.levels.get(k), what = 'org.eclipse.jdt.core.compiler.source'
    if (got !== undefined) return got
    this.levels.set(k, '')
    this.java.command<Record<string, string>>('java.project.getSettings', toUri(path), [what]).then(r => { if (r[what]) { this.levels.set(k, 'JavaSE-' + r[what]); this.drawStatus() } }, () => this.levels.delete(k))
    return ''
  }
  private drawStatus() {
    const d = this.shown, j = this.java
    let errors = 0
    for (const l of [j, ...this.langs.list].flatMap(j => [...j.problems.values()])) for (const x of l) if ((x.severity ?? 1) === 1) errors++
    const java = !this.root || (!errors && (j.state === 'ready' || j.state === 'off' || !this.store.now.settings.java)) ? '' : h('button', { class: 'sbtn' + (errors || j.state === 'failed' ? ' red' : ''), title: this.javaText() + '\n누르면 문제 목록을 엽니다. (Alt+6)', onclick: () => this.showProblems() }, j.state === 'starting' ? `Java 준비 중 ${j.note.slice(0, 40)}` : j.state === 'failed' ? 'Java 분석 실패' : errors ? `오류 ${errors.toLocaleString()}` : 'Java')
    const branch = this.branch ? h('span', { class: 'sbranch', title: '프로젝트마다 따로 표시합니다.' }, icon('branch', 13), this.branch) : ''
    this.outlineView.at(d, d ? this.ed!.placeOf(d).line : 0)
    const heap = h('button', { class: 'sbtn', title: '성능 관리를 엽니다.', onclick: () => this.setup.performance() }, '힙 상태')
    if (!d || this.welcome) { this.status.replaceChildren(this.welcome || !this.root ? h('span', null, this.projects.length ? `열린 프로젝트 ${this.projects.length}개` : '열린 프로젝트가 없습니다.') : branch || h('span', null, this.root), h('span', { class: 'gap' }), java, this.agents.usage, heap); return }
    const { selection, doc } = d.state, p = this.ed!.placeOf(d), picked = selection.ranges.reduce((n, r) => n + r.to - r.from, 0)
    this.status.replaceChildren(branch, h('span', { title: d.info.readOnly || '고칠 수 있는 파일입니다.' }, d.info.readOnly ? 'Read-Only' : 'Writable'), h('span', { title: `줄:칸 (전체 ${doc.lines.toLocaleString()}줄)` }, `${p.line} : ${p.col + 1}`), h('span', { class: 'gap' }),
      java, selection.ranges.length > 1 && h('span', null, `커서 ${selection.ranges.length}개`) || '', picked ? h('span', null, `${picked.toLocaleString()}자 선택`) : '',
      this.agents.usage, d.info.encoding ? h('span', { title: `문자 인코딩, 줄 끝은 ${endings[d.info.eol] ?? d.info.eol}` }, encodingName(d.info, doc.sliceString(0, 1000))) : '', (l => l && l.state !== 'off' ? h('span', { title: l.state === 'failed' ? `${josa(l.name, '을')} 쓸 수 없어 키워드와 이름으로 완성합니다.\n${l.note}` : '이 PC에 있는 분석 서버를 씁니다.' }, l.state === 'failed' ? `${l.name} 안 됨` : l.state === 'starting' ? `${l.name} 준비 중` : l.name) : '')(this.langs.of(d.path)), h('span', { title: '언어' }, this.levelOf(d.path) || kindOf(d.path, !d.info.encoding)), heap)
  }
}
