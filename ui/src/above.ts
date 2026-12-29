import type { Text } from '@codemirror/state'
import type { Java } from './java'
import { Calm } from './latest'
import type { Lens, LensPart } from './lens'
import { at, type DocSymbol, type Location } from './lsp'
import { key } from './paths'
import type { Doc } from './tabs'
import type { Endpoint, Host, Piece } from './types'

type Ed = typeof import('./editor')
export interface AboveNeeds {
  host: Pick<Host, 'endpoints'> & { git: Pick<Host['git'], 'past'> }
  java(): Java
  root(path: string): string
  ed(): Ed | undefined
  /** The document on screen and its lines in sight, from 1. */
  now(): { doc: Doc; from: number; to: number } | null
  apply(doc: Doc, spec: object): void
  url(label: string): void
  refs(got: Location[]): void
  open(uri: string, range: Location['range']): void
}
const CLASS = new Set([5, 10, 11, 23]), CODE = new Set([6, 9])
/** Classes and methods with the line their words belong above: past the comment, before the annotations. */
export function heads(symbols: DocSymbol[], doc: Text): { s: DocSymbol; line: number; method: boolean }[] {
  return symbols.flatMap(s => {
    const own = CODE.has(s.kind), type = CLASS.has(s.kind)
    let line = s.range.start.line + 1
    const name = s.selectionRange.start.line + 1
    for (let open = false; line < name; line++) {
      const t = doc.line(line).text.trim()
      if (open) { if (t.includes('*/')) open = false; continue }
      if (!t || t.startsWith('//')) continue
      if (t.startsWith('/*')) { open = !t.includes('*/'); continue }
      break
    }
    return [...own || type ? [{ s, line, method: own }] : [], ...type ? heads(s.children ?? [], doc) : []]
  })
}
/** Who changed any of these lines last. */
export function lastOf(pieces: Piece[], from: number, to: number): Piece | null {
  return pieces.filter(p => p.line <= to && p.line + p.count > from).reduce<Piece | null>((a, b) => !a || !b.author || a.author && b.time > a.time ? b : a, null)
}
const day = (t: number) => { const d = new Date(t * 1000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/** Fills in what stands beside the code: words above methods, names before arguments, bars at changed lines. */
/** Calls of setters in these lines: the server names no parameter there. `i` is behind the bracket. */
export function setters(text: Text, from: number, to: number): { i: number; call: string }[] {
  const out: { i: number; call: string }[] = []
  for (let n = Math.max(1, from); n <= Math.min(text.lines, to); n++) {
    const l = text.line(n)
    if (/^\s*(\/\/|\*|\/\*)/.test(l.text)) continue
    for (const m of l.text.matchAll(/([\w$]+)\.(set[A-Z][\w$]*)\(\s*(?=[^\s)])/g)) out.push({ i: l.from + m.index + m[0].length, call: `${m[1]}.${m[2]}` })
  }
  return out.slice(0, 40)
}
export class Above {
  private named = new WeakMap<Doc, Map<string, string>>()
  /** The names of the parameters of setters, asked once for each. */
  private async forSetters(java: Java, doc: Doc, text: Text, from: number, to: number, taken: Set<number>, stale: () => boolean) {
    const known = this.named.get(doc) ?? new Map<string, string>(), out: { at: number; text: string }[] = []
    this.named.set(doc, known)
    for (const s of setters(text, from, to)) {
      if (taken.has(s.i)) continue
      if (!known.has(s.call)) {
        const got = await java.signature(doc, s.i).catch(() => null), all = got?.signatures ?? [], g = all[got?.activeSignature ?? 0], p = g?.parameters
        if (stale()) return []
        const label = p?.length === 1 ? typeof p[0]!.label === 'string' ? p[0]!.label : g!.label.slice(...p[0]!.label) : '', name = label.trim().split(/\s+/).at(-1) ?? ''
        if (!got) continue
        // Without its source a library has only made-up names.
        known.set(s.call, /^[\w$]+$/.test(name) && !/^arg\d+$/.test(name) && label.includes(' ') ? name + ':' : '')
      }
      const name = known.get(s.call)!
      if (name) out.push({ at: s.i, text: name })
    }
    return out
  }
  private pasts = new Map<string, { base: Text | null; pieces: Piece[] }>()
  private points = new Map<string, Endpoint[]>()
  /** What was counted, by the text it was counted in. */
  private known = new WeakMap<Doc, { text: Text; symbols: DocSymbol[]; counts: Map<string, Location[]>; ups: Map<string, { displayName: string; uri: string; range: Location['range'] }[]> }>()
  private turn = 0
  private calm = new Calm(700, () => this.fill())
  private quick = new Calm(250, () => { const n = this.need.now(); if (n) this.bars(n.doc) })
  constructor(private need: AboveNeeds) {}
  /** Something may have changed: another file, its text or what is in sight. */
  look() { this.quick.poke(); this.calm.poke() }
  saved(paths: string[]) { for (const p of paths) this.pasts.delete(key(p)); this.points.clear(); this.look() }
  reset() { this.pasts.clear(); this.points.clear(); this.look() }
  private async past(doc: Doc) {
    const k = key(doc.path), had = this.pasts.get(k)
    if (had) return had
    const ed = this.need.ed(), got = await this.need.host.git.past(doc.path).catch(() => ({ base: null, pieces: [] as Piece[] }))
    const p = { base: got.base === null || !ed ? null : ed.textOf(got.base), pieces: got.pieces }
    this.pasts.set(k, p)
    return p
  }
  private async bars(doc: Doc) {
    const ed = this.need.ed()
    if (!ed || doc.state.doc.length > 2_000_000 || !/^[A-Z]:\\|^\\\\/i.test(doc.path) || !doc.info.encoding) return
    const { base } = await this.past(doc)
    this.need.apply(doc, ed.barSpec(base ? ed.barsOf(base, doc.state.doc) : []))
  }
  private async fill() {
    const ed = this.need.ed(), now = this.need.now(), java = this.need.java()
    if (!ed || !now || !java.can(now.doc.path) || java.state !== 'ready') return
    const { doc } = now, turn = ++this.turn, text = doc.state.doc, stale = () => turn !== this.turn || doc.state.doc !== text
    try {
      let k = this.known.get(doc)
      if (k?.text !== text) {
        const symbols = await java.symbols(doc) ?? []
        if (stale()) return
        k = { text, symbols, counts: new Map(), ups: new Map() }
        this.known.set(doc, k)
      }
      const mine = k, root = this.need.root(doc.path)
      if (root && !this.points.has(root)) this.points.set(root, await this.need.host.endpoints(root).catch(() => []))
      const points = (this.points.get(root) ?? []).filter(p => key(p.path) === key(doc.path)), past = await this.past(doc)
      if (stale()) return
      const all = heads(mine.symbols, text), id = (h: typeof all[number]) => `${h.s.name}@${h.s.selectionRange.start.line}`
      const draw = () => {
        const lens: Lens[] = all.map(h => {
          const parts: LensPart[] = [], first = h.s.range.start.line + 1, last = h.s.range.end.line + 1, refs = mine.counts.get(id(h)), ups = mine.ups.get(id(h))
          if (h.method) for (const u of new Set(points.filter(p => p.line >= first && p.line <= h.s.selectionRange.start.line + 1).map(p => p.url))) parts.push({ text: `URL ${u}`, title: 'HTTP 요청으로 보내기', run: () => this.need.url(u) })
          if (ups?.length) { const u = ups[0]!; parts.push({ text: `구현: ${u.displayName.replace(/\(.*$/, '').split('.').slice(-2)[0]}`, title: u.displayName, run: () => this.need.open(u.uri, u.range) }) }
          if (refs && (refs.length || !/[\\/]src[\\/]test[\\/]/i.test(doc.path))) parts.push({ text: `참조 ${refs.length.toLocaleString()}개`, run: refs.length ? () => this.need.refs(refs) : undefined })
          const who = lastOf(past.pieces, h.method ? first : h.line, last)
          if (who) parts.push({ text: `최근 수정: ${who.mine ? '나' : who.author}`, title: who.author ? `${who.author}, ${day(who.time)}` : '아직 커밋하지 않았습니다.' })
          return { line: h.line, parts }
        })
        this.need.apply(doc, ed.lensSpec(lens))
      }
      draw()
      const hints = await java.hints(doc, now.from - 1, now.to)
      if (stale()) return
      const shown = hints.map(x => ({ at: at(text, x.position), text: (typeof x.label === 'string' ? x.label : x.label.map(l => l.value).join('')).trim() }))
      const more = await this.forSetters(java, doc, text, now.from, now.to, new Set(shown.map(x => x.at)), stale)
      if (stale()) return
      this.need.apply(doc, ed.hintSpec([...shown, ...more].sort((a, b) => a.at - b.at)))
      // Counting asks the whole project, so only for what is in sight.
      for (const h of all.filter(h => h.line >= now.from - 5 && h.line <= now.to + 5)) {
        if (mine.counts.has(id(h))) continue
        const i = at(text, h.s.selectionRange.start)
        const refs = await java.places(doc, 'references', i)
        if (h.method && !mine.ups.has(id(h))) mine.ups.set(id(h), await java.above(doc, i).catch(() => []))
        if (stale()) return
        mine.counts.set(id(h), refs)
        draw()
      }
    } catch (e) { console.warn('above', e) }
  }
}
