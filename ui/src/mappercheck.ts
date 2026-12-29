import { josa } from './josa'
import type { Spot } from './lists'
import { Calm } from './latest'
import { key } from './paths'
import type { Host } from './types'

type Tag = { name: string; at: number; end: number; attrs: Record<string, string>; close: boolean; self: boolean }
const blank = (t: string) => t.replace(/[^\n]/g, ' ')
/** Tags of the file; comments and CDATA count as space, so every place stays where it is. */
function tagsOf(xml: string): Tag[] {
  const text = xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>/g, blank), out: Tag[] = []
  for (const m of text.matchAll(/<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g)) {
    const attrs: Record<string, string> = {}
    for (const a of m[3]!.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]!] = a[2] ?? a[3] ?? ''
    out.push({ name: m[2]!, at: m.index, end: m.index + m[0].length, attrs, close: !!m[1], self: !!m[4] })
  }
  return out
}
const STATEMENT = /^(select|insert|update|delete)$/
/** The names a plain list of columns gives. Null where it cannot be told for sure. */
export function columnsOf(body: string): { name: string; at: number }[] | null {
  const text = body.replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\/|--[^\n]*/g, blank).replace(/<!\[CDATA\[|\]\]>/g, blank).replace(/'[^']*'/g, t => `'${'x'.repeat(Math.max(0, t.length - 2))}'`)
  const head = /^\s*SELECT\s+(?:DISTINCT\s+|ALL\s+)?/i.exec(text)
  if (!head) return null
  const out: { name: string; at: number }[] = []
  let depth = 0, from = head[0].length, i = from
  const take = (to: number) => {
    const part = text.slice(from, to), m = /(?:^|[\s.)])(?:"([^"]+)"|([\w$가-힣]+))\s*$/.exec(part), name = m?.[1] ?? m?.[2]
    if (!name || /[<{*]/.test(part.replace(/\([^]*\)/g, '')) || /^(END|\d+)$/i.test(name)) return false
    out.push({ name, at: from + part.lastIndexOf(name) }); return true
  }
  for (; i < text.length; i++) {
    const c = text[i]!
    if (c === '(') depth++; else if (c === ')') depth--
    else if (c === '<') return null
    else if (!depth && c === ',') { if (!take(i)) return null; from = i + 1 }
    else if (!depth && /\s/.test(c) && /^\s(FROM|UNION)\b/i.test(text.slice(i, i + 7))) return take(i) ? out : null
  }
  return null
}
/** What does not fit inside one mapper file. `known`: all ids of all mappers with their namespace; null when they are not read. */
export function checkMapper(path: string, xml: string, known: Set<string> | null = null): Spot[] {
  const tags = tagsOf(xml), out: Spot[] = [], root = tags.find(t => t.name === 'mapper' || t.name === 'sqlMap')
  if (!root) return []
  const ns = root.attrs['namespace'] ?? '', starts = [0]
  for (let i = xml.indexOf('\n'); i >= 0; i = xml.indexOf('\n', i + 1)) starts.push(i + 1)
  const say = (at: number, length: number, text: string, level: number) => { let l = 0, h = starts.length - 1; while (l < h) { const m = (l + h + 1) >> 1; if (starts[m]! <= at) l = m; else h = m - 1 } out.push({ path, line: l + 1, col: at - starts[l]!, endCol: at - starts[l]! + length, text, level, kind: '매퍼 검사' }) }
  const value = (t: Tag, name: string) => { const i = xml.slice(t.at, t.end).search(new RegExp(`\\b${name}\\s*=`)); return t.at + i + xml.slice(t.at + i).search(/["']/) + 1 }
  const maps = new Map<string, { columns: Set<string>; open: boolean }>(), parts = new Set<string>(), seen = new Set<string>()
  tags.forEach((t, i) => {
    if (t.close) return
    const id = t.attrs['id']
    if (t.name === 'sql' && id) parts.add(id)
    if (t.name === 'resultMap' && id) {
      const inside: Tag[] = []
      if (!t.self) for (let k = i + 1; k < tags.length && !(tags[k]!.close && tags[k]!.name === 'resultMap'); k++) inside.push(tags[k]!)
      maps.set(id, { columns: new Set(inside.map(x => (x.attrs['column'] ?? '').toLowerCase())), open: 'extends' in t.attrs || t.attrs['autoMapping'] === 'true' || !inside.length || inside.some(x => /^(association|collection|discriminator|constructor)$/.test(x.name)) })
    }
  })
  /** Whether a name with or without a namespace stands somewhere. */
  const there = (name: string, own: { has(n: string): boolean }) => { const dot = name.lastIndexOf('.'), space = name.slice(0, Math.max(0, dot)), id = name.slice(dot + 1); return !name || /[$#]\{/.test(name) || own.has(name) || dot > 0 && (space === ns ? own.has(id) : known === null || known.has(name) || ![...known].some(k => k.startsWith(space + '.'))) }
  tags.forEach((t, i) => {
    if (t.close) return
    if (t.name === 'include' && !there(t.attrs['refid'] ?? '', parts)) say(value(t, 'refid'), t.attrs['refid']!.length, `sql 조각 ${josa(t.attrs['refid'] ?? '', '이')} 없습니다`, 1)
    if (!STATEMENT.test(t.name)) return
    const id = t.attrs['id'] ?? '', unique = `${id} ${t.attrs['databaseId'] ?? ''}`
    if (id && seen.has(unique)) say(value(t, 'id'), id.length, `${josa(id, '이')} 이 파일에 두 번 있습니다`, 1)
    seen.add(unique)
    // iBATIS may name maps of other files with or without a namespace.
    const map = t.attrs['resultMap']
    if (!map || root.name !== 'mapper') return
    const all = map.split(',').map(m => m.trim())
    for (const m of all) if (!there(m, maps)) say(value(t, 'resultMap'), map.length, `resultMap ${josa(m, '이')} 없습니다`, 1)
    const m = all.length === 1 ? maps.get(all[0]!.startsWith(ns + '.') ? all[0]!.slice(ns.length + 1) : all[0]!) : undefined
    if (!m || m.open || t.self || t.name !== 'select') return
    const end = tags.slice(i + 1).find(x => x.close && x.name === 'select')
    for (const c of end ? columnsOf(xml.slice(t.end, end.at)) ?? [] : []) if (!m.columns.has(c.name.toLowerCase())) say(t.end + c.at, c.name.length, `resultMap에 ${josa(c.name, '이')} 없습니다`, 2)
  })
  return out
}

/** Checks all mapper files of the open projects once, then those that changed. */
export class MapperCheck {
  private found = new Map<string, { root: string; spots: Spot[] }>()
  private ids = new Map<string, Set<string>>()
  private turn = 0
  private calm = new Calm(1500, () => this.all())
  private soon = new Map<string, { root: string; text: () => string | null }>()
  private quick = new Calm(400, () => { for (const [k, d] of this.soon) { const t = d.text(); if (t !== null) this.one(d.root, k, t) } this.soon.clear(); this.changed() })
  private paths = new Map<string, string>()
  constructor(private host: Pick<Host, 'mappers' | 'read'>, private roots: () => string[], private open: (path: string) => string | null, private changed: () => void) {}
  get spots() { return [...this.found.values()].flatMap(f => f.spots) }
  /** The projects or files on the disk changed. */
  again() { this.calm.poke() }
  edited(root: string, path: string, text: () => string | null) { if (!/\.xml$/i.test(path)) return; this.paths.set(key(path), path); this.soon.set(key(path), { root, text }); this.quick.poke() }
  private one(root: string, k: string, text: string) { const spots = checkMapper(this.paths.get(k)!, text, this.ids.get(key(root)) ?? null); if (spots.length) this.found.set(k, { root, spots }); else this.found.delete(k) }
  private async all() {
    const turn = ++this.turn, roots = this.roots(), here = new Set<string>()
    for (const root of roots) {
      const all = await this.host.mappers(root).catch(() => [])
      if (turn !== this.turn) return
      this.ids.set(key(root), new Set(all.flatMap(m => m.ids.map(i => `${m.ns}.${i[0]}`))))
      for (const m of all) {
        const k = key(m.path); here.add(k); this.paths.set(k, m.path)
        const text = this.open(m.path) ?? await this.host.read(m.path).then(f => f.text, () => null)
        if (turn !== this.turn) return
        if (text !== null) this.one(root, k, text)
      }
    }
    for (const k of [...this.found.keys()]) if (!here.has(k)) this.found.delete(k)
    this.changed()
  }
}
