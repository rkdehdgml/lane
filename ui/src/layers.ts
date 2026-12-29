import { h } from './dom'

interface Layer { el: HTMLElement; before: Element | null; escape: () => void }
const stack: Layer[] = []

/** Only the uppermost layer can be used; `inert` keeps mouse and Tab key out of the rest. */
function order() {
  const app = document.getElementById('app')
  if (app) app.inert = stack.length > 0
  stack.forEach((l, i) => { l.el.inert = i < stack.length - 1 })
}
export const layerOpen = () => stack.length > 0

/** Puts `el` over the page. The answer takes it away again and gives the focus back. */
export function openLayer(el: HTMLElement, escape: () => void) {
  const layer: Layer = { el, before: document.activeElement, escape }
  stack.push(layer)
  document.body.append(el)
  order()
  return (focusBack = true) => {
    const i = stack.indexOf(layer)
    if (i < 0) return
    stack.splice(i, 1)
    el.remove()
    order()
    if (focusBack && layer.before instanceof HTMLElement && layer.before.isConnected) layer.before.focus({ preventScroll: true })
  }
}
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || e.isComposing || !stack.length) return
  e.preventDefault(); e.stopPropagation()
  stack.at(-1)!.escape()
}, true)

export interface Choice<T> { text: string; value: T; main?: boolean }
let queue: Promise<unknown> = Promise.resolve()

/** Asks one question at a time; Escape gives `none`. */
export function ask<T>(title: string, text: string, choices: Choice<T>[], none: T): Promise<T> {
  const next = queue.then(() => new Promise<T>(done => {
    const end = (v: T) => { close(); done(v) }
    const buttons = choices.map(c => h('button', { class: c.main ? 'button main' : 'button', onclick: () => end(c.value) }, c.text))
    const box = h('div', { class: 'shade center' }, h('div', { class: 'dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', null, title), h('p', null, text), h('div', { class: 'buttons' }, ...buttons)))
    box.addEventListener('keydown', e => {
      const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (step) buttons[(buttons.indexOf(document.activeElement as HTMLButtonElement) + step + buttons.length) % buttons.length]!.focus()
    })
    const close = openLayer(box, () => end(none))
    buttons[Math.max(0, choices.findIndex(c => c.main))]!.focus()
  }))
  queue = next
  return next
}

let corner: HTMLElement | undefined
/** A note in the corner that goes away by itself. */
export function tell(text: string) {
  if (!corner?.isConnected) document.body.append(corner = h('div', { class: 'notes', role: 'status' }))
  // The same note twice says nothing new.
  for (const old of corner.children) if (old.textContent === text) old.remove()
  const note = h('div', { class: 'note', onclick: () => note.remove() }, text)
  corner.append(note)
  while (corner.children.length > 4) corner.firstElementChild!.remove()
  setTimeout(() => note.remove(), 4000 + text.length * 60)
}

/** Asks for one line of text; null when it was left. `wrong` gives the reason why a text cannot be taken. */
export function askText(title: string, value: string, yes: string, wrong: (text: string) => string = () => '', pick?: [number, number]): Promise<string | null> {
  const next = queue.then(() => new Promise<string | null>(done => {
    const end = (v: string | null) => { close(); done(v) }
    const note = h('div', { class: 'red wrong', role: 'alert' }), input = h('input', { type: 'text', class: 'field', 'aria-label': title, spellcheck: 'false', autocomplete: 'off', oninput: () => check(false) })
    const button = h('button', { class: 'button main', onclick: () => go() }, yes)
    const check = (all: boolean) => { const why = input.value.trim() ? wrong(input.value.trim()) : all ? '내용을 입력하세요.' : ''; note.textContent = why; button.disabled = !input.value.trim() || !!why; return !why && !!input.value.trim() }
    const go = () => { if (check(true)) end(input.value.trim()) }
    const box = h('div', { class: 'shade center' }, h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), input, note, h('div', { class: 'buttons' }, button, h('button', { class: 'button', onclick: () => end(null) }, '취소'))))
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); go() } })
    const close = openLayer(box, () => end(null))
    input.value = value
    input.focus()
    if (pick) input.setSelectionRange(...pick); else input.select()
    check(false)
  }))
  queue = next
  return next
}

/** Asks for several texts at once, each with its name; null when it was left. */
export function askForm(title: string, names: string[], had: Record<string, string>, yes: string, hint = ''): Promise<Record<string, string> | null> {
  const next = queue.then(() => new Promise<Record<string, string> | null>(done => {
    const end = (v: Record<string, string> | null) => { close(); done(v) }
    const fields = names.map(n => h('input', { type: 'text', class: 'field', 'aria-label': n, value: had[n] ?? '', spellcheck: 'false', autocomplete: 'off' }))
    const go = () => end(Object.fromEntries(names.map((n, i) => [n, fields[i]!.value])))
    const box = h('div', { class: 'shade center' }, h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), hint ? h('p', null, hint) : null, h('div', { class: 'askform' }, ...names.map((n, i) => h('label', null, h('span', null, n), fields[i]!))), h('div', { class: 'buttons' }, h('button', { class: 'button main', onclick: go }, yes), h('button', { class: 'button', onclick: () => end(null) }, '취소'))))
    box.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.target instanceof HTMLInputElement) { e.preventDefault(); go() } })
    const close = openLayer(box, () => end(null))
    fields[0]?.focus()
  }))
  queue = next
  return next
}

/** Asks which of several things; null when it was left. */
export function askSome<T>(title: string, items: { text: string; side?: string; value: T; on?: boolean }[], yes: string): Promise<T[] | null> {
  const next = queue.then(() => new Promise<T[] | null>(done => {
    const end = (v: T[] | null) => { close(); done(v) }
    const boxes = items.map(i => h('input', { type: 'checkbox', checked: i.on !== false }))
    const all = h('input', { type: 'checkbox', checked: items.every(i => i.on !== false), onchange: () => { for (const b of boxes) b.checked = all.checked; look() } })
    const look = () => { const n = boxes.filter(b => b.checked).length; button.disabled = !n; all.checked = n === boxes.length; all.indeterminate = n > 0 && n < boxes.length }
    const button = h('button', { class: 'button main', onclick: () => end(items.filter((_, i) => boxes[i]!.checked).map(i => i.value)) }, yes)
    const list = h('div', { class: 'somelist', onchange: look }, ...items.map((i, n) => h('label', { class: 'check' }, boxes[n]!, h('span', { class: 'name' }, i.text), h('span', { class: 'side' }, i.side ?? ''))))
    const box = h('div', { class: 'shade center' }, h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('h2', null, title), h('label', { class: 'check' }, all, '모두'), list, h('div', { class: 'buttons' }, button, h('button', { class: 'button', onclick: () => end(null) }, '취소'))))
    const close = openLayer(box, () => end(null))
    look(); (boxes[0] ?? button).focus()
  }))
  queue = next
  return next
}
