import type { Panel } from '../bottom'
import { h } from '../dom'
import type { Control, Mode } from './control'
import { runtimeName, type Server } from './model'
import { type Line, openMenu, sign, type Spot, twist } from './parts'

export interface ViewNeeds {
  control: Control
  fail(e: unknown): void
  openEditor(s: Server, tab?: 'overview' | 'modules'): void
  newServer(): void
  /** The page of the settings with all Tomcats. */
  runtimes(): void
  addRemove(s: Server): void
  properties(): void
  showConsole(s: Server): void
  openFile(path: string): void
  browse(url: string): void
  askName(value: string, wrong: (t: string) => string): Promise<string | null>
}
const LIVE = '서버가 실행 중입니다.', DEAD = '서버가 실행 중이 아닙니다.'

/** The Servers view of the lower panel, with the menu of Eclipse. */
export class ServersView implements Panel {
  readonly id = 'servers'
  readonly title = 'Servers'
  private list = h('div', { class: 'sv-list', role: 'tree', 'aria-label': 'Servers', tabindex: '0' })
  readonly el = h('div', { class: 'view sv-view' }, this.list)
  /** The five buttons for the head of the panel; seen only while this view is. */
  readonly tools = h('span', { class: 'sv-tools', hidden: true })
  constructor(private need: ViewNeeds) {
    need.control.watch.add(() => this.draw())
    this.list.addEventListener('keydown', e => this.key(e))
    // Its tab came or went.
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { this.tools.hidden = !this.el.isConnected || !this.el.offsetParent }).observe(this.el)
    // On the free ground below the servers, as in Eclipse.
    this.list.addEventListener('contextmenu', e => { if (e.defaultPrevented || (e.target as HTMLElement).closest('.sv-row')) return; e.preventDefault(); const c = need.control; openMenu('Servers 메뉴', [{ text: 'New', more: [{ text: 'Server…', run: () => need.newServer() }] }, null, { text: 'Paste', side: 'Ctrl+V', off: c.copied ? '' : '복사한 서버가 없습니다.', run: () => c.paste() }, null, { text: 'Runtime Environments…', run: () => need.runtimes() }], { x: e.clientX, y: e.clientY }, e => need.fail(e)) })
    this.draw()
  }
  shown() { this.tools.hidden = !this.el.isConnected; this.draw() }
  private do(run: () => unknown) { void (async () => { try { await run() } catch (e) { this.need.fail(e) } })() }

  /** Commands that stand in the menu, on the buttons and on the keys. */
  private acts(s: Server | null) {
    const c = this.need.control, none = s ? '' : '먼저 서버를 고르세요.', live = !!s && (c.live(s) || !!c.stage(s)), start = (m: Mode) => () => c.start(s!, m)
    return {
      debug: { text: 'Debug', tip: 'Start the server in debug mode', side: 'Ctrl+Alt+D', icon: 'bug', off: none || (live ? LIVE : ''), run: start('debug') },
      start: { text: 'Start', tip: 'Start the server', side: 'Ctrl+Alt+R', icon: 'play', off: none || (live ? LIVE : ''), run: start('run') },
      profile: { text: 'Profile', tip: 'Start the server in profile mode', side: '', icon: 'profile', off: none || (live ? LIVE : ''), run: start('profile') },
      stop: { text: 'Stop', tip: 'Stop the server', side: 'Ctrl+Alt+S', icon: 'stop', off: none || (live ? '' : DEAD), run: () => c.stop(s!) },
      publish: { text: 'Publish', tip: 'Publish to the server', side: 'Ctrl+Alt+P', icon: 'publish', off: none, run: () => c.publish(s!) },
    } as const
  }
  private async rename(s: Server) {
    const c = this.need.control, name = await this.need.askName(s.name, t => c.servers.some(o => o !== s && o.name === t) ? '이미 있는 이름입니다.' : '')
    if (name) c.edit(s, { name })
  }
  menu(s: Server, at: Spot, twice?: () => void) {
    const { control: c } = this.need, a = this.acts(s), line = (k: keyof typeof a): Line => ({ text: a[k].text, side: a[k].side, icon: sign(a[k].icon), off: a[k].off, run: a[k].run }), live = c.live(s), ran = c.runOf(s), conf = c.configs.get(s.id)
    const url = live && ran?.up ? ran.url : ''
    openMenu('서버 메뉴', [
      { text: 'New', more: [{ text: 'Server…', run: () => this.need.newServer() }] },
      { text: 'Open', side: 'F3', run: () => this.need.openEditor(s) },
      { text: 'Show In', side: 'Alt+Shift+W', more: [{ text: 'Console', off: ran ? '' : '아직 실행한 적이 없습니다.', run: () => this.need.showConsole(s) }, { text: 'Web Browser', off: url ? '' : DEAD, run: () => this.need.browse(url) }, { text: 'server.xml', off: conf ? '' : '설정을 읽지 못했습니다.', run: () => this.need.openFile(conf!.dir + '\\server.xml') }] }, null,
      { text: 'Copy', side: 'Ctrl+C', run: () => c.copy(s) }, { text: 'Paste', side: 'Ctrl+V', off: c.copied ? '' : '복사한 서버가 없습니다.', run: () => c.paste() }, { text: 'Delete', side: 'Delete', run: () => c.remove(s) }, { text: 'Rename', side: 'F2', run: () => this.rename(s) }, null,
      line('debug'), line('start'), line('profile'), line('stop'), line('publish'), { text: 'Clean…', run: () => c.clean(s) }, null,
      { text: 'Add and Remove…', run: () => this.need.addRemove(s) }, null,
      { text: 'Monitoring', more: [{ text: 'Threads (jcmd Thread.print)', off: live ? '' : DEAD, run: () => c.ask(s, 'Threads', 'Thread.print') }, { text: 'Heap (jcmd GC.heap_info)', off: live ? '' : DEAD, run: () => c.ask(s, 'Heap', 'GC.heap_info') }, { text: 'Classes (jcmd GC.class_histogram)', off: live ? '' : DEAD, run: () => c.ask(s, 'Classes', 'GC.class_histogram') }] }, null,
      { text: 'Clean Tomcat Work Directory…', run: () => c.cleanWork(s) }, null,
      { text: 'Properties', side: 'Alt+Enter', run: () => this.need.properties() },
    ], at, e => this.need.fail(e), twice)
  }
  private key(e: KeyboardEvent) {
    const c = this.need.control, s = c.server, chord = [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.code.replace(/^Key/, '')].filter(Boolean).join('+')
    const i = s ? c.servers.indexOf(s) : -1, a = this.acts(s), hit = Object.values(a).find(x => x.side && x.side === chord)
    const act: (() => unknown) | undefined = hit ? () => { if (hit.off) throw new Error(hit.off); return hit.run() } : chord === 'Ctrl+V' && c.copied ? () => c.paste() : !s ? undefined : ({
      F3: () => this.need.openEditor(s), Enter: () => this.need.openEditor(s), F2: () => this.rename(s), Delete: () => c.remove(s), 'Ctrl+C': () => c.copy(s), 'Alt+Enter': () => this.need.properties(), 'Alt+Shift+W': () => this.menu(s, this.spot(s)), ContextMenu: () => this.menu(s, this.spot(s)), 'Shift+F10': () => this.menu(s, this.spot(s)),
      ArrowDown: () => c.choose(c.servers[i + 1] ?? s), ArrowUp: () => c.choose(c.servers[i - 1] ?? s), ArrowRight: () => c.edit(s, { open: true }), ArrowLeft: () => c.edit(s, { open: false }),
    } as Record<string, () => unknown>)[chord]
    if (!act) return
    e.preventDefault(); e.stopPropagation()
    this.do(act)
  }
  private spot(s: Server): Spot { const r = this.list.querySelector(`[data-server="${s.id}"]`)?.getBoundingClientRect(); return { x: (r?.left ?? 0) + 40, y: r?.bottom ?? 0 } }

  draw() {
    const { control: c } = this.need
    this.tools.replaceChildren(...Object.values(this.acts(c.server)).map(a => { const t = a.tip + (a.side ? ` (${a.side})` : ''); return h('button', { class: 'tool small', title: a.off ? `${t}\n${a.off}` : t, 'aria-label': t, disabled: !!a.off, onclick: () => this.do(a.run) }, sign(a.icon)) }))
    if (!c.servers.length) { this.list.replaceChildren(h('div', { class: 'xnote' }, '등록한 서버가 없습니다. Tomcat 설치 폴더를 골라 서버를 만드세요.', h('button', { class: 'button slim', onclick: () => this.need.newServer() }, '새 서버…'))); return }
    this.list.replaceChildren(...c.servers.flatMap(s => {
      const pick = (e: MouseEvent) => { c.choose(s); this.list.focus({ preventScroll: true }); this.menu(s, { x: e.clientX, y: e.clientY }, () => this.need.openEditor(s)) }
      const home = c.homeOf(s)
      const row = h('div', { class: s.id === c.chosen ? 'sv-row on' : 'sv-row', role: 'treeitem', 'aria-selected': String(s.id === c.chosen), 'aria-expanded': String(s.open), 'data-server': s.id, title: `${runtimeName(home)} · ${s.home}`, oncontextmenu: (e: MouseEvent) => { e.preventDefault(); c.choose(s); this.menu(s, { x: e.clientX, y: e.clientY }) } },
        h('button', { class: 'sv-twist', tabindex: '-1', 'aria-label': `${s.name} 모듈 접고 펼치기`, onclick: (e: Event) => { e.stopPropagation(); c.edit(s, { open: !s.open }) } }, twist(s.open)),
        h('button', { class: 'sv-name', tabindex: '-1', 'aria-haspopup': 'menu', onclick: pick }, sign('server', 16), h('span', { class: 'name' }, s.name), h('span', { class: 'side' }, c.label(s))))
      const mods = !s.open ? [] : s.modules.length ? s.modules.map(m => h('div', { class: 'sv-row sv-mod', role: 'treeitem', title: `${m.webapp}\n경로: ${m.path}` }, sign('module'), h('span', { class: 'name' }, m.name), h('span', { class: 'side' }, `[${c.sync(s)}]`))) : [h('div', { class: 'sv-row sv-mod side' }, '올린 프로젝트가 없습니다. 메뉴의 Add and Remove…에서 고르세요.')]
      const stage = c.stage(s), why = c.failed.get(s.id)
      const note = stage ? [h('div', { class: 'sv-row sv-mod side', role: 'status' }, `${stage}…`)] : why ? [h('div', { class: 'sv-failed', role: 'alert' }, why)] : []
      return [row, ...note, ...mods]
    }))
  }
}

