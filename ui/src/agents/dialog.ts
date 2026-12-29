import { icon } from '../icons'
import { h } from '../dom'
import { openLayer } from '../layers'

/** A large window over the page. `leave` is what Escape does. */
export function dialog(name: string, size: string, leave: () => void, ...kids: (Node | null)[]) {
  const box = h('div', { class: `dialog ag-dialog ${size}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': name, tabindex: '-1' }, ...kids), first = kids[0]
  // The title stands large at the top, with the cross at its right.
  if (first instanceof HTMLHeadingElement) {
    const under = kids[1] instanceof HTMLParagraphElement ? kids[1] : null, foot = kids.at(-1)!, body = h('div', { class: 'ag-body' }, ...kids.slice(under ? 2 : 1, -1))
    box.replaceChildren(h('header', { class: 'ag-top' }, h('div', null, first, under), h('button', { type: 'button', class: 'tool', title: '닫기', 'aria-label': '닫기', onclick: () => leave() }, icon('close'))), body, foot)
  }
  // Tab stays inside, as everything below is inert.
  const close = openLayer(h('div', { class: 'shade center' }, box), leave)
  box.focus({ preventScroll: true })
  return { box, close }
}
let radios = 0
export function choices<T extends string>(label: string, all: { value: T; text: string; hint: string; off: string }[], now: T, run: (v: T) => void) {
  const name = `ag${++radios}`
  return h('div', { class: 'ag-choices', role: 'radiogroup', 'aria-label': label }, ...all.map(c => h('label', { class: 'ag-choice', title: c.off || null }, h('input', { type: 'radio', name, value: c.value, checked: c.value === now, disabled: !!c.off, onchange: () => run(c.value) }), h('span', null, h('b', null, c.text), h('small', null, c.off || c.hint)))))
}
