import { type Extension, type Range, RangeSet, StateEffect, StateField, Text } from '@codemirror/state'
import { Chunk } from '@codemirror/merge'
import { Decoration, type DecorationSet, EditorView, gutter, GutterMarker, WidgetType } from '@codemirror/view'

export interface LensPart { text: string; title?: string; run?: (() => void) | undefined }
/** Small words above a line. */
export interface Lens { line: number; parts: LensPart[] }
class Row extends WidgetType {
  constructor(readonly parts: LensPart[], readonly pad: string) { super() }
  private get id() { return this.pad + this.parts.map(p => p.text + (p.run ? '!' : '')).join('|') }
  override eq(o: Row) { return o.id === this.id }
  override get estimatedHeight() { return 18 }
  override toDOM() {
    const e = document.createElement('div')
    e.className = 'cm-lens'
    e.append(this.pad)
    for (const p of this.parts) {
      const x = document.createElement(p.run ? 'button' : 'span')
      x.textContent = p.text; if (p.title) x.title = p.title
      if (p.run) { x.tabIndex = -1; x.addEventListener('mousedown', v => v.preventDefault()); x.addEventListener('click', () => p.run!()) }
      e.append(x)
    }
    return e
  }
  override ignoreEvent() { return true }
}
const setAll = StateEffect.define<Lens[]>()
const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes)
    for (const e of tr.effects) if (e.is(setAll)) {
      const { doc } = tr.state, out: Range<Decoration>[] = []
      for (const l of e.value) if (l.parts.length && l.line >= 1 && l.line <= doc.lines) { const at = doc.line(l.line); out.push(Decoration.widget({ widget: new Row(l.parts, /^\s*/.exec(at.text)![0]), block: true, side: -1 }).range(at.from)) }
      v = Decoration.set(out, true)
    }
    return v
  },
  provide: f => EditorView.decorations.from(f),
})

class Name extends WidgetType {
  constructor(readonly text: string) { super() }
  override eq(o: Name) { return o.text === this.text }
  override toDOM() { const e = document.createElement('span'); e.className = 'cm-hint'; e.textContent = this.text; return e }
}
export interface Hint { at: number; text: string }
const setHints = StateEffect.define<Hint[]>()
const hints = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes)
    for (const e of tr.effects) if (e.is(setHints)) v = Decoration.set(e.value.filter(x => x.at <= tr.state.doc.length).map(x => Decoration.widget({ widget: new Name(x.text), side: -1 }).range(x.at)), true)
    return v
  },
  provide: f => EditorView.decorations.from(f),
})
export const hintSpec = (all: Hint[]) => ({ effects: setHints.of(all) })

class Bar extends GutterMarker {
  constructor(readonly kind: 'add' | 'mod' | 'del') { super() }
  override eq(o: Bar) { return o.kind === this.kind }
  override toDOM() { const e = document.createElement('span'); e.className = `cm-bar ${this.kind}`; e.title = { add: '더한 줄', mod: '고친 줄', del: '아래에서 지운 줄' }[this.kind]; return e }
}
const setBars = StateEffect.define<{ line: number; kind: 'add' | 'mod' | 'del' }[]>()
const bars = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(v, tr) {
    v = v.map(tr.changes)
    for (const e of tr.effects) if (e.is(setBars)) { const { doc } = tr.state; v = RangeSet.of(e.value.filter(b => b.line >= 1 && b.line <= doc.lines).map(b => new Bar(b.kind).range(doc.line(b.line).from)), true) }
    return v
  },
})
export const barSpec = (all: { line: number; kind: 'add' | 'mod' | 'del' }[]) => ({ effects: setBars.of(all) })
/** Which lines were changed or added since `base`. */
export function barsOf(base: Text, now: Text) {
  const out: { line: number; kind: 'add' | 'mod' | 'del' }[] = [], end = Text.of(['', ''])
  // Lines put at the very end would otherwise count the one before them as changed.
  base = base.append(end); now = now.append(end)
  for (const c of Chunk.build(base, now, { scanLimit: 2000, timeout: 300 })) {
    if (c.fromB >= c.toB) { out.push({ line: Math.max(1, now.lineAt(Math.min(c.fromB, now.length)).number - 1), kind: 'del' }); continue }
    const kind = c.fromA >= c.toA ? 'add' as const : 'mod' as const, last = now.lineAt(Math.min(now.length, c.endB)).number
    for (let l = now.lineAt(c.fromB).number; l <= last; l++) out.push({ line: l, kind })
  }
  return out
}
export const barGutter: Extension = [bars, gutter({ class: 'cm-bars', markers: v => v.state.field(bars) })]
export const lenses: Extension = [field, hints]
export const lensSpec = (all: Lens[]) => ({ effects: setAll.of(all) })
