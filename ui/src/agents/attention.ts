import { h } from '../dom'
import { icon } from '../icons'
import type { IconName } from '../icons'

export interface Item { sign: Element | IconName; title: string; text: string; button: string; run(): void; ide?: boolean }
/** The list of everything that waits for a person. It leads there and decides nothing itself. */
export class Attention {
  private list = h('div')
  private title = h('h1')
  readonly el = h('section', { class: 'ag-attention', role: 'dialog', 'aria-label': '확인 필요', tabindex: '-1', hidden: true }, h('header', null, this.title, h('span', { class: 'gap' }), h('button', { class: 'ag-link', onclick: () => this.close() }, '닫기')), this.list,
    h('p', { class: 'dim' }, '여기서는 바로 승인하지 않습니다. 내용을 본 뒤 그 세션에서 결정합니다.'))
  private count = h('span', { class: 'ag-count' })
  readonly button = h('button', { class: 'tool text', 'aria-haspopup': 'dialog', onclick: () => this.el.hidden ? this.open() : this.close() }, icon('bell'), '확인', this.count)
  constructor(private items: () => Item[]) {
    this.el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); this.close(); this.button.focus() } })
    document.addEventListener('pointerdown', e => { if (!this.el.hidden && e.target instanceof Node && !this.el.contains(e.target) && !this.button.contains(e.target)) this.close() })
  }
  open() { const r = this.button.getBoundingClientRect(); this.el.style.top = `${Math.round(r.bottom + 6)}px`; this.el.style.right = `${Math.max(8, Math.round(window.innerWidth - r.right))}px`; if (!this.el.isConnected) document.body.append(this.el); this.el.hidden = false; this.draw(); this.el.focus() }
  close() { this.el.hidden = true }
  draw() {
    const all = this.items(), n = all.length
    this.count.textContent = n ? String(n) : ''; this.count.hidden = !n
    this.button.title = n ? `확인할 것 ${n}개` : '확인할 것이 없습니다'
    if (this.el.hidden) return
    this.title.textContent = `확인 필요 ${n}`
    const row = (i: Item) => h('div', { class: 'ag-item' }, i.sign instanceof Element ? i.sign : icon(i.sign, 20), h('span', { class: 'texts' }, h('b', null, i.title), h('span', { class: 'dim' }, i.text)), h('button', { class: 'button', onclick: () => { this.close(); i.run() } }, i.button))
    const own = all.filter(i => !i.ide), ide = all.filter(i => i.ide)
    this.list.replaceChildren(...n ? [...own.map(row), ...ide.length ? [h('hr'), h('h2', null, 'IDE 알림'), ...ide.map(row)] : []] : [h('p', { class: 'ag-empty' }, '지금 확인할 것이 없습니다.')])
  }
}
