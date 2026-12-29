import { h, LongList } from './dom'
import { fileIcon, icon } from './icons'
import type { Diagnostic } from './lsp'
import { base, below, folder } from './paths'
import type { Place } from './types'

export interface Spot { path: string; line: number; col: number; endCol?: number; text: string; mark?: [number, number]; level?: number; /** what the Type column of Problems says */ kind?: string }
type Row = { path: string; count: number } | Spot
/** Places grouped by file: problems, uses of a name. */
export class Spots {
  private info = h('div', { class: 'rinfo', role: 'status' })
  private box = h('div', { class: 'spots', role: 'listbox', tabindex: '0', 'aria-label': '찾은 곳' })
  readonly el = h('div', { class: 'view' }, this.info, this.box)
  private rows: Row[] = []
  private at = -1
  private list = new LongList(this.box, 26, () => this.rows.length, i => this.row(i))
  constructor(private root: () => string, private go: (p: Place) => void) {
    this.box.addEventListener('click', e => { const i = this.list.at(e); if (i >= 0) { this.at = i; this.list.update(); this.take() } })
    this.box.addEventListener('keydown', e => {
      const move = { ArrowDown: 1, ArrowUp: -1 }[e.key]
      if (move) { e.preventDefault(); let i = this.at + move; if (this.rows[i] && !('line' in this.rows[i]!)) i += move; if (this.rows[i]) { this.at = i; this.list.into(i); this.list.update() } }
      if (e.key === 'Enter') { e.preventDefault(); this.take() }
    })
  }
  set(spots: Spot[], text: string) {
    const groups = new Map<string, Spot[]>()
    for (const s of spots) groups.set(s.path, [...groups.get(s.path) ?? [], s])
    this.rows = [...groups].flatMap(([path, all]) => [{ path, count: all.length }, ...all])
    this.at = -1
    this.info.textContent = text
    this.list.update()
  }
  seen() { this.list.update() }
  focus() { this.box.focus({ preventScroll: true }) }
  private take() { const r = this.rows[this.at]; if (r && 'line' in r) this.go({ path: r.path, line: r.line, col: r.col, ...r.endCol !== undefined && { endCol: r.endCol } }) }
  private row(i: number) {
    const r = this.rows[i]!
    if (!('line' in r)) return h('div', { class: 'file', title: r.path }, fileIcon(r.path), h('span', { class: 'name' }, base(r.path)), h('span', { class: 'side' }, below(this.root(), folder(r.path))), h('span', { class: 'count' }, String(r.count)))
    return h('div', { class: i === this.at ? 'line on' : 'line', role: 'option', title: r.text }, r.level ? h('span', { class: r.level === 1 ? 'red' : 'amber' }, icon('warn', 14)) : null, h('span', { class: 'no' }, String(r.line)), h('span', { class: r.level ? 'name' : 'code' }, ...r.mark ? [r.text.slice(0, r.mark[0]), h('mark', null, r.text.slice(...r.mark)), r.text.slice(r.mark[1])] : [r.text]))
  }
}
export const problemSpots = (all: Map<string, Diagnostic[]>, name: (key: string) => string): Spot[] => [...all].sort((a, b) => a[0] < b[0] ? -1 : 1)
  .flatMap(([k, ds]) => ds.filter(d => (d.severity ?? 1) <= 2 && !d.tags?.includes(1)).sort((a, b) => (a.severity ?? 1) - (b.severity ?? 1) || a.range.start.line - b.range.start.line).map(d => ({ path: name(k), line: d.range.start.line + 1, col: d.range.start.character, text: d.message.replace(/\s+/g, ' '), level: d.severity ?? 1 })))
