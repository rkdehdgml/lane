import type { Change } from '../types'
import type { Part } from './host'

export type Side = 'mine' | 'both' | 'theirs'

/** Takes a text with conflict marks apart. Null when it has none, or when they leave open what belongs to which side: a line of seven equal signs may be a mark or a part of the text. */
export function cut(text: string): Part[] | null {
  const parts: Part[] = []
  let same = '', now: Part | null = null, at: 'ours' | 'base' | 'theirs' = 'ours', found = false
  for (const l of text.split(/(?<=\n)/)) {
    const line = l.replace(/\n$/, '')
    if (/^<{7}( |$)/.test(line)) { if (now) return null; if (same) parts.push({ clash: false, same, ours: '', theirs: '' }); same = ''; now = { clash: true, same: '', ours: '', theirs: '' }; at = 'ours'; found = true }
    else if (!now) { if (/^(>{7}|\|{7})( |$)/.test(line)) return null; same += l }
    else if (at === 'ours' && /^\|{7}( |$)/.test(line)) at = 'base'
    else if (line === '=======') { if (at === 'theirs') return null; at = 'theirs' }
    else if (/^>{7}( |$)/.test(line)) { if (at !== 'theirs') return null; parts.push(now); now = null }
    else if (at !== 'base') now[at] += l
  }
  if (now || !found) return null
  // A mark at the very end without a line end: the file has none there either.
  const last = parts.at(-1)
  if (!same && last?.clash && !text.endsWith('\n')) { last.ours = last.ours.replace(/\n$/, ''); last.theirs = last.theirs.replace(/\n$/, '') }
  if (same) parts.push({ clash: false, same, ours: '', theirs: '' })
  return parts
}
/** The text with every conflict settled the same way, and the lines that came out of the conflicts. */
export function settle(parts: Part[], how: Side) {
  const marks: [number, number][] = []
  let text = '', line = 1
  for (const p of parts) {
    const put = !p.clash ? p.same : how === 'mine' ? p.ours : how === 'theirs' ? p.theirs : p.ours + (p.ours && p.theirs && !p.ours.endsWith('\n') ? '\n' : '') + p.theirs
    if (!put) continue
    const ends = put.split('\n').length - 1
    if (p.clash) marks.push([line, line + ends - (put.endsWith('\n') ? 1 : 0)])
    text += put; line += ends
  }
  return { text, marks }
}
const mark = /^(<{7}|>{7}|\|{7})( |$)/
/** Where a mark of a conflict is left (line from 1), or 0. A line that one of the `sides` has as well belongs to its text. */
export function leftMark(text: string, ...sides: string[]) {
  let own: Set<string> | null = null
  return text.split('\n').findIndex(l => mark.test(l) && !(own ??= new Set(sides.flatMap(s => s.split('\n').filter(l => mark.test(l))))).has(l)) + 1
}

