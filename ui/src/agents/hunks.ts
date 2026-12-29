import { invertedEffects } from '@codemirror/commands'
import { Chunk } from '@codemirror/merge'
import { type ChangeSet, type EditorState, StateEffect, StateField, Text, type Range } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view'
import { h } from '../dom'
import { icon } from '../icons'
import type { Agent } from './host'
import { agentIcon, button } from './marks'

/** `base` is the text of the editor without what the session did: whatever a person writes is in it too. `saved` is the text after a part was taken back
 *  from a file with nothing unsaved; while it stays that text, the next part may be saved as well. */
interface Shown { name: string; base: Text; chunks: readonly Chunk[]; run: Run; marks: DecorationSet; saved: Text | null }
export interface Run { agent?: Agent; keep(base: string): void; /** whether the file has nothing unsaved */ clean(): boolean; undone(wasClean: boolean): void }
interface What { name: string; base: string; /** what the session made of `base`; the editor may hold more. Left out: just what the editor holds */ now?: string; run: Run }
const set = StateEffect.define<What | null>()
/** A part of the session was taken back (or that was undone), with whether nothing else was unsaved. */
const taken = StateEffect.define<boolean>()

const lines = (t: string) => Text.of(t.split('\n'))
/** The changes from `last` to `now` are not of the session, so they belong into `base` too. Where both changed the same lines, the later ones win. As `rebase` in core/src/agents_track.rs. */
export function rebase(base: string, last: string, now: string): string {
  if (last === now) return base
  const l = lines(last), theirs = Chunk.build(l, lines(now)), own = Chunk.build(l, lines(base))
  // With a line break at the end every chunk is made of whole lines.
  const parts = [...theirs.map(c => ({ c, text: now + '\n' })), ...own.filter(c => !theirs.some(o => c.fromA === o.fromA && c.toA === o.toA || c.fromA < o.toA && o.fromA < c.toA)).map(c => ({ c, text: base + '\n' }))].sort((a, b) => a.c.fromA - b.c.fromA || a.c.toA - b.c.toA)
  const all = last + '\n'
  let out = '', at = 0
  for (const { c, text } of parts) { out += all.slice(at, c.fromA) + text.slice(c.fromB, c.toB); at = c.toA }
  return (out + all.slice(at)).replace(/\n$/, '')
}

const step = (view: EditorView, c: Chunk) => { const at = Math.min(c.fromB, view.state.doc.length); view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) }) }
class Bar extends WidgetType {
  constructor(readonly name: string, readonly n: number, readonly all: number, readonly old: string) { super() }
  override eq(o: Bar) { return o.name === this.name && o.n === this.n && o.all === this.all && o.old === this.old }
  override ignoreEvent() { return true }
  toDOM(view: EditorView) {
    const f = () => view.state.field(field, false) ?? null
    const go = (by: number) => { const c = f()?.chunks; if (c?.length) step(view, c[(this.n + by + c.length) % c.length]!) }
    const small = (name: 'back' | 'forward', text: string, by: number) => h('button', { class: 'tool small', title: text, 'aria-label': text, disabled: this.all < 2, onclick: () => go(by) }, icon(name, 12))
    const lines = this.old.split('\n'), sign = f()?.run.agent
    return h('div', { class: 'ag-hunk' }, h('div', { class: 'ag-hbar' }, sign ? agentIcon(sign) : null, h('span', null, h('b', null, this.name), ` 세션이 바꾼 부분 ${this.n + 1} / ${this.all}`), small('back', '이전 바뀐 부분', -1), small('forward', '다음 바뀐 부분', 1), h('span', { class: 'gap' }),
      button('되돌리기', () => undo(view, this.n)), button('유지', () => keep(view, this.n), { main: true })),
    this.old ? h('pre', { class: 'ag-old', title: '바뀌기 전' }, lines.slice(0, 8).join('\n') + (lines.length > 8 ? `\n… 그 밖에 ${lines.length - 8}줄` : '')) : null)
  }
}
/** A chunk ends behind its last line break, which the last line of a file does not have. */
const cut = (t: Text, from: number, to: number, more: boolean) => t.sliceString(from, Math.max(from, to - 1)) + (from !== to && more ? '\n' : '')
/** `base` with one part of the session taken over. */
const kept = (base: Text, doc: Text, c: Chunk) => base.replace(c.fromA, Math.min(base.length, c.toA), lines(cut(doc, c.fromB, c.toB, c.toA <= base.length)))
function keep(view: EditorView, n: number) {
  const s = view.state.field(field, false), c = s?.chunks[n]
  if (!s || !c) return
  const { doc } = view.state
  const base = kept(s.base, doc, c).toString()
  view.dispatch({ effects: set.of({ name: s.name, base, run: s.run }) })
  s.run.keep(base)
}
function undo(view: EditorView, n: number) {
  const s = view.state.field(field, false), c = s?.chunks[n]
  if (!s || !c || view.state.readOnly) return
  const { doc } = view.state, clean = s.run.clean() || s.saved === doc
  view.dispatch({ changes: { from: c.fromB, to: Math.min(doc.length, c.toB), insert: cut(s.base, c.fromA, c.toA, c.toB <= doc.length) }, effects: taken.of(clean), userEvent: 'revert' })
  s.run.undone(clean)
}

