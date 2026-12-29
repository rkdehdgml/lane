import './find.css'
import './dbpage.css'
import type { EditorView } from '@codemirror/view'
import { h } from './dom'
import { fileIcon, icon } from './icons'
import { Calm, Latest, OLD } from './latest'
import { base } from './paths'
import type { Ask } from './tools'
import { errorText } from './types'

interface Field { column: string; type: string; key: boolean; java: string; label: string; input: string; required: boolean }
interface Choice { id: string; label: string; /** why it cannot be taken */ why?: string }
interface Start { table: string; note: string; pack: string; entity: string; style: string; styles: Choice[]; inputs: Choice[]; fields: Field[]; encoding: string }
export interface Made { path: string; note: string; text: string; exists: boolean }
interface Answer { problems: string[]; notes: string[]; files: Made[] }
/** A table to make code for: of the open connection, or out of a SQL file (`origin`). */
export interface CrudTable { name: string; schema: string; origin: string }
export interface CrudNeeds {
  ask: Ask
  root(): string
  show(parent: HTMLElement, name: string, text: string): Promise<EditorView>
  /** Writes new files; gives how many. A file that is there already must not be touched. */
  write(files: Made[], encoding: string): Promise<number>
  tell(text: string): void
  /** The other tables to choose from. */
  tables?: CrudTable[]
  /** Back to the editor. */
  close?(): void
  /** For files that are there already: their text, both versions side by side, and the new text in place of the old. */
  read?(path: string): Promise<string>
  compare?(parent: HTMLElement, path: string, old: string, text: string): EditorView | Promise<EditorView>
  replace?(files: { path: string; text: string }[]): Promise<number>
}
type Mode = 'compare' | 'skip' | 'over'
const STEPS = ['1. 테이블과 컬럼', '2. 만들 파일', '3. 코드 미리 보기']

