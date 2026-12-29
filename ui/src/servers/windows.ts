import { josa } from '../josa'
import { h } from '../dom'
import { base, below, key } from '../paths'
import { type Jdk, errorText } from '../types'
import type { Control } from './control'
import type { TomcatHome, WebModule } from './host'
import { freshServer, LEAST, type Module, runtimeChoices, runtimeName, type Server, supports, TYPES, typeName, unlike, usualName } from './model'
import { type Button, choice, field, openFrame, sign, tick, twist } from './parts'

export interface WindowNeeds {
  control: Control
  fail(e: unknown): void
  pickFolder(): Promise<string>
  /** Brings the Servers view to the front. */
  showServers(): void
  /** The file in the editor. */
  active(): string
  /** The page of the settings with all Tomcats. */
  runtimes?(): void
}
interface Draft { line: string; host: string; name: string; /** the name was written by hand */ own: boolean; home: string; filter: string; apache: boolean; basic: boolean; /** a Tomcat named on the way; it is put on the list with the server, not before */ fresh?: Typed & { t: TomcatHome }; /** what stood in the window for it */ typed?: Typed; modules?: Module[] }
interface Typed { dir: string; name: string; /** the name was written by hand */ own: boolean; jre: string }
const DRAFT = freshServer('draft', 'draft', '')
const FIRST = '첫 단계입니다.'
const filterBox = (run: (t: string) => void) => { const i = h('input', { type: 'text', class: 'field', placeholder: 'type filter text', 'aria-label': 'type filter text', spellcheck: 'false', autocomplete: 'off', oninput: () => run(i.value.trim().toLowerCase()) }); return i }
const leaf = (icon: Element, text: string, side: string, on: boolean, pick: () => void, twice?: () => void) => h('button', { class: on ? 'sv-leaf on' : 'sv-leaf', role: 'option', 'aria-selected': String(on), onclick: pick, ondblclick: twice }, icon, h('span', { class: 'name' }, text), h('span', { class: 'side' }, side))
const branch = (text: string, open: boolean, flip: () => void) => h('button', { class: 'sv-leaf sv-branch', 'aria-expanded': String(open), onclick: flip }, twist(open), sign('folder'), h('span', { class: 'name' }, text))

/** The windows Run On Server, New Server, New Server Runtime Environment, and Add and Remove. */
export class Windows {
  constructor(private need: WindowNeeds) {}

