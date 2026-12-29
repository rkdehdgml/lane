import { type EditorState, type Extension, Prec, type Range, RangeSet, StateEffect, StateField, type Text } from '@codemirror/state'
import { Decoration, EditorView, gutter, GutterMarker, WidgetType } from '@codemirror/view'
import { tell } from './layers'

class Dot extends GutterMarker {
  constructor(readonly condition: string, readonly off = false) { super() }
  override eq(o: Dot) { return o.condition === this.condition && o.off === this.off }
  override toDOM() { const e = document.createElement('span'); e.className = (this.condition ? 'bp cond' : 'bp') + (this.off ? ' off' : ''); e.title = this.condition ? `조건: ${this.condition}` : '중단점'; return e }
}
class Values extends WidgetType {
  constructor(readonly text: string) { super() }
  override eq(o: Values) { return o.text === this.text }
  override toDOM() { const e = document.createElement('span'); e.className = 'cm-values'; e.textContent = this.text; return e }
}
interface Point { line: number; condition: string; off?: boolean }
const setAll = StateEffect.define<Point[]>(), setNow = StateEffect.define<{ line: number; values: string }>()
const dots = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(v, tr) {
    v = v.map(tr.changes)
    for (const e of tr.effects) if (e.is(setAll)) { const { doc } = tr.state, out: Range<GutterMarker>[] = []; for (const b of e.value) if (b.line >= 1 && b.line <= doc.lines) out.push(new Dot(b.condition, b.off).range(doc.line(b.line).from)); v = RangeSet.of(out, true) }
    return v
  },
})
const now = StateField.define({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes)
    for (const e of tr.effects) if (e.is(setNow)) {
      const { line, values } = e.value
      if (line < 1 || line > tr.state.doc.lines) { v = Decoration.none; continue }
      const at = tr.state.doc.line(line)
      v = Decoration.set([Decoration.line({ class: 'cm-now' }).range(at.from), ...values ? [Decoration.widget({ widget: new Values(values), side: 1 }).range(at.to)] : []])
    }
    return v
  },
  provide: f => EditorView.decorations.from(f),
})
/** The first line from this one on where a program can stop: not empty, no comment, no import. 0 when there is none. */
export function codeLine(doc: Text, from: number) {
  let inside: '' | '*/' | '"""' = '', n = 0
  for (const text of doc.iterLines()) {
    n++
    let code = '', i = 0
    while (i < text.length) {
      if (inside) { const end = text.indexOf(inside, i); if (end < 0) break; i = end + 3 - Number(inside === '*/'); inside = ''; continue }
      if (text.startsWith('//', i)) break
      if (text.startsWith('/*', i)) { inside = '*/'; i += 2; continue }
      if (text.startsWith('"""', i)) { inside = '"""'; code += '"'; i += 3; continue }
      const word = /^(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?)/.exec(text.slice(i, i + 5000))?.[0] ?? text[i]!
      code += word; i += word.length
    }
    code = code.trim()
    if (n >= from && code && !/^(?:import|package)\b|^@[\w.]+(?:\([^)]*\))?$/.test(code)) return n
  }
  return 0
}
/** Where a press beside a line counts: at the point that stands there, else at the next line with code. */
export function breakLine(state: EditorState, line: number) {
  if (breaksOf(state).some(b => b.line === line)) return line
  return codeLine(state.doc, line)
}
export function breakParts(toggle: (line: number) => void, menu: (line: number, at: { x: number; y: number }) => void): Extension {
  const at = (v: EditorView, from: number, run: (line: number) => void) => {
    const line = v.state.doc.lineAt(from).number, to = breakLine(v.state, line)
    if (!to) tell('이 아래에는 실행할 코드가 없어 중단점을 놓을 수 없습니다.')
    // One that is there already stays: the press was not meant for it.
    else if (to === line || !breaksOf(v.state).some(b => b.line === to)) run(to)
  }
  return [dots, now, Prec.highest(gutter({ class: 'cm-breaks', markers: v => v.state.field(dots), initialSpacer: () => new Dot(''), domEventHandlers: {
    mousedown: (v, b, e) => { const m = e as MouseEvent; if (m.button !== 0) return false; m.preventDefault(); at(v, b.from, toggle); return true },
    contextmenu: (v, b, e) => { const m = e as MouseEvent; m.preventDefault(); at(v, b.from, line => menu(line, { x: m.clientX, y: m.clientY })); return true },
  } }))]
}
export const breakSpec = (all: Point[]) => ({ effects: setAll.of(all) })
export const nowSpec = (line: number, values = '') => ({ effects: setNow.of({ line, values }) })
/** The breakpoints where they are after typing. */
export function breaksOf(state: EditorState) {
  const all = new Map<number, Dot>()
  state.field(dots, false)?.between(0, state.doc.length, (from, _to, m) => { const line = state.doc.lineAt(from).number; if (!all.has(line)) all.set(line, m as Dot) })
  return [...all].map(([line, d]) => ({ line, condition: d.condition, ...d.off && { off: true } }))
}

const setMate = StateEffect.define<number>()
/** The line that says the same as one in the file beside. */
export const mates = StateField.define({
  create: () => Decoration.none,
  update(v, tr) {
    v = v.map(tr.changes)
    for (const e of tr.effects) if (e.is(setMate)) v = e.value >= 1 && e.value <= tr.state.doc.lines ? Decoration.set(Decoration.line({ class: 'cm-mate' }).range(tr.state.doc.line(e.value).from)) : Decoration.none
    return v
  },
  provide: f => EditorView.decorations.from(f),
})
export const mateSpec = (line: number) => ({ effects: setMate.of(line) })
