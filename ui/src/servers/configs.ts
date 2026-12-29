import { josa } from '../josa'
import { h } from '../dom'
import { toUri } from '../lsp'
import { base, inside, key } from '../paths'
import { type Choice, type Runs, shell, words } from '../runs'
import type { Host } from '../types'
import type { Control } from './control'
import { type Config, FIELDS, type Kind, KINDS, newId, unlike } from './model'
import { badge, icon, serverIcon, testIcon } from '../icons'
import { choice, field, openFrame, sign, tick, twist } from './parts'
import { projectOf, type Tests } from './tests'

export interface ConfigNeeds {
  control: Control; runs: Runs; tests: Tests; host: Pick<Host, 'java'>
  root(): string; jdk(): string; settingsXml(): string
  fail(e: unknown): void
  pickFolder(): Promise<string>
  pickFile(title: string, ext: string): Promise<string>
  ask(title: string, text: string, yes: string): Promise<boolean>
  /** true: keep it, false: throw it away, null: stay here */
  keep?(title: string, text: string): Promise<boolean | null>
  save(): Promise<boolean>
  tell(text: string): void
}
const PICTURE: Record<Kind, Parameters<typeof sign>[0]> = { tomcat: 'server', java: 'code', junit: 'check', maven: 'cube', npm: 'terminal', program: 'command' }
const picture = (k: Kind) => k === 'tomcat' ? serverIcon() : k === 'java' ? badge('J', '#667085') : k === 'junit' ? testIcon() : icon(PICTURE[k] as Parameters<typeof icon>[0])
/** Named things to run, kept for each folder: the window Run Configurations, and how each kind starts. */
export class Configs {
  private shut = new Set<Kind>()
  constructor(private need: ConfigNeeds) {}
  private get all() { return this.need.control.allConfigs }
  private keep() { this.need.control.need.saved.write(); this.need.control.changed() }
  /** For the list in the top line. */
  choices(): Choice[] { return this.all.map(c => ({ id: 'config:' + c.id, title: c.name, side: KINDS.find(k => k[0] === c.kind)![1], debugs: ['tomcat', 'java', 'junit'].includes(c.kind), own: c.kind === 'tomcat' && !!this.need.control.servers.find(s => s.id === c.v.server)?.modules.some(m => inside(m.dir, this.need.root()) || inside(this.need.root(), m.dir)), run: d => this.run(c, d) })) }