  /** `then` runs with the new server; without it the Servers view is shown. `back` leads to the window before, `was` is what had been chosen here. */
  newServer(then?: (s: Server) => unknown, back?: () => void, was?: Draft, /** straight to the window for its Tomcat */ again = false) {
    const { control: c } = this.need
    const line = [...c.homes.values()][0]?.line ?? '10.1', of = (l: string) => [...c.homes.values(), ...now.fresh && !c.homes.has(key(now.fresh.t.home)) ? [{ ...now.fresh.t, name: now.fresh.name, jre: now.fresh.jre }] : []].filter(t => t.line === l)
    const now: Draft = was ? { ...was, filter: '' } : { line: TYPES.includes(line) ? line : '10.1', host: 'localhost', name: '', own: false, home: '', filter: '', apache: true, basic: false }, named = () => `Tomcat v${now.line} Server at ${now.host || 'localhost'}`
    const setLine = (l: string) => { now.line = l; if (!of(l).some(t => t.home === now.home)) now.home = of(l)[0]?.home ?? ''; if (!now.own) now.name = named(); draw() }
    const list = h('div', { class: 'sv-box', role: 'listbox', 'aria-label': '서버 종류' }), form = h('div', { class: 'sv-form' })
    const take = (t: TomcatHome) => { setLine(t.line); now.home = t.home; draw() }
    // Tomcat 8.5 is no longer made; it is listed for those who have it or look for it.
    const listed = () => { const f = now.filter; return TYPES.filter(l => f ? typeName(l).toLowerCase().includes(f) || 'apache'.includes(f) : l !== '8.5' || !!of(l).length || now.line === l) }
    /** What the filter hides is not what a person means by Finish. */
    const sift = (t: string) => { now.filter = t; const all = listed(); if (all.length && !all.includes(now.line)) setLine(all[0]!); else draw() }
    const draw = () => {
      const f = now.filter, types = listed()
      list.replaceChildren(...types.length ? [branch('Apache', now.apache || !!f, () => { now.apache = !now.apache; draw() }), ...now.apache || f ? types.map(l => leaf(sign('server', 16), typeName(l), '', l === now.line, () => setLine(l))) : []] : [],
        ...!f || 'basic'.includes(f) ? [branch('Basic', now.basic, () => { now.basic = !now.basic; draw() }), ...now.basic ? [h('div', { class: 'sv-why' }, 'HTTP Preview 같은 이클립스 전용 서버가 들어가는 묶음입니다. Lane에는 해당하는 서버가 없습니다.')] : []] : [])
      if (!list.childElementCount) list.append(h('div', { class: 'sv-why' }, '맞는 서버 종류가 없습니다.'))
      const homes = of(now.line)
      form.replaceChildren(
        field("Server's host name:", now.host, v => { now.host = v || 'localhost'; if (!now.own) { now.name = named(); draw() } }, { width: 178 }), field('Server name:', now.name, v => { now.own = !!v && v !== named(); now.name = v || named(); frame?.draw() }, { live: true, width: 178 }),
        choice('Server runtime environment:', runtimeChoices(homes), now.home, v => { now.home = v }, { width: 178, after: h('button', { class: 'button', onclick: () => this.runtime({ line: now.line, then: take }) }, 'Add…') }),
        h('div', { class: 'sv-links' }, homes.length ? null : h('span', { class: 'side sv-wrap' }, `등록된 Tomcat v${josa(now.line, '이')} 없습니다. Add…나 Next로 설치 폴더를 고르세요.`), this.need.runtimes ? h('button', { class: 'link', onclick: () => this.need.runtimes!() }, 'Configure runtime environments…') : null))
      frame?.draw()
    }
    const none = () => listed().length ? '' : '맞는 서버 종류가 없습니다.', off = () => none() || (now.home ? '' : 'Tomcat 설치 폴더를 먼저 고르세요. Next를 누르면 고를 수 있습니다.')
    const make = async (modules: Module[] = []) => {
      const f = now.fresh, s = await c.add(now.name || named(), now.host, now.home, modules)
      if (f && key(f.t.home) === key(now.home)) await c.setHome(f.t, { name: f.name, jre: f.jre })
      return s
    }
    const shut = () => { c.watch.delete(seen); frame.close() }
    const end = async (s: Server) => { shut(); if (then) await then(s); else this.need.showServers() }
    let frame!: ReturnType<typeof openFrame>
    const leave = () => { shut(); back?.() }
    // The list of Tomcats can change in the settings while this window is open.
    const list0 = () => JSON.stringify([...c.homes.values()]); let had = list0()
    const seen = () => { if (list0() === had) return; had = list0(); if (!of(now.line).some(t => t.home === now.home)) now.home = of(now.line)[0]?.home ?? ''; draw() }
    c.watch.add(seen)
    /** `step`: the window for the Tomcat was on the way, so Back leads there. */
    const next = (step = false) => { shut(); this.addRemove(null, { draft: { name: now.name || named(), home: now.home }, modules: now.modules, finish: async (modules, close) => { const s = await make(modules); close(); if (then) await then(s); else this.need.showServers() }, back: modules => { now.modules = modules; this.newServer(then, back, now, step) } }) }
    const askHome = () => this.runtime({ line: now.line, typed: now.typed, step: typed => { now.typed = typed; if (!now.fresh) return; if (key(now.home) === key(now.fresh.t.home)) now.home = ''; now.fresh = undefined; draw() }, take: (t, typed) => { now.fresh = { ...typed, t }; now.typed = typed; take(t); next(true) } })
    const forth: Button = { text: 'Next >', off: none, run: () => { if (now.home) next(); else askHome() } }
    frame = openFrame({ title: 'Define a New Server', note: 'Choose the type of server to create', width: 700, height: 700, leave, fail: e => this.need.fail(e),
      body: h('div', { class: 'sv-body' }, h('span', null, 'Select the server type:'), filterBox(sift), list, h('span', { class: 'side sv-wrap' }, 'Publishes and runs J2EE, Java EE, and Jakarta EE Web projects and server configurations to a local Tomcat server.'), form),
      buttons: [{ text: '< Back', off: () => back ? '' : FIRST, run: leave },
        forth, { text: 'Finish', main: true, off, run: async () => end(await make(now.modules)) }, { text: 'Cancel', run: leave }], enter: forth })
    setLine(now.line)
    if (again) askHome()
  }

