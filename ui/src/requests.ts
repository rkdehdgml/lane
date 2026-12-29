import './find.css'
import { h, LongList } from './dom'
import { badge, icon, folderIcon } from './icons'
import { base, key } from './paths'
import { urls } from './searchall'
import { errorText, type Endpoint, type Host, type Place } from './types'

export interface RequestsNeeds {
  host: Pick<Host, 'endpoints'>
  root(): string
  /** All open projects; without it only the present one is read. */
  roots?(): string[]
  go(place: Place): void
  /** Puts the request into the editor. */
  send(e: Endpoint, root: string): void
}
type Row = { kind: 'project'; id: string; name: string; path: string } | { kind: 'type'; id: string; name: string; path: string } | { kind: 'url'; id: string; e: Endpoint; root: string }

/** Every request URL of the open projects by project and controller. A click puts the request into the editor, Enter opens the method that answers it. */
export class Requests {
  private input = h('input', { type: 'text', placeholder: 'URL이나 메서드로 거르기', 'aria-label': '요청 거르기', autocomplete: 'off', spellcheck: 'false', oninput: () => { this.at = -1; this.box.scrollTop = 0; this.filter() }, onkeydown: (e: KeyboardEvent) => this.press(e) })
  private info = h('div', { class: 'rinfo', role: 'status' })
  private box = h('div', { class: 'requests utree', role: 'tree', 'aria-label': 'URL 목록' })
  readonly parts = [h('label', { class: 'sift' }, icon('search', 14), this.input), this.info, this.box]
  private list = new LongList(this.box, 26, () => this.rows.length, i => this.row(i))
  private all: { root: string; points: Endpoint[] }[] = []
  private rows: Row[] = []
  private shut = new Set<string>()
  private at = -1
  private state = ''
  private turn = 0
  constructor(private need: RequestsNeeds) {
    this.box.addEventListener('click', e => {
      const target = e.target as Element, i = Number(target.closest<HTMLElement>('[data-i]')?.dataset.i ?? this.list.at(e)), r = this.rows[i]
      if (!r) return
      this.at = i
      if (r.kind !== 'url') { if (!this.shut.delete(r.id)) this.shut.add(r.id); this.filter(); return }
      this.list.update()
      if (target.closest('.rgo')) this.take(); else this.need.send(r.e, r.root)
    })
  }
  get count() { return this.all.reduce((n, p) => n + p.points.length, 0) }
  focus() { this.input.focus(); this.input.select() }
  reset() { this.turn++; this.all = []; this.at = -1; this.input.value = ''; this.state = ''; this.filter() }
  /** What is shown stays until the new answer is there. */
  async load() {
    const open = this.need.roots?.() ?? [], roots = open.length ? open : [this.need.root()].filter(Boolean), turn = ++this.turn, got: typeof this.all = []
    if (!roots.length) { this.all = []; this.state = '폴더를 열면 컨트롤러의 URL이 여기에 나옵니다.'; this.filter(); return }
    if (!this.count) { this.state = '요청 URL을 찾는 중…'; this.filter() }
    let wrong = ''
    for (const root of roots) {
      try { got.push({ root, points: await this.need.host.endpoints(root) }) } catch (e) { wrong = errorText(e) }
      if (turn !== this.turn) return
    }
    this.all = got.filter(p => p.points.length)
    this.state = wrong || (this.all.length ? '' : '컨트롤러에서 요청 URL을 찾지 못했습니다. 오른쪽에 직접 적어 보낼 수 있습니다.')
    this.filter()
  }
  private filter() {
    const text = this.input.value.trim(), rows: Row[] = []
    let n = 0
    for (const { root, points } of this.all) {
      const some = text ? urls(points, text, points.length) : points
      if (!some.length) continue
      n += some.length
      const project = `p:${key(root)}`, types = new Map<string, Row[]>()
      rows.push({ kind: 'project', id: project, name: base(root), path: root })
      for (const e of some) { const dot = e.label.lastIndexOf('.'), name = dot > 0 ? e.label.slice(0, dot) : e.label || base(e.path), k = `c:${key(e.path)}:${name}`; if (!types.has(k)) types.set(k, [{ kind: 'type', id: k, name, path: e.path }]); types.get(k)!.push({ kind: 'url', id: '', e, root }) }
      // While sifting everything that fits is to be seen.
      if (text || !this.shut.has(project)) for (const [k, all] of types) rows.push(...text || !this.shut.has(k) ? all : all.slice(0, 1))
    }
    this.rows = rows
    this.at = Math.min(this.at, rows.length - 1)
    if (this.at < 0 && text) this.at = rows.findIndex(r => r.kind === 'url')
    this.info.textContent = this.state || (n ? `${n.toLocaleString()}개` : '맞는 요청이 없습니다.')
    this.list.update()
  }
  /** Closes every project and controller, or opens them all. */
  fold(shut: boolean) { this.shut = new Set(shut ? this.all.flatMap(p => p.points.map(e => { const dot = e.label.lastIndexOf('.'); return `c:${key(e.path)}:${dot > 0 ? e.label.slice(0, dot) : e.label || base(e.path)}` })) : []); this.at = -1; this.filter() }
  /** Rows drawn while the panel was hidden have no height to go by. */
  seen() { this.list.update() }
  private row(i: number) {
    const r = this.rows[i]!, on = i === this.at
    if (r.kind !== 'url') {
      const open = !!this.input.value.trim() || !this.shut.has(r.id)
      return h('div', { class: `crow${on ? ' on' : ''}${r.kind === 'type' ? ' d1' : ''}`, role: 'treeitem', 'aria-expanded': String(open), 'data-i': i, title: r.path }, h('span', { class: open ? 'twist open' : 'twist' }, icon('chevron', 12)), r.kind === 'project' ? folderIcon() : badge('C', '#2F6FE4'), h('span', { class: 'name' }, r.name))
    }
    const verb = r.e.method || '모두'
    return h('div', { class: `req crow d2${on ? ' on' : ''}`, role: 'treeitem', 'aria-selected': String(on), 'data-i': i, title: `${r.e.method || '모든 방식'} ${r.e.url}\n${r.e.label}` },
      icon('link', 15), h('i', { class: 'verb' }, verb), h('b', null, r.e.url), h('button', { class: 'rgo', tabindex: '-1', title: '이 요청을 받는 코드로 이동', 'aria-label': '이 요청을 받는 코드로 이동' }, icon('code', 14)))
  }
  private press(e: KeyboardEvent) {
    if (e.isComposing) return
    const move = { ArrowDown: 1, ArrowUp: -1, PageDown: this.list.page, PageUp: -this.list.page }[e.key]
    if (move) {
      e.preventDefault()
      let to = Math.max(0, Math.min(this.rows.length - 1, this.at + move))
      while (this.rows[to] && this.rows[to]!.kind !== 'url') to += Math.sign(move)
      if (!this.rows[to]) return
      this.at = to
      this.list.into(to); this.list.update()
    } else if (e.key === 'Enter') { e.preventDefault(); this.take() }
  }
  private take() { const r = this.rows[this.at]; if (r?.kind === 'url') this.need.go({ path: r.e.path, line: r.e.line, col: 0 }) }
}
