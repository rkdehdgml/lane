import type { HttpAsk } from './types'

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
/** One request of a text; `from` and `to` are the ends of its part, `at` is the start of the line with the address. */
export interface Asked { from: number; to: number; at: number; title: string; method: string; url: string; headers: string; body: string }

/** The requests of a text, parted by lines that begin with ###. A part without an address is left out. */
export function requestsOf(text: string): Asked[] {
  const out: Asked[] = [], starts = [0]
  for (const m of text.matchAll(/^###.*$/gm)) if (m.index) starts.push(m.index)
  for (const [i, from] of starts.entries()) {
    const to = starts[i + 1] ?? text.length, lines: { text: string; at: number }[] = []
    let at = from
    for (const l of text.slice(from, to).split('\n')) { lines.push({ text: l.replace(/\r$/, ''), at }); at += l.length + 1 }
    let n = 0
    const title = lines[0]!.text.startsWith('###') ? lines[n++]!.text.slice(3).trim() : ''
    const note = (s: string) => /^\s*(#|\/\/)/.test(s)
    while (lines[n] && (!lines[n]!.text.trim() || note(lines[n]!.text))) n++
    const first = lines[n]
    if (!first) continue
    const m = /^\s*(?:([A-Za-z]+)\s+)?(.*?)(?:\s+HTTP\/[\d.]+)?\s*$/.exec(first.text)!
    let url = m[2]!
    n++
    // A long query may go on in indented lines.
    while (lines[n] && /^\s+[?&]/.test(lines[n]!.text)) url += lines[n++]!.text.trim()
    const headers: string[] = []
    while (lines[n]?.text.trim()) { if (!note(lines[n]!.text)) headers.push(lines[n]!.text.trim()); n++ }
    out.push({ from, to, at: first.at, title, method: (m[1] ?? 'GET').toUpperCase(), url, headers: headers.join('\n'), body: lines.slice(n + 1).map(l => l.text).join('\n').trimEnd() })
  }
  return out
}
/** The request the cursor stands in, else the one before it. */
export function requestAt(text: string, at: number) { const all = requestsOf(text); return all.find(r => at >= r.from && at < r.to) ?? all.filter(r => r.from <= at).at(-1) ?? all[0] ?? null }

/** One `name: value` in each line. */
export function headerLines(text: string): [string, string][] {
  return text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#')).map(l => { const i = l.indexOf(':'); if (i < 1) throw new Error(`헤더는 '이름: 값'으로 적으세요. 본문은 빈 줄 다음에 적습니다: ${l}`); return [l.slice(0, i).trim(), l.slice(i + 1).trim()] })
}
/** An address without a server gets that of the environment. */
export const absolute = (url: string, base: string) => url.startsWith('/') ? base.replace(/\/+$/, '') + url : url

/** What is sent for a request; the reason why not comes as an error. */
export function askOf(r: Asked, base: string, follow: boolean): HttpAsk {
  if (!METHODS.includes(r.method)) throw new Error(`모르는 방식입니다: ${r.method} (${METHODS.join(', ')} 중 하나를 적으세요)`)
  const url = absolute(r.url, base), open = /\{([^}/]*)\}/.exec(url)
  if (open) throw new Error(`주소의 ${open[0]}를 실제 값으로 바꾸세요.`)
  return { method: r.method, url, headers: headerLines(r.headers), body: r.body, follow, seconds: 60 }
}

export interface HttpEnv { name: string; /** "" is the server that was started here last */ url: string }
/** The environments of a project and the one that is chosen. */
export interface HttpEnvs { on: string; all: HttpEnv[] }
/** For store.ts: what was saved, or nothing when it is broken. */
export function savedEnvs(v: unknown): Record<string, HttpEnvs> {
  if (!v || typeof v !== 'object') return {}
  return Object.fromEntries(Object.entries(v as Record<string, HttpEnvs>).filter(([, e]) => typeof e?.on === 'string' && Array.isArray(e.all)).slice(-20)
    .map(([k, e]) => [k, { on: e.on, all: e.all.filter(x => typeof x?.name === 'string' && typeof x.url === 'string').map(({ name, url }) => ({ name, url })).slice(0, 20) }] as const).filter(([, e]) => e.all.length))
}
/** Requests that go to one server go to the other one afterwards. Returns only what changes. */
export function moved(text: string, from: string, to: string) {
  const a = from.replace(/\/+$/, ''), b = to.replace(/\/+$/, ''), out: { from: number; to: number; insert: string }[] = []
  if (!a || a === b) return out
  for (const r of requestsOf(text)) {
    const at = text.indexOf(a, r.at), end = text.indexOf('\n', r.at), next = text[at + a.length]
    if (at >= 0 && (end < 0 || at < end) && r.url.startsWith(a) && (next === undefined || /[/?#\s]/.test(next))) out.push({ from: at, to: at + a.length, insert: b })
  }
  return out
}