  /** The window for one Tomcat: its name, its folder and the Java that runs it. `was` is the folder of the one to change; With `step` it stands on the way to a new server of the type `line`: nothing is kept here, `take` gets it, and `step` what was written so far when somebody goes back. */
  runtime(p: { was?: string; line?: string; typed?: Typed; step?: (typed: Typed) => void; take?: (t: TomcatHome, typed: Typed) => unknown; then?: (t: TomcatHome) => unknown }) {
    const { control: c } = this.need, about = p.was ? c.need.saved.about[key(p.was)] : undefined, was = p.was ? c.homes.get(key(p.was)) : undefined, missing = p.was && !was ? c.lost.get(key(p.was)) : undefined, mine = (t: TomcatHome) => !!p.was && key(t.home) === key(p.was), names = () => [...c.homes.values()].filter(t => !mine(t)).map(runtimeName)
    let dir = p.typed?.dir ?? p.was ?? '', found: TomcatHome | undefined = was, why = missing?.why ?? '', name = p.typed?.name || (was ? runtimeName(was) : about?.name || unlike(usualName({ line: p.line ?? '' }), names())), own = p.typed?.own ?? !!about?.name, jre = p.typed?.jre ?? about?.jre ?? '', all: Jdk[] | null = null, turn = 0, wait: ReturnType<typeof setTimeout> | undefined, gone = false
    const says = h('div', { class: 'sv-wrap', role: 'status' }), java = h('div'), least = () => LEAST[found?.line ?? ''] ?? 0, chosen = () => all?.find(j => key(j.path) === key(jre))
    const wrong = () => {
      if (!dir) return 'Tomcat 설치 폴더를 고르세요. bin과 lib이 들어 있는 폴더입니다.'
      if (why) return why
      if (!found) return '폴더를 살펴보는 중입니다…'
      if (!TYPES.includes(found.line)) return `이 버전은 서버로 만들 수 없습니다: Tomcat ${found.version || '(알 수 없음)'}`
      if (p.step && found.line !== p.line) return `고른 서버 종류는 Tomcat v${p.line}인데 이 폴더는 v${found.line}입니다. 다른 폴더를 고르거나 < Back으로 서버 종류를 바꾸세요.`
      const same = c.homes.get(key(found.home))
      if (same && !mine(same)) return `이미 등록한 폴더입니다: ${runtimeName(same)}`
      const bad = c.wrongName(name, p.was)
      if (bad) return bad
      if (jre && !all) return 'JDK를 찾는 중입니다…'
      if (jre && !chosen()) return `JDK가 아닙니다: ${jre}`
      return jre && chosen()!.version < least() ? `Tomcat ${found.version}에는 Java ${least()} 이상이 필요합니다. 고른 것은 JDK ${chosen()!.version}입니다.` : ''
    }
    const draw = () => { const bad = wrong(); says.className = bad && dir && (why || found) ? 'sv-wrap red' : 'sv-wrap side'; says.textContent = bad || `Apache Tomcat ${found!.version}`; frame?.draw() }
    const look = async () => {
      const at = ++turn
      found = undefined; why = ''; draw()
      if (!dir) return
      if (!/^([a-z]:[\\/]|[\\/]{2})/i.test(dir)) { why = 'C:\\로 시작하는 전체 경로를 적으세요.'; draw(); return }
      try { const t = await c.lookAt(dir); if (at !== turn || gone) return; found = t; if (!own) { name = unlike(usualName(t), names()); title.value = name } } catch (e) { if (at !== turn || gone) return; why = errorText(e) }
      draw()
    }
    const setDir = (v: string, now = false) => { const d = v.trim().replace(/^"+|"+$/g, '').trim().replace(/(?<=[^:\\/])[\\/]+$/, ''); if (d === dir && !(now && wait)) return; dir = d; clearTimeout(wait); wait = undefined; if (now) void look(); else { turn++; found = undefined; why = ''; draw(); wait = setTimeout(() => { wait = undefined; void look() }, 300) } }
    const drawJava = () => java.replaceChildren(choice('JRE:', [{ value: '', text: 'Workbench default JRE (프로젝트의 JDK)' }, ...(all ?? []).map(j => ({ value: j.path, text: `JDK ${j.version}  ${j.path}` })), ...jre && !chosen() ? [{ value: jre, text: jre }] : []], jre, v => { jre = v; draw() },
      { width: 178, after: h('button', { class: 'button', onclick: () => void (async () => { const at = await this.need.pickFolder(); if (!at || gone) return; const l = await c.jdks(at); if (!l.some(j => key(j.path) === key(at))) throw new Error(`JDK 폴더가 아닙니다: ${at}\nbin\\javac.exe가 들어 있는 폴더를 고르세요.`); all = l; jre = l.find(j => key(j.path) === key(at))!.path; drawJava(); draw() })().catch(e => this.need.fail(e)) }, 'Add…') }))
    const nameRow = field('Name:', name, v => { name = v; own = !!v; draw() }, { live: true, width: 178 }), title = nameRow.querySelector('input')!
    const dirRow = field('Tomcat installation directory:', dir, v => setDir(v), { live: true, width: 178, hint: 'C:\\apache-tomcat-10.1', after: h('button', { class: 'button', onclick: () => void (async () => { const at = await this.need.pickFolder(); if (!at || gone) return; at0.value = at; setDir(at, true) })().catch(e => this.need.fail(e)) }, 'Browse…') }), at0 = dirRow.querySelector('input')!
    const typed = (): Typed => ({ dir, name, own, jre }), shut = () => { gone = true; clearTimeout(wait); frame.close() }, leave = () => { shut(); p.step?.(typed()) }
    const finish = async () => { const t = found!; if (p.take) { shut(); await p.take(t, typed()); return } if (p.was && key(p.was) !== key(t.home) && !await c.mayMove(c.users(p.was).map(u => u.s), t.home)) return; const kept = await c.setHome(t, { name, jre }, p.was); leave(); await p.then?.(kept) }
    let frame!: ReturnType<typeof openFrame>
    frame = openFrame({ title: p.was ? 'Edit Server Runtime Environment' : 'New Server Runtime Environment', head: 'Tomcat Server', note: 'Specify the installation directory', width: 700, height: 440, leave, fail: e => this.need.fail(e),
      body: h('div', { class: 'sv-body' }, nameRow, dirRow, java, says),
      buttons: [...p.step ? [{ text: '< Back', run: leave }] : [], { text: p.step ? 'Next >' : 'Finish', main: true, off: wrong, run: finish }, { text: 'Cancel', run: leave }] })
    drawJava(); draw()
    if (p.typed?.dir) void look()
    void c.jdks(...jre ? [jre] : []).then(l => { all = l }, () => { all = [] }).then(() => { if (!gone) { drawJava(); draw() } })
    return frame
  }

