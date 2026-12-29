import { h } from './dom'
import { icon, testIcon, warnIcon } from './icons'
import type { LinkReport, LinkRow } from './tools'

/** The table under a page and its mapper: which name of the page comes from where. */
export class LinkBox {
  private body = h('div', { class: 'linkbody' })
  private count = h('span', { class: 'side' })
  readonly el = h('section', { class: 'panel linkbox', 'aria-label': '연결 검사', hidden: true }, h('div', { class: 'phead' }, icon('link', 15), h('span', { class: 'name' }, '연결 검사'), this.count), this.body)
  rows: LinkRow[] = []
  on: LinkRow | null = null
  constructor(private picked: (r: LinkRow, go: boolean) => void) {}
  wait(text: string) { this.rows = []; this.on = null; this.count.textContent = ''; this.body.replaceChildren(h('div', { class: 'xnote' }, text)) }
  set(r: LinkReport) {
    const was = this.on?.name
    this.rows = r.rows
    this.on = r.rows.find(x => x.name === was) ?? r.rows.find(x => x.state === 'OK' && x.mapper) ?? null
    const n = (s: LinkRow['state']) => r.rows.filter(x => x.state === s).length
    this.count.textContent = r.rows.length ? [`연결됨 ${n('OK')}`, n('MISSING') && `없음 ${n('MISSING')}`, n('UNKNOWN') && `확인 불가 ${n('UNKNOWN')}`].filter(Boolean).join(', ') : ''
    this.draw(r.message)
    if (this.on) this.picked(this.on, false)
  }
  /** The line of a name the cursor is on. */
  at(find: (r: LinkRow) => boolean) { const r = this.rows.find(find); if (r && r !== this.on) { this.on = r; this.draw(); this.picked(r, false) } }
  private draw(message = '') {
    if (!this.rows.length) { this.body.replaceChildren(h('div', { class: 'xnote' }, message)); return }
    const top = this.body.scrollTop
    this.body.replaceChildren(h('table', null, h('thead', null, h('tr', null, ...[['JSP에서 쓰는 이름', 24], ['매퍼 결과', 24], ['DB 컬럼', 22], ['상태', 30]].map(([t, w]) => h('th', { scope: 'col', style: `width:${w}%` }, String(t))))),
      h('tbody', null, ...this.rows.map(r => { const go = () => { this.on = r; this.draw(); this.picked(r, true) }; return h('tr', { class: r === this.on ? 'on' : '', tabindex: '0', title: r.note, onclick: go, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') go() } }, h('td', null, r.name), h('td', null, r.result || (r.state === 'MISSING' ? '없음' : '')), h('td', null, r.column),
        h('td', { class: `link${r.state.toLowerCase()}` }, h('span', { class: 'fits' }, r.state === 'OK' ? testIcon(14) : warnIcon(14), r.state === 'OK' ? '연결됨' : r.note))) }))))
    this.body.scrollTop = top
  }
}
