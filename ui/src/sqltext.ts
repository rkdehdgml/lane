/** Start and end of every statement; `;` ends one, unless inside quotes, comments or a PL/SQL block. */
export function statements(text: string): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  let from = 0, depth = 0, block = false, i = 0
  const push = (to: number) => { const raw = text.slice(from, to), lead = raw.length - raw.trimStart().length, t = raw.trim(); if (bare(t)) out.push({ from: from + lead, to: from + lead + t.length }) }
  while (i < text.length) {
    const c = text[i]!, two = text.slice(i, i + 2)
    if (two === '--') { const e = text.indexOf('\n', i); i = e < 0 ? text.length : e; continue }
    if (two === '/*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 2; continue }
    if (c === "'" || c === '"' || c === '`') { const e = text.indexOf(c, i + 1); i = e < 0 ? text.length : e + 1; continue }
    const w = /^[A-Za-z_][\w$]*/.exec(text.slice(i, i + 40))?.[0]
    if (w) {
      const u = w.toUpperCase()
      if (!bare(text.slice(from, i)) && (u === 'DECLARE' || u === 'BEGIN')) { block = true; depth = u === 'BEGIN' ? 1 : 0 }
      else if (/^\s*create\s+(or\s+replace\s+)?((non)?editionable\s+)?(procedure|function|package|trigger|type)\b/i.test(plain(text.slice(from, i + w.length)))) block = true
      if (block && bare(text.slice(from, i))) { if (u === 'BEGIN' || u === 'CASE' || (u === 'IF' && !/end\s+$/i.test(text.slice(0, i))) || (u === 'LOOP' && !/end\s+$/i.test(text.slice(0, i)))) depth++; else if (u === 'END') depth-- }
      i += w.length
      continue
    }
    if (c === '/' && /(^|\n)[ \t]*$/.test(text.slice(from, i)) && /^\/[ \t]*(\r?\n|$)/.test(text.slice(i))) { push(i); from = ++i; block = false; depth = 0; continue }
    if (c === ';') {
      if (!block) { push(i); from = i + 1 }
      else if (depth <= 0 && /end(\s+[\w$]+)?\s*$/i.test(plain(text.slice(from, i)))) { push(i + 1); from = i + 1; block = false; depth = 0 }
    }
    i++
  }
  push(text.length)
  return out
}
const plain = (s: string) => s.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
const bare = (s: string) => !!plain(s).trim()
/** The statement the cursor is in, or the one that ends just before it. */
export function statementAt(text: string, at: number) { const all = statements(text); return all.find(s => at >= s.from && at <= s.to + 1) ?? all.filter(s => s.to <= at).at(-1) ?? all[0] ?? null }

/** Where databases read quotes and notes differently. */
interface Dialect { /** \' stays in the text */ slash?: boolean; /** /*! runs, -- needs a space, # starts a note */ my?: boolean; /** $$ … $$ */ dollar?: boolean; /** notes in notes */ deep?: boolean; /** q'[ … ]' */ q?: boolean; /** [name] */ square?: boolean; /** // starts a note */ two?: boolean }
const DIALECTS: Dialect[] = [{}, { my: true, slash: true }, { my: true }, { dollar: true, deep: true }, { dollar: true, deep: true, slash: true }, { q: true }, { square: true, deep: true }, { dollar: true, two: true }, { two: true, slash: true }]
/** The statement without notes and without what stands in quotes; everything else keeps its order. */
function code(text: string, d: Dialect) {
  let out = '', i = 0
  const till = (end: string, from: number) => { const e = text.indexOf(end, from); return e < 0 ? text.length : e + end.length }
  while (i < text.length) {
    const c = text[i]!, two = text.slice(i, i + 2)
    if (two === '--' && (!d.my || /^\s?$/.test(text[i + 2] ?? '')) || d.my && c === '#' || d.two && two === '//') { out += ' '; const e = text.indexOf('\n', i); i = e < 0 ? text.length : e; continue }
    if (d.my && /^\/\*M?!/.test(text.slice(i, i + 4))) { out += ' '; i += /^\/\*M?!\d*/.exec(text.slice(i, i + 20))![0].length; continue }
    if (d.my && two === '*/') { out += ' '; i += 2; continue }
    if (two === '/*') {
      if (!d.deep) i = till('*/', i + 2)
      else { let n = 1; i += 2; while (n && i < text.length) { const t = text.slice(i, i + 2); if (t === '/*') { n++; i += 2 } else if (t === '*/') { n--; i += 2 } else i++ } }
      out += ' '; continue
    }
    const tag = d.dollar && c === '$' && !/[\w$]$/.test(out) ? /^\$(?:[A-Za-z_]\w*)?\$/.exec(text.slice(i, i + 80))?.[0] : undefined
    if (tag) { i = till(tag, i + tag.length); out += "''"; continue }
    if (d.q && /^n?q'/i.test(text.slice(i, i + 3)) && !/[\w$]$/.test(out)) { const at = text.indexOf("'", i) + 1, open = text[at] ?? ''; i = till(({ '[': ']', '(': ')', '{': '}', '<': '>' }[open] ?? open) + "'", at + 1); out += "''"; continue }
    if (c === "'" || c === '"' || c === '`' || d.square && c === '[') {
      const end = c === '[' ? ']' : c
      i++
      while (i < text.length && text[i] !== end) i += d.slash && text[i] === '\\' && c !== '`' ? 2 : 1
      i++; out += c === "'" ? "''" : '"x"'; continue
    }
    out += c; i++
  }
  return out
}
const only = (s: string) => /^(show|desc|describe|values)\b/i.test(s) || /^explain\b/i.test(s) && !/\banaly[sz]e\b/i.test(s)
  || /^\(*\s*(select|with)\b/i.test(s) && !/\binto\b|\bfor\s+update\b|\b(insert|update|delete|merge)\b(?!\s*\()|\btable\s*\(\s*(insert|update|delete|merge)\b|\b(drop|create|alter|truncate|grant|revoke|exec|execute)\s+[\w"[]/i.test(s)
/** Whether every statement only looks, in whatever database: a text that one of them could read as a change is one. */
export const looks = (sql: string) => DIALECTS.every(d => { const all = code(sql, d).split(';').map(s => s.trim()).filter(Boolean); return all.length > 0 && all.every(only) })
/** Whether tables may be others afterwards. */
export const reshapes = (sql: string) => code(sql, {}).split(';').some(s => /^\s*(create|drop|alter|rename|comment)\b/i.test(s))