/** List, input screen, service, mapper and SQL for one table, in three steps. Nothing is written before Finish. */
export class CrudPage {
  private title = h('h1', null, '테이블로 코드 만들기')
  private nav = h('nav', { class: 'gnav', 'aria-label': '단계' })
  private says = h('div', { class: 'csays' })
  private body = h('div', { class: 'gform' }, h('p', { class: 'side' }, '프로젝트와 테이블을 읽는 중…'))
  private back = h('button', { class: 'button', onclick: () => this.turnTo(this.comparing ? 2 : this.step - 1) }, '< Back')
  private next = h('button', { class: 'button main', onclick: () => this.turnTo(this.step + 1) }, 'Next >')
  private finish = h('button', { class: 'button main finish', onclick: () => void this.write() }, 'Finish')
  private count = h('span', { class: 'side' })
  readonly el: HTMLElement
  private step = 1
  private s: Start | null = null
  private paging = true
  private search = true
  private mode: Mode
  private got: Answer | null = null
  private off = new Set<string>()
  /** Existing files a person has seen side by side and wants replaced. */
  private swap = new Set<string>()
  private comparing = false
  private writing = false
  private on = ''
  private view: EditorView | null = null
  private latest = new Latest()
  private plans = new Latest()
  private turn = 0
  private calm = new Calm(250, () => this.update())
  /** The project it was started for, whatever file comes to the front later. */
  private root: string
  constructor(private need: CrudNeeds, private table: CrudTable) {
    this.root = need.root()
    this.mode = this.modes[0]![0]
    this.el = h('div', { class: 'page cgen', role: 'dialog', 'aria-label': '테이블로 코드 만들기' },
      h('header', { class: 'gtop' }, h('div', null, this.title, h('p', null, '파일을 쓰기 전에 만들어질 코드를 모두 확인할 수 있습니다.')), need.close ? h('button', { class: 'plain', title: '닫기', 'aria-label': '닫기', onclick: () => need.close!() }, icon('close')) : null),
      h('div', { class: 'gmid cright' }, this.nav, h('div', { class: 'gpane' }, this.body, this.says)),
      h('footer', { class: 'gfoot' }, this.count, h('span', { class: 'gap' }), this.back, this.next, this.finish, need.close ? h('button', { class: 'button', onclick: () => need.close!() }, 'Cancel') : null))
    this.frame()
    void this.plan()
  }
  private get modes(): [Mode, string][] { const n = this.need; return [...n.read && n.compare && n.replace ? [['compare', '비교 화면 열기'] as [Mode, string]] : [], ['skip', '건너뛰기'], ...n.replace ? [['over', '덮어쓰기'] as [Mode, string]] : []] }
  /** Reads a table; settings for the one before mean nothing here. */
  private async plan() {
    const t = this.table
    this.s = null; this.got = null; this.latest.cancel(); this.off.clear(); this.swap.clear()
    this.frame()
    try {
      const s = await this.plans.run(() => this.need.ask<Start>('crudPlan', { root: this.root, table: t.name, schema: t.schema, origin: t.origin }))
      if (s === OLD) return
      this.s = s
      this.title.textContent = `${s.table} 테이블로 코드 만들기`
      this.draw()
      await this.update()
    } catch (e) { this.clear(); this.says.replaceChildren(h('p', { class: 'red' }, errorText(e))); this.body.replaceChildren(this.tablePick()) }
  }
  private turnTo(n: number) { this.step = Math.max(1, Math.min(3, n)); this.comparing = false; this.draw() }
  private clear() { this.turn++; this.view?.destroy(); this.view = null }
  /** What stands around the step: its name on the left and the buttons below. */
  private frame() {
    this.nav.replaceChildren(...STEPS.map((name, i) => h('button', { class: i + 1 === this.step ? 'on' : '', 'aria-current': i + 1 === this.step ? 'step' : null, onclick: () => this.turnTo(i + 1) }, name)))
    this.back.disabled = this.step === 1
    this.next.hidden = this.step === 3; this.finish.hidden = this.step !== 3
    const n = this.fresh.length + this.old.length
    this.finish.disabled = this.writing || !n || this.comparing && !this.fresh.length && !this.swap.size
    this.count.textContent = this.got && !this.got.problems.length ? `새 파일 ${this.fresh.length}개${this.old.length ? `, 이미 있는 파일 ${this.old.length}개 ${this.mode === 'over' ? '덮어쓰기' : '비교'}` : ''}` : ''
  }
  private draw() {
    if (!this.s) { this.frame(); return }
    this.clear()
    if (this.comparing) this.drawCompare(); else if (this.step === 1) this.drawTable(); else if (this.step === 2) this.drawFiles(); else void this.drawCode()
    this.frame()
  }
  private pickOne(label: string, all: Choice[], value: string, set: (v: string) => void) { const e = h('select', { class: 'field', 'aria-label': label, onchange: () => set(e.value) }, ...all.map(c => h('option', { value: c.id, selected: c.id === value, disabled: !!c.why }, c.why ? `${c.label} (${c.why})` : c.label))); return e }
  private line(label: string, field: HTMLElement) { return h('label', { class: 'gline2' }, h('span', null, label), field) }

