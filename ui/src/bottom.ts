import { h } from './dom'
import { icon, tabIcon } from './icons'
import { dots } from './popup'

/** One part of the lower panel. */
export interface Panel { id: string; title: string; el: HTMLElement; /** each time it comes into sight or changes its size */ shown?(): void; /** its size changed; without this, shown() is told */ resized?(): void; /** false keeps it open */ close?(): boolean | Promise<boolean>; /** seen only while it is among the few */ apart?: boolean }

export class Bottom {
  readonly all: Panel[] = []
  on: Panel | null = null
  /** hears which tab a person or the program put to the front */
  picked: (p: Panel) => void = () => undefined
  private few: readonly string[] | null = null
  private tabs = h('div', { class: 'btabs', role: 'tablist', 'aria-label': '아래 패널' })
  private body = h('div', { class: 'bbody' })
  readonly grip = h('div', { class: 'hsplit', role: 'separator', 'aria-orientation': 'horizontal', 'aria-label': '아래 패널 높이', tabindex: '0', hidden: true })
  readonly host = h('section', { class: 'panel bottom', 'aria-label': '아래 패널', hidden: true })
  constructor(private high: { get(): number; set(px: number): void; shown(on: boolean): void }, extra: HTMLElement[]) {
    this.host.append(h('div', { class: 'bhead' }, this.tabs, h('span', { class: 'gap' }), ...extra, dots('아래 패널 메뉴', () => [...this.all.filter(p => this.seen(p) || p === this.on).map(p => ({ text: p.title, icon: tabIcon(p.id), off: p === this.on, value: () => this.show(p) })), { text: '아래 패널 숨기기', side: 'Alt+0', cut: true, value: () => this.hide() }])), this.body)
    const set = (px: number) => { const up = this.host.parentElement?.clientHeight || 900; this.high.set(Math.round(Math.max(100, Math.min(px, up - 160)))); this.size() }
    this.grip.addEventListener('pointerdown', e => {
      if (e.button !== 0) return
      e.preventDefault()
      const from = e.clientY + this.host.offsetHeight, move = (m: PointerEvent) => set(from - m.clientY)
      this.grip.setPointerCapture(e.pointerId)
      this.grip.classList.add('on')
      this.grip.addEventListener('pointermove', move)
      this.grip.addEventListener('lostpointercapture', () => { this.grip.removeEventListener('pointermove', move); this.grip.classList.remove('on') }, { once: true })
    })
    this.grip.addEventListener('keydown', e => { const by = e.key === 'ArrowUp' ? 16 : e.key === 'ArrowDown' ? -16 : 0; if (by) { e.preventDefault(); set(this.high.get() + by) } })
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (this.host.hidden) return; if (this.on?.resized) this.on.resized(); else this.on?.shown?.() }).observe(this.body)
  }
  private size() { this.host.style.height = this.high.get() + 'px' }
  get visible() { return !this.host.hidden }
  /** Adds a panel or finds the one with its id; brings it to the front unless `quiet`. */
  open(p: Panel, quiet = false) {
    const old = this.all.findIndex(q => q.id === p.id)
    if (old < 0) this.all.push(p); else this.all[old] = p
    if (quiet && this.on) { this.draw(); return }
    this.on = p
    this.picked(p)
    if (!quiet) this.show(); else this.draw()
  }
  /** Puts a tab at the end without bringing it to the front. */
  add(p: Panel) { if (!this.all.includes(p)) this.all.push(p); this.on ??= p; this.draw() }
  show(p?: Panel) { if (p) { this.on = p; this.picked(p) } this.high.shown(true); if (!this.on) this.on = this.all[0] ?? null; if (!this.on) return; this.host.hidden = this.grip.hidden = false; this.size(); this.draw(); this.on.shown?.() }
  /** Only these tabs are to be seen, besides one that is opened by itself; null for all. */
  only(few: readonly string[] | null) {
    if (few === this.few) return
    this.few = few
    if (this.on && !this.seen(this.on)) this.on = this.all.find(p => this.seen(p)) ?? null
    this.size(); this.draw(); if (this.visible) this.on?.shown?.()
  }
  private seen(p: Panel) { return this.few ? this.few.includes(p.id) : !p.apart }
  hide() { this.high.shown(false); this.away() }
  private away() { this.host.hidden = this.grip.hidden = true }
  async close(p: Panel) {
    if (p.close && !await p.close()) return
    const i = this.all.indexOf(p)
    if (i < 0) return
    this.all.splice(i, 1)
    if (this.on === p) this.on = this.all[i] ?? this.all[i - 1] ?? null
    if (this.on) { this.draw(); this.on.shown?.() } else { this.draw(); this.away() }
  }
  /** In the order of `few` where there is one. */
  private shownTabs() { const all = this.all.filter(p => p === this.on || this.seen(p)), few = this.few; return few ? all.sort((a, b) => (few.indexOf(a.id) + 1 || 99) - (few.indexOf(b.id) + 1 || 99)) : all }
  draw() {
    this.tabs.replaceChildren(...this.shownTabs().map(p => {
      const x = p.close ? h('button', { class: 'x', title: '닫기', 'aria-label': `${p.title} 닫기`, tabindex: '-1', onclick: () => void this.close(p) }, icon('close', 11)) : null
      return h('div', { class: p === this.on ? 'btab on' : 'btab', role: 'tab', 'aria-selected': String(p === this.on), onmousedown: (e: MouseEvent) => { if (e.button === 0 && !x?.contains(e.target as Node)) { e.preventDefault(); this.on = p; this.picked(p); this.draw(); p.shown?.() } } }, tabIcon(p.id), h('span', null, p.title), x)
    }))
    if (this.body.firstChild !== (this.on?.el ?? null)) this.body.replaceChildren(...this.on ? [this.on.el] : [])
  }
}
