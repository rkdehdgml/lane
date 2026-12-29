import { base, key } from './paths'
import type { Query, TextHit, TextHits } from './types'

/** The same search over texts that are open here, with what is not saved yet. */
export function inOpen(files: { path: string; text: string }[], q: Query, max: number): TextHits {
  const word = '[\\p{L}\\p{N}_]', masks = q.files.split(/[,;]/).map(m => m.trim()).filter(Boolean).map(m => new RegExp(`^${m.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i'))
  let re: RegExp
  try { const p = q.regex ? q.text : q.text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); re = new RegExp(q.word ? `(?<!${word})(?:${p})(?!${word})` : p, q.case ? 'gu' : 'giu') } catch { throw new Error(`정규식이 올바르지 않습니다: ${q.text}`) }
  const hits: TextHit[] = []
  let more = false
  if (q.text) for (const f of files) {
    if (masks.length && !masks.some(m => m.test(base(f.path)))) continue
    for (const [i, line] of f.text.split('\n').entries()) for (const m of line.matchAll(re)) {
      if (!m[0]) continue
      if (hits.length === max) { more = true; break }
      const cut = Math.max(0, m.index - 200)
      hits.push({ path: f.path, line: i + 1, text: line.slice(cut, m.index + m[0].length + 200), from: m.index - cut, to: m.index - cut + m[0].length })
    }
  }
  return { hits, files: new Set(hits.map(x => key(x.path))).size, more }
}

const PATIENCE = 5000
/** Off the thread of the window: a pattern like (a+)+$ can take for ever, and is then given up. */
export function findOpen(files: { path: string; text: string }[], q: Query, max: number): { hits: Promise<TextHits>; stop(): void } {
  if (!q.regex || typeof Worker === 'undefined') { try { return { hits: Promise.resolve(inOpen(files, q, max)), stop() {} } } catch (e) { return { hits: Promise.reject(e), stop() {} } } }
  const w = new Worker(new URL('./findworker.ts', import.meta.url), { type: 'module' })
  let stop = () => w.terminate()
  const hits = new Promise<TextHits>((done, fail) => {
    const t = setTimeout(() => { w.terminate(); fail(new Error('정규식이 너무 오래 걸려 멈췄습니다. 겹친 반복(예: (a+)+)을 줄이세요.')) }, PATIENCE)
    const end = () => { clearTimeout(t); w.terminate() }
    stop = () => { end(); done({ hits: [], files: 0, more: false }) }
    w.onmessage = (m: MessageEvent<{ got?: TextHits; bad?: string }>) => { end(); if (m.data.got) done(m.data.got); else fail(new Error(m.data.bad)) }
    w.onerror = e => { end(); fail(new Error(e.message || '찾지 못했습니다.')) }
    w.postMessage([files, q, max])
  })
  return { hits, stop: () => stop() }
}