const added = Decoration.line({ class: 'ag-added' })
function draw(state: EditorState, name: string, base: Text, chunks: readonly Chunk[]): DecorationSet {
  const all: Range<Decoration>[] = [], { doc } = state
  chunks.forEach((c, i) => {
    const at = Math.min(c.fromB, doc.length), line = doc.lineAt(at)
    // Lines taken away at the end of the file leave nothing below them to stand above.
    const past = c.fromB > line.from
    all.push(Decoration.widget({ widget: new Bar(name, i, chunks.length, c.fromA === c.toA ? '' : base.sliceString(c.fromA, Math.max(c.fromA, c.toA - 1))), block: true, side: past ? 1 : -1 }).range(past ? line.to : line.from))
    if (c.fromB !== c.toB) for (let p = c.fromB; p < c.toB && p <= doc.length;) { const l = doc.lineAt(p); all.push(added.range(l.from)); p = l.to + 1 }
  })
  return Decoration.set(all, true)
}
function fresh(state: EditorState, v: What | null, saved: Text | null = null): Shown | null {
  if (!v) return null
  const base = lines(v.now === undefined ? v.base : rebase(v.base, v.now, state.doc.toString())), chunks = Chunk.build(base, state.doc)
  return chunks.length ? { name: v.name, base, chunks, run: v.run, marks: draw(state, v.name, base, chunks), saved } : null
}
/** What a person types is no work of the session. Where it goes into a part of the session, that part counts as taken over: taking it back would take the typing along. */
function typed(v: Shown, old: Text, doc: Text, changes: ChangeSet): Shown | null {
  let base = v.base
  const met = (c: Chunk) => { let hit = false; changes.iterChangedRanges((from, to) => { if (c.fromB === c.toB ? from < c.fromB && to > c.fromB : from < c.toB && to >= c.fromB) hit = true }); return hit }
  const rest: Chunk[] = [], all = v.chunks.map(c => ({ c, met: met(c) }))
  for (const { c, met } of all.toReversed()) if (met) base = kept(base, old, c)
  let by = 0
  for (const { c, met } of all) { const more = c.toB - c.fromB - (c.toA - c.fromA); if (met) by += more; else rest.push(new Chunk(c.changes, c.fromA + by, c.toA + by, c.fromB, c.toB, c.precise)) }
  const there = (at: number) => { let to = at; for (const c of rest) if (c.toB <= at) to = at + c.toA - c.toB; return Math.min(to, base.length) }
  const same: { from: number; to: number; insert: Text }[] = []
  changes.iterChanges((from, to, _a, _b, insert) => same.push({ from: there(from), to: there(to), insert }))
  for (const x of same.toReversed()) base = base.replace(x.from, x.to, x.insert)
  const chunks = Chunk.build(base, doc)
  return chunks.length ? { ...v, base, chunks, saved: null } : null
}
const field = StateField.define<Shown | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(set)) return fresh(tr.state, e.value, v?.saved)
    if (!v || !tr.docChanged) return v
    const back = tr.effects.find(e => e.is(taken))
    if (!back) { const now = typed(v, tr.startState.doc, tr.state.doc, tr.changes); return now && { ...now, marks: draw(tr.state, now.name, now.base, now.chunks) } }
    const chunks = Chunk.updateB(v.chunks, v.base, tr.state.doc, tr.changes)
    return chunks.length ? { ...v, chunks, saved: back.value ? tr.state.doc : null, marks: draw(tr.state, v.name, v.base, chunks) } : null
  },
  // Undo brings the part back as one of the session.
  provide: f => [EditorView.decorations.from(f, v => v?.marks ?? Decoration.none), invertedEffects.of(tr => tr.effects.some(e => e.is(taken)) ? [taken.of(false)] : [])],
})
/** Marks in an open file what a session changed; null takes the marks away. */
export function mark(state: EditorState, what: What | null) {
  if (state.field(field, false) === undefined) return what ? { effects: StateEffect.appendConfig.of(field.init(s => fresh(s, what))) } : null
  return { effects: set.of(what) }
}
export const marked = (state: EditorState) => state.field(field, false)?.chunks.length ?? 0
