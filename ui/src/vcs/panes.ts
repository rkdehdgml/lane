import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { Chunk, MergeView } from '@codemirror/merge'
import { search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorState, type Extension, RangeSetBuilder, StateEffect, StateField, Text } from '@codemirror/state'
import { Decoration, type DecorationSet, drawSelection, EditorView, highlightActiveLine, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { indentOf, readView } from '../editor'
import { languageOf } from '../languages'
import { phrases } from '../phrases'
import type { Panes } from './host'

// The colours of ../editor.ts, which keeps its own to itself.
const colours = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.self, t.null, t.bool], color: 'var(--c-key)', fontWeight: '700' },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: 'var(--c-str)' },
  { tag: [t.annotation, t.meta, t.processingInstruction, t.attributeName], color: 'var(--c-note)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--c-com)' },
  { tag: [t.typeName, t.tagName, t.className, t.definition(t.propertyName), t.special(t.variableName)], color: 'var(--c-name)' },
  { tag: [t.number, t.atom, t.color, t.unit], color: 'var(--c-num)' },
])
const shared = (label: string, language: Compartment): Extension => [
  EditorState.lineSeparator.of('\n'), EditorView.contentAttributes.of({ 'aria-label': label, tabindex: '0', spellcheck: 'false' }), lineNumbers(), highlightSpecialChars(), drawSelection(), syntaxHighlighting(colours),
  search({ top: true }), EditorState.phrases.of(phrases), EditorState.tabSize.of(4), language.of([]),
]
const fixed: Extension = [EditorState.readOnly.of(true), EditorView.editable.of(false), keymap.of([...searchKeymap, ...defaultKeymap])]
const colour = (path: string, language: Compartment, views: EditorView[]) => void languageOf(path).load?.().then(l => { for (const v of views) v.dispatch({ effects: language.reconfigure(l) }) }, e => console.warn(e))

const setMarks = StateEffect.define<[number, number][]>()
const lineMark = Decoration.line({ class: 'vc-mark' })
function marked(doc: Text, marks: [number, number][]) {
  const b = new RangeSetBuilder<Decoration>()
  for (const [from, to] of marks) for (let n = Math.max(1, from); n <= Math.min(to, doc.lines); n++) { const at = doc.line(n).from; b.add(at, at, lineMark) }
  return b.finish()
}
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (v, tr) => { for (const e of tr.effects) if (e.is(setMarks)) return marked(tr.state.doc, e.value); return v.map(tr.changes) },
  provide: f => EditorView.decorations.from(f),
})
const quick = { scanLimit: 2000, timeout: 1000 }

export const panes: Panes = {
  diff(parent, path, old, text) {
    const language = new Compartment(), side = (doc: string, label: string) => ({ doc, extensions: [shared(label, language), fixed] })
    const view = new MergeView({ parent, a: side(old, '이전 내용'), b: side(text, '새 내용'), gutter: false, collapseUnchanged: { margin: 4, minSize: 8 }, diffConfig: quick })
    colour(path, language, [view.a, view.b])
    return view
  },
  read: (parent, name, text) => readView(parent, name, text),
  pane(parent, path, label, text, lines, typed) {
    const language = new Compartment()
    const free: Extension = [history(), indentOnInput(), bracketMatching(), highlightActiveLine(), indentUnit.of(indentOf(text)), EditorView.clipboardInputFilter.of(s => s.replace(/\r\n?/g, '\n')), keymap.of([indentWithTab, ...searchKeymap, ...historyKeymap, ...defaultKeymap]), EditorView.updateListener.of(u => { if (u.docChanged) typed?.() })]
    const view = new EditorView({ parent, state: EditorState.create({ doc: text, extensions: [shared(label, language), marks, typed ? free : fixed] }) })
    const show = (l: [number, number][]) => view.dispatch({ effects: [setMarks.of(l), ...l[0] ? [EditorView.scrollIntoView(view.state.doc.line(Math.min(l[0][0], view.state.doc.lines)).from, { y: 'center' })] : []] })
    show(lines)
    colour(path, language, [view])
    return { text: () => view.state.doc.toString(), destroy: () => view.destroy(), set: (s, l) => { view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: s } }); show(l) } }
  },
  differ(a, b) {
    const x = Text.of(a.split('\n')), y = Text.of(b.split('\n')), out = { a: [] as [number, number][], b: [] as [number, number][] }
    const lines = (doc: Text, from: number, to: number): [number, number][] => to > from ? [[doc.lineAt(Math.min(from, doc.length)).number, doc.lineAt(Math.min(Math.max(from, to - 1), doc.length)).number]] : []
    for (const c of Chunk.build(x, y, quick)) { out.a.push(...lines(x, c.fromA, c.toA)); out.b.push(...lines(y, c.fromB, c.toB)) }
    return out
  },
}
