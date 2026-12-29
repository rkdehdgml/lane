import { h, LongList } from './dom'
import { icon, warnIcon, infoIcon } from './icons'
import type { Spot } from './lists'
import { base, below } from './paths'
import type { Place } from './types'

/** The Problems view: one line for each problem, in the four columns of Eclipse. */
export class Problems {
  private info = h('div', { class: 'rinfo', role: 'status' })
  private box = h('div', { class: 'spots', role: 'listbox', tabindex: '0', 'aria-label': 'Problems' })
  readonly el = h('div', { class: 'view' }, this.info, h('div', { class: 'pcols', 'aria-hidden': 'true' }, ...['Description', 'Resource', 'Location', 'Type'].map(t => h('span', null, t))), this.box)
  private rows: Spot[] = []
  private at = -1
  private list = new LongList(this.box, 34, () => this.rows.length, i => this.row(i))
  constructor(private root: () => string, private go: (p: Place) => void) {
    this.box.addEventListener('click', e => { const i = this.list.at(e); if (i >= 0) { this.at = i; this.list.update(); this.take() } })
    this.box.addEventListener('keydown', e => {
      const move = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (move && this.rows[this.at + move]) { e.preventDefault(); this.at += move; this.list.into(this.at); this.list.update() }
      if (e.key === 'Enter') { e.preventDefault(); this.take() }
    })
  }
  get count() { return this.rows.length }
  set(rows: Spot[], text: string) { this.info.hidden = rows.length > 0; this.box.setAttribute('aria-label', `Problems, ${text}`); this.rows = [...rows].sort((a, b) => (a.level ?? 1) - (b.level ?? 1)); this.at = -1; this.info.textContent = text; this.list.update() }
  seen() { this.list.update() }
  focus() { this.box.focus({ preventScroll: true }) }
  private take() { const r = this.rows[this.at]; if (r) this.go({ path: r.path, line: r.line, col: r.col, ...r.endCol !== undefined && { endCol: r.endCol } }) }
  private row(i: number) {
    const r = this.rows[i]!, error = r.level === 1
    return h('div', { class: i === this.at ? 'line on' : 'line', role: 'option', 'aria-selected': String(i === this.at), title: `${r.text}\n${below(this.root(), r.path) || r.path}` },
      h('span', { class: 'what' }, h('span', { class: error ? 'red' : 'amber', title: error ? '오류' : r.level === 3 ? '할 일' : '경고' }, error ? icon('warn') : r.level === 3 ? infoIcon() : warnIcon()), h('span', { class: 'name' }, r.text)),
      h('span', { class: 'name' }, base(r.path)), h('span', null, `line ${r.line}`), h('span', { class: 'name' }, r.kind ?? (/\.java$/i.test(r.path) ? 'Java Problem' : 'Problem')))
  }
}
