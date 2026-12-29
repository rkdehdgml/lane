import { type Extension, type Range, StateEffect, StateField, Text } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, gutter, GutterMarker, ViewPlugin, WidgetType } from '@codemirror/view'
import { h } from '../dom'
import { failIcon, testIcon } from '../icons'
import { sign } from './parts'
import type { LineTest, Tests } from './tests'

const SAYS = { ok: '통과', fail: '실패', error: '오류', skip: '건너뜀' } as const
class Mark extends GutterMarker {
  constructor(readonly t: LineTest) { super() }
  override eq(o: Mark) { return o.t.result === this.t.result }
  override toDOM() { const r = this.t.result; return h('span', { class: r === 'ok' ? 'ju-ok' : r === 'skip' ? 'ju-skip' : 'ju-fail', title: r ? `마지막 결과: ${SAYS[r]}` : null }, r === 'ok' ? testIcon(14) : r === 'skip' ? sign('forward', 13) : failIcon(14)) }
}
class Lens extends WidgetType {
  constructor(readonly t: LineTest, readonly indent: number, readonly run: (t: LineTest, debug: boolean) => void) { super() }
  override eq(o: Lens) { return o.t.name === this.t.name && o.t.type === this.t.type && o.t.result === this.t.result && o.indent === this.indent }
  override toDOM() {
    const { t } = this, b = (text: string, debug: boolean) => h('button', { class: 'link', 'aria-label': `${t.name} ${text}`, onmousedown: (e: Event) => e.preventDefault(), onclick: () => this.run(t, debug) }, text)
    return h('div', { class: 'ju-lens', style: `padding-left:${this.indent}ch` }, b('실행', false), b('디버그', true), t.result ? h('span', { class: t.result === 'ok' ? 'ju-ok' : t.result === 'skip' ? 'ju-skip' : 'ju-fail' }, `마지막 결과: ${SAYS[t.result]}`) : null)
  }
  override get estimatedHeight() { return 20 }
  override ignoreEvent() { return true }
}
/** For the editor of one Java file: "실행 디버그 마지막 결과" above each test, a sign beside it, and the lines that did not hold. */
export function testLens(tests: Tests, path: string, run: (t: LineTest, debug: boolean) => void): Extension {
  const again = StateEffect.define<null>()
  interface Now { above: DecorationSet; marks: Map<number, LineTest> }
  const look = (doc: Text): Now => {
    const m = tests.marks(path, doc.toString()), all: Range<Decoration>[] = [], marks = new Map<number, LineTest>()
    for (const t of m.tests) if (t.at <= doc.lines) {
      const l = doc.line(t.at), lead = /^\s*/.exec(l.text)![0]
      all.push(Decoration.widget({ widget: new Lens(t, [...lead].reduce((n, c) => n + (c === '\t' ? 4 : 1), 0), run), block: true, side: -1 }).range(l.from))
      if (t.result) marks.set(l.from, t)
    }
    for (const b of m.bad) if (b <= doc.lines) all.push(Decoration.line({ class: 'ju-badline' }).range(doc.line(b).from))
    return { above: Decoration.set(all, true), marks }
  }
  const now = StateField.define<Now>({ create: s => look(s.doc), update: (v, tr) => tr.docChanged || tr.effects.some(e => e.is(again)) ? look(tr.state.doc) : v, provide: f => EditorView.decorations.from(f, v => v.above) })
  const follow = ViewPlugin.define(view => {
    let gone = false, wait = false
    // Many results come at once; the editor hears of them together. Also right away: they may have changed while another file was shown.
    const tell = () => { if (wait) return; wait = true; setTimeout(() => { wait = false; if (!gone) view.dispatch({ effects: again.of(null) }) }, 50) }
    tests.watch.add(tell); tell()
    return { destroy: () => { gone = true; tests.watch.delete(tell) } }
  })
  return [now, follow, gutter({ class: 'ju-gutter', lineMarker: (view, line) => { const t = view.state.field(now).marks.get(line.from); return t ? new Mark(t) : null }, lineMarkerChange: u => u.startState.field(now) !== u.state.field(now) })]
}
