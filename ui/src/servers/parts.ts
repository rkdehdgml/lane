import { h } from '../dom'
import { folderIcon, haltIcon, icon, type IconName, placeIcon, runIcon, serverIcon, tinted } from '../icons'
import { openLayer } from '../layers'

const NS = 'http://www.w3.org/2000/svg'
/** The pictures of servers and programs, in the colours that they have everywhere; two are not in the common list. */
export function sign(name: IconName | 'profile' | 'publish' | 'module', size = 14): Element {
  switch (name) {
    case 'server': return serverIcon(size)
    case 'play': return runIcon(size)
    case 'stop': return haltIcon(size)
    case 'bug': return tinted('bug', '#E07A2F', size)
    case 'folder': return placeIcon('folder')
    case 'module': return folderIcon()
  }
  const d = name === 'profile' ? 'M8 4.500a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM8 4.500V2M6 2h4M8 9.500V6.800M12 4.500l1 1' : name === 'publish' ? 'M2.500 9.500v3.500h11V9.500M8 10.500V2.500M5 5.500l3-3 3 3' : ''
  if (!d) return icon(name as IconName, size)
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path')
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 16 16', 'aria-hidden': 'true', class: 'icon' })) s.setAttribute(k, String(v))
  for (const [k, v] of Object.entries({ d, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) p.setAttribute(k, v)
  s.append(p)
  return s
}

export type Line = { text: string; side?: string; icon?: Element; /** why it cannot be used now */ off?: string | boolean; run?: () => unknown; more?: Line[] } | null
export interface Spot { x: number; y: number }
/** A menu with groups and menus inside. `twice` is what a second quick press on the same spot means. */
export function openMenu(label: string, lines: Line[], at: Spot, fail: (e: unknown) => void, twice?: () => void) {
  const born = performance.now()
  let side: HTMLElement | null = null, from: HTMLElement | null = null
  const shutSide = () => { side?.remove(); side = null; from?.setAttribute('aria-expanded', 'false'); from = null }
  const take = (l: NonNullable<Line>) => { close(); void (async () => { try { await l.run?.() } catch (e) { fail(e) } })() }
  const place = (box: HTMLElement, x: number, y: number, left = x) => {
    back.append(box)
    const { innerWidth: w, innerHeight: t } = window
    box.style.left = Math.max(8, x + box.offsetWidth + 8 > w ? left - box.offsetWidth : x) + 'px'
    box.style.top = Math.max(8, Math.min(y, t - box.offsetHeight - 8)) + 'px'
  }
  const draw = (all: Line[], name: string): HTMLElement => {
    const box = h('div', { class: 'menubox sv-menu', role: 'menu', 'aria-label': name }, ...all.map(l => {
      if (!l) return h('div', { class: 'mline', role: 'separator' })
      const open = (focus: boolean) => { if (from === row) return; shutSide(); from = row; row.setAttribute('aria-expanded', 'true'); const r = row.getBoundingClientRect(); side = draw(l.more!, l.text); place(side, r.right, r.top - 6, r.left); if (focus) side.querySelector<HTMLElement>('.mitem')?.focus() }
      const row: HTMLElement = h('button', { class: 'mitem', role: 'menuitem', tabindex: '-1', 'aria-disabled': String(!!l.off), 'aria-haspopup': l.more ? 'menu' : null, title: typeof l.off === 'string' ? l.off : null,
        onmousemove: () => { row.focus({ preventScroll: true }); if (l.more && !l.off) open(false); else if (side && !side.contains(row)) shutSide() },
        onclick: () => { if (l.off) return; if (l.more) open(true); else take(l) },
        onkeydown: (e: KeyboardEvent) => {
          const rows = [...box.querySelectorAll<HTMLElement>('.mitem')], i = rows.indexOf(row), to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 + rows.length : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : -1
          if (to >= 0) rows[to % rows.length]!.focus()
          else if (e.key === 'ArrowRight' && l.more && !l.off) open(true)
          else if (e.key === 'ArrowLeft' && side?.contains(row)) { const f = from; shutSide(); f?.focus() }
          else return
          e.preventDefault(); e.stopPropagation()
        } }, h('span', { class: 'mtick' }, l.icon ?? null), h('span', { class: 'name' }, l.text), l.side || l.more ? h('kbd', null, [l.side, l.more && '▸'].filter(Boolean).join(' ')) : null)
      return row
    }))
    return box
  }
  const back = h('div', { class: 'popback sv-over', onmousedown: (e: MouseEvent) => {
    if (e.target !== back) return
    e.preventDefault(); close()
    if (twice && !e.button && performance.now() - born < 450 && Math.abs(e.clientX - at.x) < 5 && Math.abs(e.clientY - at.y) < 5) twice()
  }, oncontextmenu: (e: Event) => e.preventDefault() })
  const close = openLayer(back, () => { if (side) { const f = from; shutSide(); f?.focus() } else close() })
  const box = draw(lines, label)
  place(box, at.x, at.y)
  // The menu opens where the mouse is, so nothing is taken by a second press meant for the line below it.
  if (twice) { box.style.left = Math.min(window.innerWidth - box.offsetWidth - 8, at.x + 8) + 'px' }
  box.querySelector<HTMLElement>('.mitem:not([aria-disabled=true])')?.focus({ preventScroll: true })
  return close
}

export interface Button { text: string; main?: boolean; off?: () => string | boolean; run: () => unknown }
/** A window as the mockup draws them: title and X, a line of explanation, the body, buttons at the lower right. Escape and X are the same as `leave`. */
export function openFrame(p: { title: string; head?: string; note: string; width: number; height: number; body: HTMLElement; buttons: Button[]; leave: () => void; fail: (e: unknown) => void; enter?: Button }) {
  let busy = false
  const press = async (b: Button) => { if (busy || b.off?.()) return; busy = true; draw(); try { await b.run() } catch (e) { p.fail(e) } finally { busy = false; draw() } }
  const all = p.buttons.map(b => ({ b, el: h('button', { class: b.main ? 'button main' : 'button', onclick: () => void press(b) }, b.text) }))
  const draw = () => { for (const { b, el } of all) { const why = b.off?.() ?? false; el.disabled = busy || !!why; el.title = typeof why === 'string' ? why : '' } }
  const box = h('div', { class: 'shade center' }, h('div', { class: 'dialog sv-frame', role: 'dialog', 'aria-modal': 'true', 'aria-label': p.title, style: `width:${p.width}px;height:${p.height}px` },
    h('header', null, h('h2', null, p.title), h('button', { class: 'x', title: '닫기', 'aria-label': '닫기', onclick: () => p.leave() }, icon('close'))),
    h('div', { class: 'sv-note' }, p.head ? h('b', null, p.head) : null, h('span', null, p.note)), p.body, h('footer', null, ...all.map(a => a.el))))
  box.addEventListener('keydown', e => { const first = p.buttons.find(b => b.main), main = first?.off?.() && p.enter ? p.enter : first; if (e.key === 'Enter' && !e.isComposing && main && e.target instanceof HTMLInputElement && e.target.type === 'text') { e.preventDefault(); e.target.dispatchEvent(new Event('change', { bubbles: true })); void press(main) } })
  const close = openLayer(box, () => p.leave())
  draw()
  ;(p.body.querySelector<HTMLElement>('input, select, [tabindex="0"]') ?? all.find(a => a.b.main)?.el)?.focus()
  return { close, draw }
}

/** One line of a form: the label left, the field right, as the mockup has it. */
export function field(label: string, value: string, run: (v: string) => unknown, more: { hint?: string; off?: string; live?: boolean; after?: HTMLElement | null; width?: number } = {}) {
  const put = () => { run(input.value.trim()) }, input = h('input', { type: 'text', class: 'field', 'aria-label': label.replace(/:$/, ''), placeholder: more.hint, spellcheck: 'false', autocomplete: 'off', disabled: !!more.off, title: more.off, [more.live ? 'oninput' : 'onchange']: put })
  input.value = value
  return h('label', { class: 'sv-field', style: more.width ? `--sv-label:${more.width}px` : null }, h('span', null, label), input, more.after)
}
export function choice(label: string, all: { value: string; text: string }[], value: string, run: (v: string) => unknown, more: { off?: string; after?: HTMLElement | null; width?: number } = {}) {
  const s = h('select', { class: 'field', 'aria-label': label.replace(/:$/, ''), disabled: !!more.off || !all.length, title: more.off, onchange: () => run(s.value) }, ...all.map(o => h('option', { value: o.value }, o.text)))
  s.value = all.some(o => o.value === value) ? value : ''
  return h('label', { class: 'sv-field', style: more.width ? `--sv-label:${more.width}px` : null }, h('span', null, label), s, more.after)
}
export function tick(text: string, on: boolean, run: (on: boolean) => unknown, off = '', about = '') {
  const b = h('input', { type: 'checkbox', checked: on, disabled: !!off, onchange: () => run(b.checked) })
  return h('label', { class: 'check', title: off || about || null }, b, h('span', null, text), off ? h('span', { class: 'side' }, off) : null)
}
export function radios<T extends string>(name: string, all: [value: T, text: string][], on: T, run: (v: T) => unknown) {
  return all.map(([v, text]) => h('label', { class: 'check' }, h('input', { type: 'radio', name, checked: v === on, onchange: () => run(v) }), h('span', null, text)))
}
export const twist = (open: boolean) => h('span', { class: open ? 'twist open' : 'twist' }, icon('chevron', 12))
