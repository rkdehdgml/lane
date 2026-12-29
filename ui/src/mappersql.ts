/** One statement of a mapper file. */
export interface Statement { id: string; name: string; kind: string; line: number; from: number; to: number }
export function statementsOf(xml: string): Statement[] {
  // Comments keep their length, so that places stay true.
  const text = xml.replace(/<!--[\s\S]*?-->/g, c => c.replace(/[^\n]/g, ' ')), space = /<(?:mapper|sqlMap)\b[^>]*\bnamespace\s*=\s*["']([^"']*)["']/.exec(text)?.[1] ?? '', out: Statement[] = []
  for (const m of text.matchAll(/<(select|insert|update|delete)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g)) {
    const id = /(?:^|\s)id\s*=\s*["']([^"']+)["']/.exec(m[2]!)?.[1], end = text.indexOf(`</${m[1]}`, m.index)
    if (!id || end < 0) continue
    out.push({ id, name: space && !id.startsWith(space + '.') ? `${space}.${id}` : id, kind: m[1]!, line: text.slice(0, m.index).split('\n').length, from: m.index, to: text.indexOf('>', end) + 1 })
  }
  return out
}
/** The values a statement asks for, and the SQL for given ones. An empty text counts as null. */
export function readStatement(xml: string, s: Statement): { names: string[]; sql(values: Record<string, string>): string } {
  const parse = (t: string) => { const d = new DOMParser().parseFromString(`<x>${t}</x>`, 'text/xml'); if (d.querySelector('parsererror')) throw new Error('매퍼 XML의 형식이 맞지 않아 SQL을 만들지 못했습니다.'); return d.documentElement }
  const top = parse(xml.slice(s.from, s.to)).firstElementChild!, parts = new Map<string, string>()
  for (const m of xml.matchAll(/<sql\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/sql\s*>/g)) parts.set(m[1]!, m[2]!)
  const loops = new Set<string>(), names = new Set<string>()
  const include = (e: Element, depth = 0) => {
    for (const i of [...e.getElementsByTagName('include')]) {
      const id = i.getAttribute('refid') ?? '', part = parts.get(id) ?? parts.get(id.split('.').at(-1)!)
      if (part === undefined) throw new Error(`<include refid="${id}">의 내용이 이 파일에 없습니다.`)
      if (depth > 8) throw new Error('<include>가 서로를 부르고 있습니다.')
      let text = part
      for (const p of [...i.getElementsByTagName('property')]) text = text.split('${' + p.getAttribute('name') + '}').join(p.getAttribute('value') ?? '')
      const box = parse(text); include(box, depth + 1); i.replaceWith(...[...box.childNodes].map(n => top.ownerDocument.importNode(n, true)))
    }
  }
  include(top)
  const gather = (e: Element) => {
    if (e.tagName === 'foreach') for (const a of ['item', 'index']) { const v = e.getAttribute(a); if (v) loops.add(v) }
    const see = (n: string) => { const root = n.split(/[.[]/)[0]!; if (!loops.has(root) && !/^(null|true|false|and|or|not|eq|neq|gt|lt|gte|lte|size|length)$/i.test(n)) names.add(n) }
    if (e.tagName === 'foreach') see((e.getAttribute('collection') ?? 'list').trim())
    for (const m of (e.getAttribute('test') ?? '').replace(/'[^']*'|"[^"]*"/g, ' ').matchAll(/[A-Za-z_][\w.]*(?!\s*\(|[\w.])/g)) see(m[0].replace(/\.(size|length|isEmpty|equals|trim)$/, ''))
    for (const n of e.childNodes) if (n instanceof Element) gather(n); else for (const m of (n.textContent ?? '').matchAll(/[#$]\{\s*([\w.]+)/g)) see(m[1]!)
  }
  gather(top)
  return { names: [...names], sql: values => {
    const quoted = (v: string | undefined) => v === undefined || v === '' ? 'NULL' : /^-?\d+(\.\d+)?$/.test(v) && !/^-?0\d/.test(v) ? v : `'${v.replace(/'/g, "''")}'`
    const text = (t: string, own: Record<string, string>) => t.replace(/([#$])\{\s*([\w.]+)[^}]*\}/g, (_, how: string, n: string) => { const v = own[n.split('.')[0]!] ?? values[n]; return how === '$' ? v ?? '' : quoted(v) })
    const kids = (e: Element, own: Record<string, string>): string => [...e.childNodes].map(n => n instanceof Element ? tag(n, own) : n.nodeType === 8 ? '' : text(n.textContent ?? '', own)).join('')
    const trimmed = (t: string, before: string, first: RegExp | null, last: RegExp | null, after = '') => { let b = t.trim(); if (first) b = b.replace(first, ''); if (last) b = b.replace(last, ''); return b.trim() ? ` ${before} ${b} ${after} ` : ' ' }
    const list = (s: string | null, end: boolean) => s ? new RegExp(end ? `(${esc(s)})\\s*$` : `^(${esc(s)})`, 'i') : null
    const esc = (s: string) => s.split('|').map(x => x.trim().replace(/[.*+?^${}()[\]\\]/g, '\\$&')).join('|')
    const tag = (e: Element, own: Record<string, string>): string => {
      switch (e.tagName) {
        case 'if': return holds(e.getAttribute('test') ?? '', { ...values, ...own }) ? kids(e, own) : ''
        case 'choose': { const w = [...e.children].find(c => c.tagName === 'otherwise' || c.tagName === 'when' && holds(c.getAttribute('test') ?? '', { ...values, ...own })); return w ? kids(w, own) : '' }
        case 'where': return trimmed(kids(e, own), 'WHERE', /^(AND|OR)\b/i, null)
        case 'set': return trimmed(kids(e, own), 'SET', null, /,\s*$/)
        case 'trim': return trimmed(kids(e, own), e.getAttribute('prefix') ?? '', list(e.getAttribute('prefixOverrides'), false), list(e.getAttribute('suffixOverrides'), true), e.getAttribute('suffix') ?? '')
        case 'foreach': { const all = (values[(e.getAttribute('collection') ?? 'list').trim()] ?? '').split(',').map(v => v.trim()).filter(Boolean); return all.length ? ` ${e.getAttribute('open') ?? ''}${all.map((v, i) => kids(e, { ...own, [e.getAttribute('item') ?? 'item']: v, [e.getAttribute('index') ?? 'index']: String(i) })).join(e.getAttribute('separator') ?? ' ')}${e.getAttribute('close') ?? ''} ` : ' ' }
        case 'selectKey': case 'bind': return ''
        default: return kids(e, own)
      }
    }
    return kids(top, {}).replace(/^[ \t]*\n/gm, '').replace(/^\s+|\s+$/g, '')
  } }
}
/** The tests of <if> that compare a value; what cannot be read counts as true. */
export function holds(test: string, values: Record<string, string>): boolean {
  const split = (t: string, by: RegExp) => { const out: string[] = []; let depth = 0, quote = '', from = 0; for (let i = 0; i < t.length; i++) { const c = t[i]!; if (quote) { if (c === quote) quote = ''; continue } if (c === "'" || c === '"') quote = c; else if (c === '(') depth++; else if (c === ')') depth--; else if (!depth) { const m = by.exec(t.slice(i)); if (m && (i === 0 || /[\s)'"]/.test(t[i - 1]!))) { out.push(t.slice(from, i)); from = i + m[0].length; i = from - 1 } } } out.push(t.slice(from)); return out }
  const ors = split(test, /^(or\b|\|\|)/i)
  if (ors.length > 1) return ors.some(t => holds(t, values))
  const ands = split(test, /^(and\b|&&)/i)
  if (ands.length > 1) return ands.every(t => holds(t, values))
  const t = test.trim(), not = /^(?:!(?!=)|not\b)\s*([\s\S]+)$/.exec(t)
  if (not) return !holds(not[1]!, values)
  if (/^\([\s\S]*\)$/.test(t)) return holds(t.slice(1, -1), values)
  const m = /^([\s\S]+?)\s*(==|!=|>=|<=|>|<|\beq\b|\bneq\b|\bgte\b|\blte\b|\bgt\b|\blt\b)\s*([\s\S]+)$/.exec(t)
  if (!m) { const v = values[t]; return !/^[\w.]+$/.test(t) || !!v && v !== 'false' }
  const value = (x: string): string | null => { x = x.trim(); const q = /^(['"])([\s\S]*)\1(?:\.toString\(\))?$/.exec(x); if (q) return q[2]!; if (x === 'null') return null; if (/^(-?\d+(\.\d+)?|true|false)$/.test(x)) return x; const s = /^([\w.]+)\.(size|length)(\(\))?$/.exec(x); if (s) return String((values[s[1]!] ?? '').split(',').filter(Boolean).length); const v = values[x.replace(/\.(toString|trim)\(\)$/, '')]; return v === undefined || v === '' ? null : v }
  const op = ({ eq: '==', neq: '!=', gte: '>=', lte: '<=', gt: '>', lt: '<' } as Record<string, string>)[m[2]!] ?? m[2]!, a = value(m[1]!), b = value(m[3]!), empty = (x: string | null) => x === null || x === ''
  if (op === '==') return a === b || empty(a) && empty(b)
  if (op === '!=') return !(a === b || empty(a) && empty(b))
  const [x, y] = [Number(a), Number(b)]
  return a !== null && b !== null && (op === '>' ? x > y : op === '<' ? x < y : op === '>=' ? x >= y : x <= y)
}