  /** Why it cannot be started as it is written, or "". */
  wrong(c: Config) {
    const v = c.v, need = (k: string) => v[k] ? '' : `${josa(FIELDS[c.kind].find(f => f[0] === k)![1].replace(':', ''), '을')} 적으세요.`
    if (c.kind === 'tomcat') return this.need.control.servers.some(s => s.id === v.server) ? '' : '서버를 고르세요. 서버는 Servers 뷰에서 만듭니다.'
    return c.kind === 'java' ? need('main') : c.kind === 'junit' ? need('test') : c.kind === 'maven' ? need('dir') || need('goals') : c.kind === 'npm' ? need('dir') || need('command') : need('location')
  }
  async run(c: Config, debug = false) {
    const { runs, control, tests } = this.need, v = c.v, id = 'config:' + c.id, why = this.wrong(c)
    if (why) throw new Error(`${c.name}: ${why}`)
    if (c.kind === 'tomcat') {
      const s = control.servers.find(s => s.id === v.server)!
      // A server with nothing on it would only answer 404: the project comes with it.
      if (!s.modules.length) {
        if (!control.modules.length) await control.load()
        const m = control.moduleFor('')
        if (m && inside(this.need.root(), m.dir) || m && inside(m.dir, this.need.root())) { await control.place(s, [control.module(m, s)], false); this.need.tell(`${s.name}에 ${josa(m.name, '을')} 올렸습니다.`) }
      }
      return control.start(s, debug ? 'debug' : 'run')
    }
    if (c.kind === 'junit') {
      const [type = '', method = ''] = v.test!.split('#'), all = await runs.step('테스트를 찾는 중', () => tests.find()), dir = v.project ? v.project : '', hit = all.find(p => p.type === type.split('$')[0] && (!dir || inside(dir, p.path)))
      if (!hit) throw new Error(`${type} 테스트 클래스를 찾지 못했습니다. 패키지까지 적었는지 확인하세요.`)
      return tests.run([{ ...hit, type, method, kind: v.runner === 'JUnit 4' ? 4 : v.runner === 'JUnit 5' ? 5 : hit.kind }], debug)
    }
    await runs.single(id, () => this.begin(c, id, debug))
  }
  /** Java, Maven, npm and other programs. */
  private async begin(c: Config, id: string, debug: boolean) {
    const { runs, root } = this.need, v = c.v
    const again = () => this.run(c, debug)
    if (runs.busy) throw new Error(`${runs.busy}입니다. 끝난 뒤에 다시 누르세요.`)
    if (c.kind === 'java') {
      const m = runs.mains.find(m => m.name === v.main && (!v.project || inside(v.project, m.path)))
      if (!m) throw new Error(`${v.main} 클래스에서 main 메서드를 찾지 못했습니다. 패키지까지 적었는지 확인하세요.`)
      if (!await runs.free(id) || !await runs.build()) return
      const cp = await runs.step('프로젝트의 클래스 경로를 얻는 중', () => runs.classPath(toUri(m.path), /[\\/]src[\\/]test[\\/]/i.test(m.path) ? 'test' : 'runtime'))
      await runs.launch({ id, title: c.name, url: '', debug, again, exe: cp.jdk + '\\bin\\java.exe', dir: projectOf(m.path), classPath: cp.all, vm: ['-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-Dstderr.encoding=UTF-8', '-Dsun.stdout.encoding=UTF-8', '-Dsun.stderr.encoding=UTF-8', ...words(v.vm ?? '')], main: m.name, args: words(v.args ?? '') })
      return
    }
    if (!await runs.free(id) || !await this.need.save()) return
    if (c.kind === 'program') { await runs.start({ id, title: c.name, url: '', again }, shell([v.location!, ...words(v.args ?? '')], /\.(cmd|bat)$/i.test(v.location!), v.dir || root())); return }
    if (c.kind === 'npm') { const w = words(v.command!); if (/^(npm|npx|yarn|pnpm)$/i.test(w[0] ?? '')) w[0] += '.cmd'; await runs.start({ id, title: c.name, url: '', again }, shell(w, /\.(cmd|bat)$/i.test(w[0]!), v.dir!)); return }
    const mvn = runs.maven
    if (!mvn) throw new Error('mvn.cmd를 찾지 못했습니다. Debug 화면의 Maven 항목에서 위치를 고르거나 프로젝트에 mvnw.cmd를 두세요.')
    const { jdks } = await this.need.host.java.info(root(), this.need.jdk() ? [this.need.jdk()] : []), jdk = this.need.jdk() || jdks[0]?.path, xml = this.need.settingsXml()
    await runs.start({ id, title: c.name, url: '', again }, shell([mvn, ...xml ? ['-s', xml] : [], ...words(v.goals!)], true, v.dir!, { ...jdk && { JAVA_HOME: jdk }, MAVEN_OPTS: '-Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8' }))
  }
  /** A new one, with what is found in the folder as a first proposal. */
  private async fresh(kind: Kind): Promise<Config> {
    const { runs, control, tests, root } = this.need, name = (t: string) => unlike(t || '새 구성', this.all.map(c => c.name)), v = Object.fromEntries(FIELDS[kind].map(([k]) => [k, '']))
    let title = ''
    if (kind === 'tomcat') { const s = control.server ?? control.servers[0]; v.server = s?.id ?? ''; title = s?.name ?? '' }
    if (kind === 'java') { const m = runs.mains[0]; if (m) { v.main = m.name; v.project = projectOf(m.path); title = m.name.split('.').at(-1)! } }
    if (kind === 'junit') { const t = (await tests.find())[0]; if (t) { v.test = t.type; v.project = projectOf(t.path); v.runner = 'JUnit ' + t.kind; title = t.type.split('.').at(-1)! } }
    if (kind === 'maven') { v.dir = root(); v.goals = 'package'; title = base(root()) + ' package' }
    if (kind === 'npm') { v.dir = root(); v.command = runs.info?.scripts[0] ? 'npm run ' + runs.info.scripts[0] : ''; title = base(root()) + (runs.info?.scripts[0] ? ' ' + runs.info.scripts[0] : ' npm') }
    if (kind === 'program') v.dir = root()
    return { id: newId(), kind, name: name(title), v }
  }

