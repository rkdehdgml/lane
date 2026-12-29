import { h } from '../dom'
import { linked } from './marks'

export interface Front { author: string; edited: string }
/** The lines between `---` at the top, and where the text begins. */
export function front(text: string): Front & { body: number } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text), of = (...names: string[]) => { for (const n of names) { const v = new RegExp(`^${n}:[ \\t]*(.+)$`, 'm').exec(m?.[1] ?? ''); if (v) return v[1]!.trim().replace(/^(["'])(.*)\1$/, '$2') } return '' }
  return { author: of('author', '작성자'), edited: of('edited', '고친 사람'), body: m?.[0].length ?? 0 }
}
const CLASS = /\b([A-Z][A-Za-z0-9]*(?:Controller|ServiceImpl|Service|Mapper|DAO|VO|DTO))\b(?!\.\w)/g
type Open = (name: string, line: number) => void
function inline(text: string, open: Open, note: (name: string) => void): (Node | string)[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[\[[^\]\n]+\]\])/).flatMap(p => {
    if (p.startsWith('[[') && p.length > 4) { const [to, as] = p.slice(2, -2).split('|') as [string, string?]; return [h('button', { class: 'ag-file', title: to, onclick: () => note(to) }, as?.trim() || to)] }
    if (p.startsWith('**') && p.length > 4) return [h('b', null, ...inline(p.slice(2, -2), open, note))]
    const code = p.startsWith('`') && p.length > 2, t = code ? p.slice(1, -1) : p, out: (Node | string)[] = []
    for (const x of linked(t, open)) {
      if (typeof x !== 'string') { out.push(x); continue }
      let at = 0
      for (const m of x.matchAll(CLASS)) { out.push(x.slice(at, m.index), h('button', { class: 'ag-file', onclick: () => open(`${m[1]}.${/Mapper$/.test(m[1]!) ? 'xml' : 'java'}`, 0) }, m[1]!)); at = m.index + m[1]!.length }
      out.push(x.slice(at))
    }
    return code ? [h('code', null, ...out)] : out
  })
}
/** Draws a note. `toggle` gets the number of the line with the box, from 0. */
export function markdown(text: string, open: Open, toggle: (line: number, on: boolean) => void, note: (name: string) => void = n => open(`${n.replace(/#.*$/, '')}.md`, 0)): HTMLElement[] {
  const skip = front(text).body, first = text.slice(0, skip).split('\n').length - 1, lines = text.slice(skip).split('\n'), out: HTMLElement[] = []
  let list: HTMLElement | null = null, para: string[] = []
  const flush = () => { if (para.length) out.push(h('p', null, ...inline(para.join('\n'), open, note))); para = []; list = null }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!.replace(/\r$/, ''), fence = /^\s*(```+|~~~+)/.exec(l), head = /^(#{1,6})\s+(.*)$/.exec(l), item = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(l)
    if (fence) { flush(); const code: string[] = []; while (++i < lines.length && !lines[i]!.trim().startsWith(fence[1]!)) code.push(lines[i]!); out.push(h('pre', null, code.join('\n'))); continue }
    if (head) { flush(); out.push(h((['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const)[head[1]!.length - 1]!, null, ...inline(head[2]!, open, note))); continue }
    if (item) {
      if (para.length) flush()
      const tag = /\d/.test(item[2]!) ? 'ol' : 'ul', at = first + i
      if (!list || list.tagName.toLowerCase() !== tag) { list = h(tag, tag === 'ol' ? { start: parseInt(item[2]!, 10) } : null); out.push(list) }
      const deep = item[1]!.replace(/\t/g, '    ').length, style = deep ? `margin-left:${Math.min(deep, 24) * 9}px` : null
      if (item[3] !== undefined) { const b = h('input', { type: 'checkbox', checked: item[3] !== ' ', onchange: () => toggle(at, b.checked) }); list.append(h('li', { class: 'ag-task', style }, h('label', { class: 'ag-check' }, b, h('span', null, ...inline(item[4]!, open, note))))) } else list.append(h('li', { style }, ...inline(item[4]!, open, note)))
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push(h('hr')); continue }
    if (!l.trim()) { flush(); continue }
    if (list) list = null
    para.push(l.replace(/^>\s?/, ''))
  }
  flush()
  return out
}
/** The text with the box on that line switched; null when there is no such box any more. */
export function boxed(text: string, line: number, on: boolean): string | null {
  const lines = text.split('\n'), now = lines[line]?.replace(/^(\s*(?:[-*+]|\d+[.)])\s+\[)[ xX](\])/, `$1${on ? 'x' : ' '}$2`)
  if (now === undefined || !/^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]/.test(now)) return null
  lines[line] = now
  return lines.join('\n')
}
