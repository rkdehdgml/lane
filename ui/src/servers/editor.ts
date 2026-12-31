import { h } from '../dom'
import { tell } from '../layers'
import type { Page } from '../pages'
import type { Control } from './control'
import type { Location, TomcatHome } from './host'
import { type Auto, type Module, runtimeChoices, type Server, unlike } from './model'
import { choice, field, openFrame, radios, sign, tick } from './parts'

export interface EditorNeeds {
  control: Control
  fail(e: unknown): void
  pickFolder(): Promise<string>
  openFile(path: string): void
  addRemove(s: Server): void
  launchConfig(s: Server): void
  /** The window for a Tomcat: a new one, or the one in the folder `was`. */
  runtime(p: { was?: string; line?: string; then?: (t: TomcatHome) => unknown }): void
}
/** The settings of one server, in two parts like in Eclipse. Every change is kept at once. */
export class ServerPage implements Page {
  readonly id: string
  title: string
  readonly icon = () => sign('server', 15)
  private body = h('div', { class: 'sv-editor' })
  private tabs = h('div', { class: 'sv-tabs', role: 'tablist' })
  readonly el = h('div', { class: 'page' }, this.body, this.tabs)
  private on: Module | null = null
  private seen = ''
  private look = () => this.fresh()
  constructor(private need: EditorNeeds, readonly server: Server, private tab: 'overview' | 'modules' = 'overview') {
    this.id = 'server:' + server.id; this.title = server.name
    need.control.watch.add(this.look)
    this.draw()
  }
  shown() { void this.need.control.look(this.server).then(() => this.draw(), e => this.need.fail(e)) }
  closed() { this.need.control.watch.delete(this.look) }
  open(tab: 'overview' | 'modules') { this.tab = tab; this.draw() }
  /** Draws anew only when something shown here changed, so that nobody loses the field they write in. */
  private fresh() { this.title = this.server.name; if (this.what() !== this.seen) this.draw() }
  private what() { const { control: c } = this.need, { open: _, synced: __, ...s } = this.server; return JSON.stringify([this.tab, s, c.configs.get(s.id), [...c.homes.values()], c.live(this.server)]) }
  private set(change: Partial<Server>) { this.need.control.edit(this.server, change) }
  private do(run: () => unknown) { void (async () => { try { await run() } catch (e) { this.need.fail(e); this.draw() } })() }