/** The Properties view for the chosen server. */
export class PropertiesView implements Panel {
  readonly id = 'properties'
  readonly title = 'Properties'
  readonly el = h('div', { class: 'view sv-view' })
  constructor(private control: Control) { control.watch.add(() => this.draw()); this.draw() }
  shown() { this.draw() }
  private draw() {
    const c = this.control, s = c.server
    if (!s) { this.el.replaceChildren(h('div', { class: 'xnote' }, 'Servers 탭에서 서버를 고르면 속성이 나옵니다.')); return }
    const conf = c.configs.get(s.id), rows: [string, string][] = [['name', s.name], ['hostname', s.host], ['runtime', runtimeName(c.homeOf(s))], ['runtime path', s.home], ['state', c.label(s)], ['configuration path', conf?.dir ?? ''], ['server path', conf?.base ?? ''], ['ports', conf?.ports.map(p => `${p.name} ${p.port}`).join(', ') ?? ''], ['modules', s.modules.map(m => `${m.path} (${m.name})`).join(', ')]]
    this.el.replaceChildren(h('div', { class: 'ltable' }, h('table', null, h('thead', null, h('tr', null, h('th', null, 'Property'), h('th', null, 'Value'))), h('tbody', null, ...rows.map(([k, v]) => h('tr', null, h('td', null, k), h('td', null, v)))))))
  }
}
