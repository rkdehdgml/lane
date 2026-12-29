import type { Panel } from './bottom'
import { h } from './dom'
import { icon } from './icons'

/** Several things under one tab of the lower panel: the runs under Console, the shells under Terminal. */
export class Group implements Panel {
  readonly all: Panel[] = []
  on: Panel | null = null
  /** hears that a person closed the last one */
  emptied: () => void = () => undefined
  private strip = h('div', { class: 'gtabs', role: 'tablist' })
  private body = h('div', { class: 'gbody' })
  private empty: HTMLElement
  readonly el: HTMLElement
  constructor(readonly id: string, readonly title: string, empty: string, private first: (() => unknown) | null = null, add: HTMLElement | null = null) {
    this.strip.setAttribute('aria-label', title)
    this.empty = h('div', { class: 'gempty' }, empty)
    this.el = h('div', { class: 'view group' }, h('div', { class: 'ghead' }, this.strip, add), this.empty, this.body)
    this.draw()
  }
  shown() { if (!this.all.length) this.first?.(); this.on?.shown?.() }
  /** A change of size asks for nothing to be started. */
  resized() { this.on?.shown?.() }
  open(p: Panel) { const i = this.all.findIndex(q => q.id === p.id); if (i < 0) this.all.push(p); else this.all[i] = p; this.on = p; this.draw(); if (this.el.isConnected) p.shown?.() }
  async drop(p: Panel) {
    if (p.close && !await p.close()) return
    const i = this.all.indexOf(p)
    if (i < 0) return
    this.all.splice(i, 1)
    if (this.on === p) this.on = this.all[i] ?? this.all[i - 1] ?? null
    this.draw(); this.on?.shown?.()
    if (!this.all.length) this.emptied()
  }
  /** Takes everything out without asking; the owner has ended it. */
  clear() { this.all.length = 0; this.on = null; this.draw() }
  draw() {
    this.empty.hidden = !!this.all.length
    this.el.classList.toggle('one', this.all.length === 1)
    this.body.hidden = !this.all.length
    this.strip.replaceChildren(...this.all.map(p => h('div', { class: p === this.on ? 'gtab on' : 'gtab', role: 'tab', 'aria-selected': String(p === this.on), tabindex: '0', onclick: () => { this.on = p; this.draw(); p.shown?.() }, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') { this.on = p; this.draw(); p.shown?.() } } },
      h('span', null, p.title), h('button', { class: 'x', title: '닫기', 'aria-label': `${p.title} 닫기`, tabindex: '-1', onclick: (e: Event) => { e.stopPropagation(); void this.drop(p) } }, icon('close', 11)))))
    if (this.body.firstChild !== (this.on?.el ?? null)) this.body.replaceChildren(...this.on ? [this.on.el] : [])
  }
}