  open(first?: string) {
    const { control, runs } = this.need, root = this.need.root()
    let made: Config | null = null, on: Config | null = this.all.find(c => c.id === first) ?? this.all.find(c => 'config:' + c.id === runs.picked) ?? this.all[0] ?? null, kind: Kind = on?.kind ?? 'tomcat', filter = '', draft = on && structuredClone(on), usual = false
    const isUsual = (c: Config | null) => !!c && runs.chosen === 'config:' + c.id
    const pick = (c: Config | null) => { on = c; draft = c && structuredClone(c); usual = isUsual(c); if (c) kind = c.kind }
    pick(on)
    const dirty = () => !!on && !!draft && (on === made || JSON.stringify(on) !== JSON.stringify(draft) || usual !== isUsual(on))
    const apply = () => {
      if (!on || !draft) return
      if (!draft.name.trim()) throw new Error('이름을 적으세요.')
      if (this.all.some(c => c !== on && c.name === draft!.name)) throw new Error('같은 이름의 구성이 있습니다.')
      Object.assign(on, structuredClone(draft)); if (on === made) made = null
      if (usual !== isUsual(on)) runs.pick(usual ? 'config:' + on.id : '')
      this.keep(); draw()
    }
    /** Something else is chosen: what was written here is not lost without a word. */
    const leaveIt = async () => { if (!dirty()) return true; const words = ['바꾼 내용을 저장할까요?', `${draft!.name}의 바꾼 내용이 저장되지 않았습니다.`] as const, yes = this.need.keep ? await this.need.keep(...words) : await this.need.ask(...words, '저장'); if (yes === null) return false; if (yes) { apply(); return true } if (on && on === made) forget(); else pick(on); return true }
    /** A new one nobody kept goes again. */
    const forget = () => { const c = made; made = null; if (!c) return; control.dropConfig(c); if (on === c) pick(this.all[0] ?? null); this.keep() }
    const go = (run: () => unknown) => () => void (async () => { try { await run() } catch (e) { this.need.fail(e) } })()
    const tree = h('div', { class: 'sv-tree', role: 'tree', 'aria-label': '실행 구성' }), form = h('div', { class: 'sv-pane sv-config' })
    const add = h('button', { class: 'tool small', title: '새 구성', 'aria-label': '새 구성', onclick: go(async () => { const want = kind; if (!await leaveIt()) return; const c = await this.fresh(want); control.here.configs.push(c); made = c; this.shut.delete(c.kind); pick(c); draw(); form.querySelector<HTMLInputElement>('input')?.select() }) }, sign('plus'))
    const drop = h('button', { class: 'tool small', title: '구성 지우기', 'aria-label': '구성 지우기', onclick: go(async () => {
      if (!on || !await this.need.ask('구성을 지울까요?', on.name, '지우기')) return
      if (on === made) made = null
      if (isUsual(on)) runs.pick('')
      const i = this.all.indexOf(on); control.dropConfig(on); pick(this.all[i] ?? this.all[i - 1] ?? null); this.keep(); draw()
    }) }, sign('close'))
    const search = h('input', { type: 'text', class: 'field', placeholder: 'type filter text', 'aria-label': 'type filter text', spellcheck: 'false', autocomplete: 'off', oninput: () => { filter = search.value.trim().toLowerCase(); drawTree() } })
    const drawTree = () => {
      drop.disabled = !on
      add.title = `새 구성 (${KINDS.find(k => k[0] === kind)![1]})`
      tree.replaceChildren(...KINDS.flatMap(([k, text]) => {
        const mine = this.all.filter(c => c.kind === k && (!filter || c.name.toLowerCase().includes(filter))), open = !this.shut.has(k) || !!filter
        if (filter && !mine.length) return []
        return [h('button', { class: k === kind && !on ? 'sv-leaf sv-branch on' : 'sv-leaf sv-branch', role: 'treeitem', 'aria-expanded': String(open), onclick: go(async () => { if (this.shut.has(k)) this.shut.delete(k); else this.shut.add(k); if (k !== kind || on) { if (!await leaveIt()) return; if (!this.all.some(c => c.kind === k)) { pick(null); kind = k; draw(); return } kind = k } drawTree() }) }, twist(open), picture(k), h('span', { class: 'name' }, text)),
          ...open ? mine.map(c => h('button', { class: c === on ? 'sv-leaf on' : 'sv-leaf', role: 'treeitem', 'aria-selected': String(c === on), title: c.name, onclick: go(async () => { if (c === on || !await leaveIt()) return; pick(c); draw() }), ondblclick: go(() => start(false)) }, picture(k), h('span', { class: 'name' }, c.name))) : []]
      }))
      if (!tree.childElementCount) tree.append(h('div', { class: 'sv-why' }, '맞는 구성이 없습니다.'))
    }
    const revert = h('button', { class: 'button', onclick: () => { pick(on); draw() } }, 'Revert'), store = h('button', { class: 'button', onclick: go(apply) }, 'Apply'), why = h('div', { class: 'sv-why', role: 'status' })
    const touch = () => { revert.disabled = store.disabled = !dirty(); why.textContent = draft ? this.wrong(draft) : ''; frame?.draw() }
    const drawForm = () => {
      if (!draft) { form.replaceChildren(h('div', { class: 'xnote' }, `${KINDS.find(k => k[0] === kind)![1]} 구성이 없습니다.`, h('button', { class: 'button', onclick: () => add.click() }, '새 구성 만들기'))); return }
      const d = draft, put = (k: string) => (v: string) => { d.v[k] = v; touch() }, dirs = new Set<string>([root, ...control.modules.map(m => m.dir), ...runs.mains.map(m => projectOf(m.path))])
      if (d.v.project) dirs.add(d.v.project)
      const browse = (k: string, file = false) => h('button', { class: 'button', onclick: go(async () => { const at = file ? await this.need.pickFile('프로그램 고르기', '*') : await this.need.pickFolder(); if (at) { d.v[k] = at; drawForm() } }) }, 'Browse…')
      form.replaceChildren(field('Name:', d.name, v => { d.name = v; touch() }, { live: true }), ...FIELDS[d.kind].map(([k, label, hint]) => {
        const v = d.v[k] ?? ''
        if (k === 'server') return choice(label, control.servers.map(s => ({ value: s.id, text: s.name })), v, put(k))
        if (k === 'project') return choice(label, [...dirs].filter((x, i, all) => all.findIndex(y => key(y) === key(x)) === i).map(x => ({ value: x, text: `${base(x)} (${x})` })), v || root, put(k))
        if (k === 'runner') return choice(label, [{ value: 'JUnit 5', text: 'JUnit 5' }, { value: 'JUnit 4', text: 'JUnit 4' }], v || 'JUnit 5', put(k))
        return field(label, v, put(k), { hint, live: true, after: k === 'dir' ? browse(k) : k === 'location' ? browse(k, true) : null })
      }), ...d.kind === 'tomcat' ? [h('p', null, '서버에 올릴 프로젝트는 Servers 뷰의 Add and Remove에서 고릅니다.')] : [],
      tick('이 프로젝트의 기본 실행으로 쓰기', usual, v => { usual = v; touch() }), why, h('div', { class: 'gap' }), h('div', { class: 'sv-right' }, revert, store))
      touch()
    }
    const draw = () => { drawTree(); drawForm(); frame?.draw() }
    const start = async (debug: boolean) => { apply(); const c = on!, bad = this.wrong(c); if (bad) throw new Error(bad); frame.close(); await this.run(c, debug) }
    const off = () => !draft ? '구성을 고르세요.' : this.wrong(draft)
    const close = async () => { if (await leaveIt()) frame.close() }
    let frame!: ReturnType<typeof openFrame>
    frame = openFrame({ title: 'Run Configurations', note: 'Create, manage, and run configurations', width: 1080, height: 720, leave: () => void close(), fail: e => this.need.fail(e),
      body: h('div', { class: 'sv-split' }, h('div', { class: 'sv-side' }, h('div', { class: 'sv-find' }, search, add, drop), tree), form),
      buttons: [{ text: 'Run', main: true, off, run: () => start(false) }, { text: 'Close', run: () => close() }] })
    draw()
  }
}