  // ---- 1: table and columns
  private tablePick() {
    const all = this.need.tables?.length ? this.need.tables : [this.table], many = new Set(all.map(t => t.schema)).size > 1, same = (a: CrudTable, b: CrudTable) => a.name === b.name && a.schema === b.schema && a.origin === b.origin
    const twice = (t: CrudTable) => all.filter(o => o.name === t.name && o.schema === t.schema).length > 1
    return this.line('테이블', this.pickOne('테이블', all.map((t, i) => ({ id: String(i), label: (many && t.schema ? t.schema + '.' : '') + t.name + (t.origin && twice(t) ? ` (${base(t.origin)})` : '') })), String(all.findIndex(t => same(t, this.table))), v => { this.table = all[Number(v)]!; void this.plan() }))
  }
  private drawTable() {
    const s = this.s!, poke = () => { this.latest.cancel(); this.got = null; this.frame(); this.calm.poke() }
    const text = (label: string, value: string, set: (v: string) => void) => { const e = h('input', { type: 'text', class: 'field', 'aria-label': label, value, spellcheck: 'false', oninput: () => { set(e.value); poke() } }); return e }
    const tick = (label: string, value: boolean, set: (v: boolean) => void) => { const e = h('input', { type: 'checkbox', 'aria-label': label, checked: value, onchange: () => { set(e.checked); poke() } }); return e }
    const check = (label: string, value: boolean, set: (v: boolean) => void) => h('label', { class: 'check' }, tick(label, value, set), label)
    this.body.replaceChildren(this.tablePick(), this.line('코드 형식', this.pickOne('코드 형식', s.styles, s.style, v => { s.style = v; poke() })), this.line('패키지', text('패키지', s.pack, v => { s.pack = v })), this.line('클래스 이름', text('클래스 이름', s.entity, v => { s.entity = v })),
      h('table', { class: 'gtable gcols' }, h('thead', null, h('tr', null, ...['컬럼', 'Java 필드', '화면 이름', '입력 방식', '필수'].map(t => h('th', null, t)))),
        h('tbody', null, ...s.fields.map(f => h('tr', null, h('td', { title: f.type }, f.column, f.key ? h('span', { class: 'kind' }, ' PK') : null), h('td', null, text(`${f.column} Java 필드`, f.java, v => { f.java = v })), h('td', null, text(`${f.column} 화면 이름`, f.label, v => { f.label = v })), h('td', null, this.pickOne(`${f.column} 입력 방식`, s.inputs, f.input, v => { f.input = v; poke() })), h('td', null, tick(`${f.column} 필수`, f.required, v => { f.required = v })))))),
      check('페이지 이동 포함', this.paging, v => { this.paging = v }), check('이름과 아이디 검색 포함', this.search, v => { this.search = v }))
  }
  private async update() {
    const s = this.s
    if (!s) return
    try {
      const got = await this.latest.run(() => this.need.ask<Answer>('crudMake', { root: this.root, style: s.style, pack: s.pack, entity: s.entity, paging: this.paging, search: this.search, fields: s.fields }))
      if (got === OLD || this.s !== s) return
      this.got = got
      this.swap.clear()
      this.says.replaceChildren(...got.problems.map(p => h('p', { class: 'red' }, p)), ...got.notes.map(p => h('p', null, p)))
      if (!got.files.some(f => f.path === this.on)) this.on = got.files[0]?.path ?? ''
    } catch (e) { this.got = null; this.says.replaceChildren(h('p', { class: 'red' }, errorText(e))) }
    // The fields of the first step keep what is being typed.
    if (this.step === 1) this.frame(); else { this.comparing = false; this.draw() }
  }

  // ---- 2: files
  private get files() { return this.got?.files ?? [] }
  private get fresh() { return this.files.filter(f => !f.exists && !this.off.has(f.path)) }
  /** Files that are there already and are not left alone. */
  private get old() { return this.mode === 'skip' ? [] : this.files.filter(f => f.exists && !this.off.has(f.path)) }
  private missing() { return h('p', { class: 'side' }, this.got ? '위의 문제를 고치면 만들 파일이 나옵니다. 1단계에서 고치세요.' : '코드를 만드는 중…') }
  private drawFiles() {
    const box = (f: Made) => { const skip = f.exists && this.mode === 'skip', t = h('input', { type: 'checkbox', 'aria-label': `${base(f.path)} 만들기`, checked: !skip && !this.off.has(f.path), disabled: skip, onchange: () => { if (t.checked) this.off.delete(f.path); else this.off.add(f.path); this.frame() } }); return h('label', { class: 'gfile', title: f.path }, t, h('span', null, h('span', { class: 'name' }, base(f.path)), h('span', { class: 'side' }, [f.note, f.exists && '이미 있음'].filter(Boolean).join(', ')))) }
    const hint: Record<Mode, string> = { compare: 'Finish를 누르면 이미 있는 파일을 새 코드와 나란히 보고, 바꿀 파일을 고릅니다.', skip: '이미 있는 파일은 그대로 둡니다.', over: '이미 있는 파일의 내용이 새 코드로 바뀝니다. 되돌리려면 형상관리나 백업이 필요합니다.' }
    this.body.replaceChildren(h('h2', null, '만들 파일 선택'), this.files.length ? h('div', { class: 'gfiles' }, ...this.files.map(box)) : this.missing(),
      this.line('같은 파일이 있으면', this.pickOne('같은 파일이 있으면', this.modes.map(([id, label]) => ({ id, label })), this.mode, v => { this.mode = v as Mode; this.draw() })), h('p', { class: this.mode === 'over' ? 'red' : 'side' }, hint[this.mode]))
  }