  /** Which projects a server has. `flow` when this is a step on the way to a new server or to running a project. */
  addRemove(s: Server | null, flow?: { draft?: { name: string; home: string }; first?: WebModule | null; modules?: Module[]; finish(modules: Module[], close: () => void): Promise<unknown>; back(modules: Module[]): void }) {
    const { control: c } = this.need
    /** Where it lies, when its name does not say it: the project if several are open, and the folder in it. */
    const place = (r: Row) => { const root = c.rootFor(r.dir), rel = root ? below(root, r.dir) : ''; return [c.roots.length > 1 && root && base(root) !== r.name ? base(root) : '', rel === r.name ? '' : rel].filter(Boolean).join('\\') }
    type Row = { name: string; dir: string; m: WebModule | Module }
    const row = (m: WebModule | Module): Row => ({ name: m.name, dir: m.dir, m })
    const right: Row[] = (s?.modules ?? flow?.modules ?? []).map(row), left: Row[] = c.modules.filter(m => !right.some(r => r.dir === m.dir)).map(row)
    const move = (from: Row[], to: Row[], all: Row[]) => { for (const r of all) { const i = from.indexOf(r); if (i >= 0) { from.splice(i, 1); to.push(r) } } }
    if (flow?.first) move(left, right, left.filter(r => r.dir === flow.first!.dir))
    let on: Row | null = left[0] ?? right[0] ?? null, now = true
    const a = h('div', { class: 'sv-box', role: 'listbox', 'aria-label': 'Available' }), b = h('div', { class: 'sv-box', role: 'listbox', 'aria-label': 'Configured' })
    const draw = () => {
      const rows = (all: Row[], other: () => void) => all.map(r => leaf(sign('module'), r.name, place(r), r === on, () => { on = r; draw() }, () => { on = r; other(); draw() }))
      a.replaceChildren(...left.length ? rows(left, () => move(left, right, [on!])) : [h('div', { class: 'sv-why' }, c.modules.length ? '' : '열린 프로젝트에서 웹 프로젝트(WEB-INF가 있는 폴더)를 찾지 못했습니다.')])
      b.replaceChildren(...rows(right, () => move(right, left, [on!])))
      put.disabled = !on || !left.includes(on); away.disabled = !on || !right.includes(on); putAll.disabled = !left.length; awayAll.disabled = !right.length
    }
    const step = (text: string, run: () => void) => h('button', { class: 'button', onclick: () => { run(); draw() } }, text)
    const put = step('Add >', () => { if (on) move(left, right, [on]) }), away = step('< Remove', () => { if (on) move(right, left, [on]) }), putAll = step('Add All >>', () => move(left, right, [...left])), awayAll = step('<< Remove All', () => move(right, left, [...right]))
    const leave = () => { frame.close(); if (!flow) this.need.showServers() }
    const picked = () => {
      const at: Server = s ?? { ...DRAFT, home: flow?.draft?.home ?? '' }, modules: Module[] = []
      for (const r of right) modules.push('path' in r.m ? r.m : c.module(r.m, { ...at, modules }))
      return modules
    }
    const finish = async () => {
      const modules = picked()
      if (flow) { await flow.finish(modules, () => frame.close()); return }
      frame.close()
      if (s) { this.need.showServers(); await c.place(s, modules, now) }
    }
    const buttons: Button[] = [{ text: '< Back', off: () => flow ? '' : FIRST, run: () => { const modules = picked(); frame.close(); flow!.back(modules) } }, { text: 'Finish', main: true, run: finish }, { text: 'Cancel', run: leave }]
    const frame = openFrame({ title: 'Add and Remove', note: 'Modify the resources that are configured on the server', width: 700, height: 560, leave, fail: e => this.need.fail(e), buttons,
      body: h('div', { class: 'sv-body' }, h('span', null, 'Move resources to the right to configure them on the server'), h('div', { class: 'sv-two' }, h('div', null, h('span', null, 'Available:'), a),
        h('div', { class: 'sv-steps' }, put, away, putAll, awayAll), h('div', null, h('span', null, 'Configured:'), b)),
        tick('If server is started, publish changes immediately', !flow, v => { now = v }, flow ? '서버를 시작할 때 게시합니다.' : '')) })
    draw()
  }

