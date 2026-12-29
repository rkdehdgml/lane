import { h } from '../dom'
import { icon, type IconName } from '../icons'
import { openLayer } from '../layers'
import { errorText } from '../types'

export const button = (text: string, run: () => unknown, more: { main?: boolean; icon?: IconName | Element; off?: boolean; title?: string } = {}) => h('button', { type: 'button', class: 'button' + (more.main ? ' main' : ''), disabled: !!more.off, title: more.title ?? null, onclick: run }, typeof more.icon === 'string' ? icon(more.icon, 14) : more.icon, text)
export const field = (label: string, value: string, run: (v: string) => void, more: { hint?: string; change?: boolean } = {}) => {
  const e = h('input', { type: 'text', class: 'field', 'aria-label': label, placeholder: more.hint ?? null, spellcheck: 'false', autocomplete: 'off', [more.change ? 'onchange' : 'oninput']: () => run(e.value.trim()) })
  e.value = value
  return e
}
export const row = (label: string, ...kids: (Node | null)[]) => h('div', { class: 'su-row' }, h('span', { class: 'su-label' }, label), ...kids)
export const select = (label: string, all: [value: string, text: string][], now: string, run: (v: string) => void) => { const e = h('select', { class: 'field', 'aria-label': label, onchange: () => run(e.value) }, ...all.map(([v, t]) => h('option', { value: v, selected: v === now }, t))); return e }
export const tick = (text: string, on: boolean, run: (on: boolean) => void, more: { off?: boolean; note?: string; title?: string } = {}) => { const e = h('input', { type: 'checkbox', checked: on, disabled: !!more.off, onchange: () => run(e.checked) }); e.checked = on; return h('label', { class: 'su-tick', title: more.title ?? null }, e, h('span', null, text, more.note ? h('small', null, more.note) : null)) }
let group = 0
/** One of several, each with a line of explanation. */
export function choices<T extends string>(label: string, all: { value: T; text: string; note?: string; off?: boolean; sign?: Element }[], now: T, run: (v: T) => void, look = '') {
  const name = `su${++group}`
  return h('div', { class: 'su-choices ' + look, role: 'radiogroup', 'aria-label': label }, ...all.map(c => { const e = h('input', { type: 'radio', name, value: c.value, disabled: !!c.off, onchange: () => run(c.value) }); e.checked = c.value === now; return h('label', { class: 'su-choice' }, e, c.sign ?? null, h('span', null, h('b', null, c.text), c.note ? h('small', null, c.note) : null)) }))
}
export const table = (heads: string[], rows: { cells: (Node | string)[]; mark?: string }[], label: string, /** of the columns, in percent */ wide?: number[]) => h('table', { class: wide ? 'su-table set' : 'su-table', 'aria-label': label }, h('thead', null, h('tr', null, ...heads.map((t, i) => h('th', { scope: 'col', style: wide ? `width:${wide[i]}%` : null }, t)))), h('tbody', null, ...rows.map(r => h('tr', { class: r.mark ?? null }, ...r.cells.map(c => h('td', null, c))))))

/** A result with its picture. */
export const state = (sign: Element, text: string) => h('span', { class: 'su-tool' }, sign, h('span', null, text))

export interface Frame { body: HTMLElement; left: HTMLElement; foot: HTMLElement; close(): void; /** shows why something did not work */ fail(e: unknown): void; /** Runs one thing at a time; the buttons rest meanwhile. */ work<T>(run: () => Promise<T>): Promise<T | undefined>; /** true once it is gone */ gone(): boolean }
/** A window over the page: title, a line below it, the content, buttons at the lower right. */
export function frame(title: string, note: string, size: [number, number], leave: () => void = () => undefined): Frame {
  const body = h('div', { class: 'su-body' }), left = h('div', { class: 'su-left' }), foot = h('div', { class: 'su-buttons' }), why = h('p', { class: 'red su-why', role: 'alert' })
  let open = true, busy = false
  const end = () => { if (!open) return; open = false; close() }
  const quit = () => { if (busy) return; end(); leave() }
  const box = h('div', { class: 'dialog su-frame', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1', style: `width:${size[0]}px;height:${size[1]}px` },
    h('header', null, h('div', null, h('h2', null, title), note ? h('p', null, note) : null), h('button', { type: 'button', class: 'tool', title: '닫기', 'aria-label': '닫기', onclick: quit }, icon('close'))), body, why, h('footer', null, left, foot))
  const close = openLayer(h('div', { class: 'shade center' }, box), quit)
  box.focus({ preventScroll: true })
  const fail = (e: unknown) => { why.textContent = errorText(e) }
  return { body, left, foot, close: end, fail, gone: () => !open, async work(run) {
    if (busy) return undefined
    busy = true; why.textContent = ''; box.classList.add('busy'); body.inert = foot.inert = left.inert = true
    try { return await run() } catch (e) { fail(e); return undefined } finally { busy = false; box.classList.remove('busy'); body.inert = foot.inert = left.inert = false }
  } }
}
