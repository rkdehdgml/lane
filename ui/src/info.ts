import { h } from './dom'
import { openLayer } from './layers'

/** Facts in two columns, to read and to copy. */
export function info(title: string, rows: [string, string][], extra: HTMLElement | null = null) {
  const shut = () => close()
  const box = h('div', { class: 'shade center' }, h('div', { class: 'dialog wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), h('dl', { class: 'facts' }, ...rows.filter(r => r[1]).flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])), extra, h('div', { class: 'buttons' }, h('button', { class: 'button main', onclick: shut }, '닫기'))))
  const close = openLayer(box, shut)
  box.querySelector<HTMLElement>('.button.main')!.focus()
}