/** Why Git takes no branch of this name, or "". The rules of `git check-ref-format --branch`, and the names that are there already. */
export function wrongBranch(name: string, there: string[] = []) {
  if (/[\s~^:?*[\\\x00-\x1f\x7f]/.test(name)) return '빈칸과 ~ ^ : ? * [ \\ 글자는 브랜치 이름에 쓸 수 없습니다.'
  if (name === '@' || name.includes('@{') || name.toLowerCase() === 'head') return '@, @{, HEAD는 Git이 다른 뜻으로 쓰는 이름이라 쓸 수 없습니다.'
  if (name.startsWith('-')) return '브랜치 이름은 -로 시작할 수 없습니다.'
  if (name.includes('..') || name.endsWith('.') || name.split('/').some(p => p.startsWith('.'))) return '점은 이름의 처음이나 끝에 두거나 두 개를 이어 쓸 수 없습니다.'
  if (name.split('/').some(p => !p)) return '/는 이름의 처음이나 끝에 두거나 두 개를 이어 쓸 수 없습니다.'
  if (name.split('/').some(p => p.toLowerCase().endsWith('.lock'))) return '.lock으로 끝나는 이름은 쓸 수 없습니다.'
  const low = name.toLowerCase(), old = there.find(t => { const o = t.toLowerCase(); return o === low || o.startsWith(low + '/') || low.startsWith(o + '/') })
  return !old ? '' : old.toLowerCase() === low ? '이미 있는 브랜치입니다.' : `${old} 브랜치가 있어 이 이름은 쓸 수 없습니다.`
}

/** The text before a unified diff was applied; null when the diff does not fit the text. */
export function unpatch(text: string, diff: string): string | null {
  const now = text.split('\n'), old: string[] = [], lines = diff.split('\n')
  let at = 0, seen = false
  for (let i = 0; i < lines.length; i++) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(lines[i]!)
    if (!m) continue
    seen = true
    let was = Number(m[2] ?? 1), is = Number(m[4] ?? 1)
    const from = is ? Number(m[3]) - 1 : Number(m[3])
    if (from < at || from > now.length) return null
    old.push(...now.slice(at, from)); at = from
    while (was > 0 || is > 0) {
      const l = lines[++i]
      if (l === undefined) return null
      if (l[0] === '\\') continue
      if (l[0] === '-') { old.push(l.slice(1)); was--; continue }
      if (l[0] !== '+' && l[0] !== ' ' && l !== '') return null
      if (is < 1 || l[0] !== '+' && was < 1 || now[at] !== l.slice(1)) return null
      if (l[0] !== '+') { old.push(l.slice(1)); was-- }
      at++; is--
    }
  }
  return seen ? [...old, ...now.slice(at)].join('\n') : null
}

const kinds: Record<string, string> = { M: 'modified', A: 'added', R: 'deleted', D: 'deleted', '!': 'deleted', '?': 'untracked', C: 'conflict' }
/** Files out of what most tools print for their status: a letter, then the name. */
export function statusOf(out: string): Change[] {
  return out.split('\n').flatMap(l => { const m = /^\s{0,2}([MARD!?C])\s+(\S.*?)\s*$/.exec(l); return m ? [{ path: m[2]!.replace(/\\/g, '/').replace(/^\.\//, ''), old: '', kind: kinds[m[1]!]! }] : [] })
    .filter(c => !/^([a-z]:)?\//i.test(c.path) && !c.path.split('/').includes('..'))
}
/** A command as it will be run, to be read before that. */
export const filled = (line: string, file: string, files: string[], message: string) => {
  const quote = (s: string) => /\s|^$/.test(s) ? `"${s}"` : s
  return line.replace(/\{(file|files|message)\}/g, (_, w: string) => w === 'files' ? files.map(quote).join(' ') : quote(w === 'file' ? file : message))
}

const two = (n: number) => String(n).padStart(2, '0')
export const clock = (d: Date) => `${d.getHours() < 12 ? '오전' : '오후'} ${d.getHours() % 12 || 12}:${two(d.getMinutes())}`
/** The time of day to the second, with the day when it is not today: two saves lie seconds apart. */
export function exact(at: number, now = new Date()) { const d = new Date(at), day = when(at, now); return `${day === clock(d) ? '' : day + ' '}${clock(d)}:${two(d.getSeconds())}` }
/** Day and time of day, to stand in a column. */
export const stamp = (at: string | number) => { const d = new Date(at); return Number.isNaN(+d) ? '' : `${dayOf(d)} ${two(d.getHours())}:${two(d.getMinutes())}` }
export const dayOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
/** How long ago, in the words of a calendar. */
export function when(at: string | number, now = new Date()) {
  const d = new Date(at)
  if (isNaN(d.getTime())) return ''
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86_400_000)
  return days === 0 ? clock(d) : days === 1 ? '어제' : days > 1 && days < 7 ? `${days}일 전` : dayOf(d)
}
export const sizeOf = (n: number) => n < 1024 ? `${n} B` : n < 1 << 20 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1 << 20)).toFixed(1)} MB`
