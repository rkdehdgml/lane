import { h } from '../dom'
import { icon, markIcon } from '../icons'
import type { Agent } from './host'
import { type Session, type State, stateNames } from './session'

export const agentIcon = (agent: Agent) => agent === 'shell' ? markIcon('m5 5.500 2.500 2.500L5 10.500M8.800 10.800h2.500', '#4A5160') : agent === 'claude' ? markIcon('M8 4.300v7.400M4.800 6.150l6.400 3.700M11.200 6.150 4.800 9.850', '#B4533A') : markIcon('m4.800 5.800 2.200 2.200-2.200 2.200M8.500 10.500h2.800', '#177D5B')
export const stateMark = (s: State, text = stateNames[s]) => h('span', { class: `ag-state ${s}` }, h('i', { class: 'ag-dot' }), text)
/** A session in a list. One that has ended is at rest, but says so. */
export const stateOf = (s: Session) => stateMark(s.state, s.state === 'idle' && (s.gone || s.code !== null) ? '끝남' : undefined)
export const sessionRow = (s: Session, on: boolean, run: () => void) => h('button', { class: on ? 'ag-row on' : 'ag-row', 'data-session': s.id, onclick: run }, agentIcon(s.agent), h('span', { class: 'name' }, s.name), stateOf(s))
/** How many terminals beside each other. */
export const cellsIcon = (n: 1 | 2 | 4) => { const i = icon('panel', 14); i.firstElementChild!.setAttribute('d', `M3 3h10v10H3z${n > 1 ? 'M8 3v10' : ''}${n > 2 ? 'M3 8h10' : ''}`); return i }
let pressed = -Infinity
/** For buttons that make way for another one at the same place: the second press of a double click was not meant for that one. Keys and programs give no `detail`. */
export const once = (run: () => void) => (e: MouseEvent) => {
  if (e.detail > 1 || e.detail && performance.now() - pressed < 400) return
  if (e.detail) pressed = performance.now()
  run()
}
export const button = (text: string, run: (e: MouseEvent) => void, more: { main?: boolean; icon?: Parameters<typeof icon>[0]; off?: boolean; title?: string } = {}) =>
  h('button', { class: more.main ? 'button main ag-b' : 'button ag-b', disabled: !!more.off, title: more.title ?? null, onclick: run }, more.icon ? icon(more.icon, 14) : null, text)
export const check = (text: string, on: boolean, run: (on: boolean) => void, off = '') => {
  const box = h('input', { type: 'checkbox', checked: on, disabled: !!off, onchange: () => run(box.checked) })
  return h('label', { class: 'ag-check', title: off || null }, box, h('span', null, text, off ? h('small', null, ` (${off})`) : null))
}
export const pick = (label: string, all: [string, string][], now: string, run: (v: string) => void) => {
  const e = h('select', { class: 'field', 'aria-label': label, onchange: () => run(e.value) }, ...all.map(([v, t]) => h('option', { value: v, selected: v === now }, t)))
  return e
}
export const line = (label: string, ...what: HTMLElement[]) => h('div', { class: 'ag-line' }, h('span', null, label), ...what)
export const vcsNames = { git: 'Git', svn: 'SVN', none: '형상관리 없음' } as const

const fileOf = (m: RegExpMatchArray) => ({ name: m[2]!.split(/[\\/]/).pop()!, line: Number(m[3] ?? m[4] ?? 0) })
function found(names: string[]) {
  const esc = names.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length)
  return new RegExp(`${esc.length ? `@(${esc.join('|')})|` : '()'}`.replace(/^\(\)$/, '(?!)()|') + String.raw`((?:[\w가-힣$.-]+[\\/])*[\w가-힣$-]+\.(?:java|jspf?|xml|sql|properties|js|ts|css|html?|json|ya?ml|py|md))(?::(\d+)|\s(\d+)줄)?(?![\w.])`, 'g')
}
/** A text with its @names marked, and the files it names, each once. */
export function told(text: string, names: string[]) {
  const say: (Node | string)[] = [], files: { name: string; line: number }[] = []
  let at = 0
  for (const m of text.matchAll(found(names))) {
    if (m[1]) { say.push(text.slice(at, m.index), h('b', { class: 'ag-at' }, m[0])); at = m.index + m[0].length; continue }
    const f = fileOf(m), had = files.find(x => x.name === f.name && (x.line === f.line || !x.line || !f.line))
    if (!had) files.push(f); else had.line ||= f.line
  }
  say.push(text.slice(at))
  return { say, files }
}
/** Turns names of files in a text into buttons, and @names of `names` into marks. */
export function linked(text: string, open: (name: string, line: number) => void, names: string[] = []): (Node | string)[] {
  const out: (Node | string)[] = []
  let at = 0
  for (const m of text.matchAll(found(names))) {
    out.push(text.slice(at, m.index))
    out.push(m[1] ? h('b', { class: 'ag-at' }, m[0]) : h('button', { class: 'ag-file', onclick: () => { const f = fileOf(m); open(f.name, f.line) } }, m[0]))
    at = m.index + m[0].length
  }
  out.push(text.slice(at))
  return out.filter(x => x !== '')
}