  // ---- 3: code
  private async drawCode() {
    const f = this.files.find(f => f.path === this.on), turn = this.turn, paper = h('div', { class: 'paper gcode' })
    if (!f) { this.body.replaceChildren(this.missing()); return }
    const say = !f.exists ? '새 파일이며 기존 코드는 바꾸지 않습니다.' : this.mode === 'over' ? '이미 있는 파일입니다. Finish를 누르면 이 코드로 바뀝니다.' : this.mode === 'compare' ? '이미 있는 파일입니다. Finish를 누르면 지금 내용과 비교합니다.' : '이미 있는 파일이라 건너뜁니다.'
    this.body.replaceChildren(h('div', { class: 'ghead2' }, h('h2', null, base(f.path)), h('span', { class: 'gap' }), this.pickOne('볼 파일', this.files.map(x => ({ id: x.path, label: base(x.path) + (this.off.has(x.path) || x.exists && this.mode === 'skip' ? ' (만들지 않음)' : '') })), f.path, v => { this.on = v; this.draw() })),
      h('span', { class: 'side' }, f.path), paper, h('p', { class: f.exists && this.mode === 'over' ? 'red' : 'side' }, say))
    try { const v = await this.need.show(paper, f.path, f.text); if (turn === this.turn) this.view = v; else v.destroy() } catch (e) { if (turn === this.turn) paper.replaceChildren(h('p', { class: 'red' }, errorText(e))) }
  }

  // ---- files that are there already
  private full(path: string) { return `${this.root}\\${path.replace(/\//g, '\\')}` }
  private drawCompare() {
    const old = this.old
    if (!old.some(f => f.path === this.on)) this.on = old[0]!.path
    const f = old.find(f => f.path === this.on)!, turn = this.turn, paper = h('div', { class: 'paper gcode' })
    const row = (x: Made) => { const t = h('input', { type: 'checkbox', 'aria-label': `${base(x.path)} 바꾸기`, checked: this.swap.has(x.path), onchange: () => { if (t.checked) this.swap.add(x.path); else this.swap.delete(x.path); this.frame() } }); return h('div', { class: x === f ? 'xrow on' : 'xrow', title: x.path, onclick: (e: Event) => { if (e.target !== t) { this.on = x.path; this.draw() } } }, t, fileIcon(x.path), h('span', { class: 'name' }, base(x.path))) }
    this.body.replaceChildren(h('h2', null, '이미 있는 파일 비교'), h('p', { class: 'side' }, '새 코드로 바꿀 파일만 표시하고 Finish를 누르세요. 표시하지 않은 파일은 그대로 둡니다.'), h('div', { class: 'golds' }, ...old.map(row)), paper)
    void (async () => {
      try { const now = await this.need.read!(this.full(f.path)); if (turn !== this.turn) return; const v = await this.need.compare!(paper, f.path, now, f.text); if (turn === this.turn) this.view = v; else v.destroy() } catch (e) { if (turn === this.turn) paper.replaceChildren(h('p', { class: 'red' }, errorText(e))) }
    })()
  }
  private async write() {
    if (this.writing || !this.s) return
    if (this.mode === 'compare' && this.old.length && !this.comparing) { this.comparing = true; this.draw(); return }
    const fresh = this.fresh, over = this.mode === 'over' ? this.old : this.mode === 'compare' ? this.old.filter(f => this.swap.has(f.path)) : []
    this.writing = true
    this.frame()
    try {
      const n = fresh.length ? await this.need.write(fresh, this.s.encoding) : 0, m = over.length ? await this.need.replace!(over.map(f => ({ path: this.full(f.path), text: f.text }))) : 0
      this.need.tell([n && `파일 ${n}개를 만들었습니다.`, m && `파일 ${m}개를 바꿨습니다.`].filter(Boolean).join(' '))
      this.writing = false
      if (this.need.close) this.need.close(); else await this.update()
    } catch (e) {
      // Some files may be there now; the list says which.
      this.writing = false
      this.need.tell(errorText(e))
      await this.update()
    }
  }
  dispose() { this.latest.cancel(); this.plans.cancel(); this.calm.stop(); this.clear() }
}