  private draw() {
    const at = this.body.scrollTop, name = document.activeElement?.getAttribute('aria-label'), had = this.body.contains(document.activeElement)
    this.seen = this.what()
    this.body.replaceChildren(...this.tab === 'overview' ? this.overview() : this.modules())
    this.tabs.replaceChildren(...([['overview', 'Overview'], ['modules', 'Modules']] as const).map(([k, t]) => h('button', { class: k === this.tab ? 'vtab on' : 'vtab', role: 'tab', 'aria-selected': String(k === this.tab), onclick: () => this.open(k) }, t)))
    this.body.scrollTop = at
    if (had && name) this.body.querySelector<HTMLElement>(`[aria-label="${CSS.escape(name)}"]`)?.focus({ preventScroll: true })
  }
  private overview() {
    const s = this.server, c = this.need.control, conf = c.configs.get(s.id), home = c.homeOf(s), live = c.live(s)
    const part = (title: string, note: string, ...kids: (Node | null)[]) => h('section', null, h('h3', null, title), note ? h('p', null, note) : null, h('div', { class: 'sv-form' }, ...kids))
    const seconds = (label: string, k: 'interval' | 'start' | 'stop', least: number) => field(label, String(s[k]), v => { const n = /^\d{1,4}$/.test(v) ? Number(v) : NaN; if (n >= least && n <= 3600) this.set({ [k]: n }); else { tell(`${least}에서 3600 사이의 숫자를 적으세요.`); this.draw() } }, { width: 212 })
    const folder = (label: string, k: 'config' | 'custom', value: string, off = '') => field(label, value, v => this.set({ [k]: v }), { off, after: h('button', { class: 'button', disabled: !!off, onclick: () => this.do(async () => { const at = await this.need.pickFolder(); if (at) this.set({ [k]: at }) }) }, 'Browse…') })
    const file = (name: string) => h('button', { class: 'link', disabled: !conf, onclick: () => this.need.openFile(`${conf!.dir}\\${name}`) }, name + ' 열기')
    const place = async (location: Location) => {
      if (location === 'install' && !await c.need.ask('Tomcat 설치 폴더를 쓸까요?', `${s.home}\n\n이 Tomcat의 conf\\server.xml을 Lane의 설정으로 바꿉니다. 원래 파일은 server.xml.lane-backup으로 남깁니다. 이 Tomcat을 다른 데서도 쓴다면 권하지 않습니다.`, '설치 폴더 사용')) { this.draw(); return }
      this.set({ location })
    }
    const move = async (to: string) => { if (await c.mayMove([s], to)) this.set({ home: to }); else this.draw() }
    const noSecurity = home && home.major >= 11 ? 'Tomcat 11부터 보안 관리자가 없습니다.' : ''
    return [h('h2', null, 'Overview'), live ? h('div', { class: 'sv-says' }, '바꾸면 바로 저장됩니다. 서버가 실행 중이므로 포트, 위치, 실행 환경은 다시 시작할 때 반영됩니다.') : '', h('div', { class: 'sv-cols' }, h('div', null,
      part('General Information', 'Specify the host name and other common settings.',
        field('Server name:', s.name, v => { if (v) this.set({ name: unlike(v, c.servers.filter(o => o !== s).map(o => o.name)) }); this.draw() }), field('Host name:', s.host, v => { if (/^[\w.:-]*$/.test(v)) this.set({ host: v || 'localhost' }); else { tell('호스트 이름에 쓸 수 없는 글자가 있습니다.'); this.draw() } }, { hint: 'localhost' }),
        choice('Runtime Environment:', runtimeChoices([...c.homes.values()]), home?.home ?? '', v => this.do(() => move(v)), { after: h('button', { class: 'button', onclick: () => this.need.runtime({ line: home?.line, then: t => this.do(() => move(t.home)) }) }, 'Add…') }),
        folder('Configuration path:', 'config', s.config || conf?.dir || ''), h('div', { class: 'sv-links' }, h('button', { class: 'link', onclick: () => this.need.launchConfig(s) }, 'Open launch configuration'), h('button', { class: 'link', disabled: !s.home, onclick: () => this.need.runtime({ was: s.home }) }, 'Edit runtime environment'), file('server.xml'), file('context.xml'))),
      part('Server Locations', 'Specify the server path (i.e. catalina.base) and deploy path.',
        ...radios<Location>(`loc-${s.id}`, [['metadata', 'Use workspace metadata (does not modify Tomcat installation)'], ['install', 'Use Tomcat installation (takes control of Tomcat installation)'], ['custom', 'Use custom location (does not modify Tomcat installation)']], s.location, v => this.do(() => place(v))),
        folder('Server path:', 'custom', s.location === 'custom' ? s.custom : conf?.base ?? '', s.location === 'custom' ? '' : '"Use custom location"을 고르면 바꿀 수 있습니다.'),
        field('Deploy path:', s.deploy, v => { if (/^[^\\/:*?"<>|]+([\\/][^\\/:*?"<>|]+)*$/.test(v) && !v.split(/[\\/]/).includes('..')) this.set({ deploy: v }); else { tell('서버 폴더 안의 폴더 이름을 적으세요.'); this.draw() } })),
      part('Server Options', 'Enter settings for the server.',
        tick('Serve modules without publishing', s.direct, v => this.set({ direct: v })), tick('Publish module contexts to separate XML files', s.separate, v => this.set({ separate: v })), tick('Modules auto reload by default', s.reload, v => this.set({ reload: v })),
        tick('Enable security', s.security && !noSecurity, v => this.set({ security: v }), noSecurity), tick('Enable Tomcat debug logging', s.debug, v => this.set({ debug: v }), '', 'Tomcat 자신의 시작, 컨텍스트, 세션 기록을 자세히(FINE) 남깁니다. 다시 시작할 때 반영됩니다.'))),
    h('div', null,
      part('Publishing', 'Modify settings for publishing.', ...radios<Auto>(`pub-${s.id}`, [['never', 'Never publish automatically'], ['change', 'Automatically publish when resources change'], ['build', 'Automatically publish after a build event']], s.auto, v => this.set({ auto: v })), seconds('Publishing interval (in seconds):', 'interval', 0),
        s.direct ? h('p', null, '"Serve modules without publishing"이 켜져 있어 파일을 복사하지 않습니다. 프로젝트의 화면 파일은 저장하면 바로 보입니다.') : null),
      part('Timeouts', 'Specify the time limit to complete server operations.', seconds('Start (in seconds):', 'start', 1), seconds('Stop (in seconds):', 'stop', 1)),
      part('Ports', 'Modify the server ports.', conf ? h('table', { class: 'sv-table' }, h('thead', null, h('tr', null, h('th', null, 'Port Name'), h('th', null, 'Port Number'))), h('tbody', null, ...conf.ports.map(p => {
        const e = h('input', { type: 'text', class: 'field sv-port', inputmode: 'numeric', 'aria-label': p.name + ' 포트', onchange: () => this.do(async () => { const t = e.value.trim(), n = Number(t); if (!/^-?\d{1,6}$/.test(t)) throw new Error('포트 번호를 숫자로 적으세요.'); await c.setPort(s, p.at, n); this.draw() }) })
        e.value = String(p.port)
        return h('tr', null, h('td', null, sign('server', 15), p.name, p.port === -1 ? h('span', { class: 'side' }, '-1은 끔') : null), h('td', null, e))
      }))) : h('p', null, 'server.xml을 읽지 못했습니다.')),
      part('MIME Mappings', '', h('p', null, conf ? `web.xml에 확장자 ${conf.mime}개가 등록되어 있습니다. 더하거나 고치려면 web.xml의 mime-mapping을 편집하세요.` : ''), h('div', { class: 'sv-links' }, file('web.xml')))))]
  }
  private modules() {
    const s = this.server
    if (this.on && !s.modules.includes(this.on)) this.on = null
    const button = (text: string, run: () => unknown, off = '') => h('button', { class: 'button', disabled: !!off, title: off, onclick: () => this.do(run) }, text), none = this.on ? '' : '표에서 모듈을 고르세요.'
    return [h('h2', null, 'Web Modules'), h('div', { class: 'sv-mods' }, h('table', { class: 'sv-table' }, h('thead', null, h('tr', null, ...['Path', 'Document Base', 'Module', 'Auto Reload'].map(t => h('th', null, t)))),
      h('tbody', null, ...s.modules.map(m => h('tr', { class: m === this.on ? 'on' : '', tabindex: '0', 'aria-selected': String(m === this.on), onclick: () => { this.on = m; this.draw() }, ondblclick: () => this.edit(m), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') this.edit(m); if (e.key === ' ') { e.preventDefault(); this.on = m; this.draw() } } }, h('td', null, m.path), h('td', { title: m.webapp }, m.webapp), h('td', null, sign('module'), m.name), h('td', null, m.reload ? 'Enabled' : 'Disabled'))),
        ...s.modules.length ? [] : [h('tr', null, h('td', { colspan: 4, class: 'side' }, '올린 모듈이 없습니다. Add Web Module…에서 고르세요.'))])),
    h('div', { class: 'sv-steps' }, button('Add Web Module…', () => this.need.addRemove(s)), button('Add External Web Module…', () => this.external()), button('Edit…', () => this.edit(this.on!), none), button('Remove', () => { const gone = this.on; this.on = null; this.set({ modules: s.modules.filter(m => m !== gone) }); this.draw() }, none)))]
  }
  /** As in Eclipse: any folder, named or looked for in the window itself. */
  private external() { this.form('Add External Web Module', { name: '', dir: '', webapp: '', java: false, path: '', reload: this.server.reload, external: true }, true) }
  private edit(m: Module) { this.form('Edit Web Module', m, false) }
  private form(title: string, m: Module, fresh: boolean) {
    const s = this.server, c = this.need.control, now = { base: m.webapp, path: m.path, reload: m.reload, own: !fresh }
    const pathOf = () => '/' + now.path.replace(/^\/+|\/+$/g, '')
    const wrong = () => { const p = pathOf(); return !/^\/[\p{L}\p{N}\-_.~]*$/u.test(p) || p.startsWith('/.') ? '경로에는 글자, 숫자, - _ . 만 쓸 수 있습니다.' : s.modules.some(o => o !== m && o.path.toLowerCase() === p.toLowerCase()) ? `다른 모듈이 쓰는 경로입니다: ${p}` : '' }
    const why = h('div', { class: 'red', role: 'alert' }), off = () => !now.base ? 'Document base 폴더를 고르세요.' : wrong()
    const show = () => { why.textContent = now.base ? wrong() : ''; f.draw() }
    const save = async () => {
      let next: Module = { ...m, path: pathOf(), reload: now.reload }
      if (m.external && now.base !== m.webapp) {
        const at = await c.need.server.module(now.base)
        if (s.modules.some(o => o !== m && o.webapp.toLowerCase() === at.webapp.toLowerCase())) throw new Error(`이미 올린 모듈입니다: ${at.webapp}`)
        next = { ...next, ...at }
      }
      f.close(); this.set({ modules: fresh ? [...s.modules, next] : s.modules.map(o => o === m ? next : o) }); this.on = next; this.draw()
    }
    /** The path follows the name of the folder until somebody writes one. */
    const setBase = (v: string) => { now.base = v.replace(/^"+|"+$/g, '').trim().replace(/(?<=[^:\\/])[\\/]+$/, ''); if (!now.own) { now.path = now.base ? c.module({ ...m, name: now.base.split(/[\\/]/).pop()! }, s).path : ''; path.value = now.path } show() }
    const browse = h('button', { class: 'button', onclick: () => void (async () => { const at = await this.need.pickFolder(); if (at) { base.value = at; setBase(at) } })().catch(e => this.need.fail(e)) }, 'Browse…')
    const baseRow = field('Document base:', m.webapp, setBase, m.external ? { live: true, hint: 'D:\\upload', after: browse } : { off: '프로젝트에서 정해지는 폴더입니다.' }), base = baseRow.querySelector('input')!
    const pathRow = field('Path:', m.path, v => { now.path = v; now.own = true; show() }, { live: true, hint: '/' }), path = pathRow.querySelector('input')!
    const f = openFrame({ title, note: fresh ? 'Document base 폴더를 복사하지 않고 그 자리에서 서비스합니다.' : m.name, width: 640, height: 350, leave: () => f.close(), fail: e => this.need.fail(e),
      body: h('div', { class: 'sv-body' }, baseRow, m.external ? null : h('div', { class: 'side sv-wrap' }, '프로젝트 모듈의 폴더는 이클립스처럼 프로젝트가 정합니다. 다른 폴더는 Add External Web Module…로 추가하세요.'), pathRow, tick('Auto reloading enabled', m.reload, v => { now.reload = v }), why),
      buttons: [{ text: 'OK', main: true, off, run: save }, { text: 'Cancel', run: () => f.close() }] })
  }
}