  /** `go` starts the server; the project that stands in the editor is put on it when it is not yet. */
  runOnServer(go: (s: Server) => Promise<unknown>) {
    const { control: c } = this.need, module = c.moduleFor(this.need.active())
    if (!module) throw new Error('서버에서 실행할 웹 프로젝트가 없습니다. WEB-INF가 있는 웹 폴더(src/main/webapp, WebContent 등)가 있는 프로젝트를 여세요.')
    let how: 'old' | 'new' = c.servers.length ? 'old' : 'new', filter = '', open = true, always = false, on: Server | null = c.servers.find(s => s.modules.some(m => m.dir === module.dir)) ?? c.server ?? c.servers[0] ?? null
    const pane = h('div', { class: 'sv-pane' }), list = h('div', { class: 'sv-box', role: 'listbox', 'aria-label': '서버' }), says = h('span', { class: 'sv-wrap' })
    const start = async (s: Server, modules?: Module[]) => {
      frame.close()
      if (always) c.setAlways(s.id)
      if (modules) await c.place(s, modules, false)
      else if (!s.modules.some(m => m.dir === module.dir)) await c.place(s, [...s.modules, c.module(module, s)], false)
      this.need.showServers()
      await go(s)
    }
    const drawList = () => {
      const shown = c.servers.filter(s => !filter || s.name.toLowerCase().includes(filter)), hosts = [...new Set(shown.map(s => s.host))], t = on && c.homeOf(on)
      list.replaceChildren(...hosts.length ? hosts.flatMap(host => [branch(host, open, () => { open = !open; drawList() }), ...open ? shown.filter(s => s.host === host).map(s => leaf(sign('server', 16), s.name, c.state(s), s === on, () => { on = s; drawList() }, () => { on = s; void start(s).catch(e => this.need.fail(e)) })) : []]) : [h('div', { class: 'sv-why' }, c.servers.length ? '맞는 서버가 없습니다.' : '등록한 서버가 없습니다. "Manually define a new server"를 고르세요.')])
      says.textContent = t ? supports(t) : on ? `Tomcat 폴더를 찾지 못했습니다: ${on.home}` : ''
      frame?.draw()
    }
    const draw = () => {
      pane.replaceChildren(...how === 'old' ? [h('span', null, 'Select the server that you want to use:'), filterBox(t => { filter = t; drawList() }), list, says]
        : [h('span', null, `새 서버를 정의한 뒤 이 프로젝트(${module.name})를 실행합니다.`), h('button', { class: 'button main', onclick: () => { frame.close(); this.newServer(s => start(s), () => this.runOnServer(go)) } }, '서버 종류 고르기')])
      drawList()
    }
    const way = (v: 'old' | 'new', text: string) => h('label', { class: 'check' }, h('input', { type: 'radio', name: 'sv-how', checked: how === v, onchange: () => { how = v; draw() } }), text)
    const off = () => how === 'new' ? '서버 종류를 먼저 고르세요.' : on ? '' : '서버를 고르세요.', leave = () => frame.close()
    let frame!: ReturnType<typeof openFrame>
    frame = openFrame({ title: 'Run On Server', note: 'Select which server to use', width: 700, height: 700, leave, fail: e => this.need.fail(e),
      body: h('div', { class: 'sv-body' }, h('span', null, 'How do you want to select the server?'), way('old', 'Choose an existing server'), way('new', 'Manually define a new server'), pane, tick('Always use this server when running this project', false, v => { always = v })),
      buttons: [{ text: '< Back', off: () => FIRST, run: () => undefined }, { text: 'Next >', off, run: () => { const s = on!; frame.close(); this.addRemove(s, { first: module, finish: (m, close) => { close(); return start(s, m) }, back: () => this.runOnServer(go) }) } }, { text: 'Finish', main: true, off, run: () => start(on!) }, { text: 'Cancel', run: leave }] })
    draw()
  }
}
