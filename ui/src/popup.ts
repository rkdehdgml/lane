import { h } from './dom'
import { icon } from './icons'
import { openLayer } from './layers'

export interface Item<T> { text: string; side?: string; icon?: Element; value: T; off?: boolean; /** a line above it */ cut?: boolean }

/** The three dots at the right of a panel's head. */
export const dots = (label: string, items: () => Item<() => unknown>[]) => {
  const b = h('button', { class: 'tool small', title: label, 'aria-label': label, 'aria-haspopup': 'listbox', onclick: () => { const r = b.getBoundingClientRect(); void popup(label, items(), { x: r.right - 220, y: r.bottom + 4 }).then(f => f?.()) } }, icon('more', 15))
  return b
}

/** A small list at a place on screen; null when nothing was chosen. */
export function popup<T>(label: string, items: Item<T>[], at: { x: number; y: number }, head = ''): Promise<T | null> {
  return new Promise(done => {
    let on = items.findIndex(i => !i.off)
    const end = (v: T | null) => { close(); done(v) }
    const rows = items.map((it, i) => h('div', { class: it.cut ? 'pitem cut' : 'pitem', role: 'option', 'aria-disabled': String(!!it.off), onmousemove: () => { if (!it.off && on !== i) { on = i; draw() } }, onclick: () => { if (!it.off) end(it.value) } }, it.icon ?? null, h('span', { class: 'name' }, it.text), it.side && h('kbd', null, it.side)))
    const draw = () => rows.forEach((r, i) => { r.classList.toggle('on', i === on); r.setAttribute('aria-selected', String(i === on)); if (i === on) r.scrollIntoView?.({ block: 'nearest' }) })
    const box = h('div', { class: 'popup', role: 'listbox', 'aria-label': label, tabindex: '0' }, head ? h('div', { class: 'phead2' }, head) : null, ...rows)
    box.addEventListener('keydown', e => {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
      if (step && on >= 0) { e.preventDefault(); do on = (on + step + items.length) % items.length; while (items[on]!.off); draw() }
      if (e.key === 'Enter' && on >= 0) { e.preventDefault(); end(items[on]!.value) }
    })
    const back = h('div', { class: 'popback', onmousedown: (e: MouseEvent) => { if (e.target === back) end(null) }, oncontextmenu: (e: Event) => { if (e.target === back) end(null) } }, box)
    const close = openLayer(back, () => end(null))
    const { innerWidth: w, innerHeight: t } = window
    box.style.left = Math.max(8, Math.min(at.x, w - box.offsetWidth - 8)) + 'px'
    box.style.top = Math.max(8, at.y + box.offsetHeight + 8 > t ? at.y - box.offsetHeight - 4 : at.y) + 'px'
    draw()
    box.focus({ preventScroll: true })
  })
}
