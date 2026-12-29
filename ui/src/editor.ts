import { type CompletionSource, autocompletion, closeBrackets, startCompletion, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab, isolateHistory, redo, toggleComment, undo } from '@codemirror/commands'
import { bracketMatching, foldGutter, foldKeymap, HighlightStyle, indentOnInput, indentUnit, syntaxHighlighting } from '@codemirror/language'
import { gotoLine, highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { Compartment, EditorSelection, EditorState, type Extension, Prec, Text, type TransactionSpec } from '@codemirror/state'
import { crosshairCursor, drawSelection, dropCursor, EditorView, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers, rectangularSelection } from '@codemirror/view'
import { MergeView, unifiedMergeView } from '@codemirror/merge'
import { tags as t } from '@lezer/highlight'
import { languageOf } from './languages'
import { phrases } from './phrases'
import { mates } from './breaks'
import { webPaint } from './webpaint'
import { barGutter, lenses } from './lens'
import type { Doc, FileInfo } from './tabs'
import type { FileText, Place } from './types'

const language = new Compartment(), readOnly = new Compartment()

// Colours are CSS variables, so changing the theme touches no state.
const colours = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.self, t.null, t.bool], color: 'var(--c-key)', fontWeight: '700' },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: 'var(--c-str)' },
  { tag: [t.annotation, t.meta, t.processingInstruction, t.attributeName], color: 'var(--c-note)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--c-com)' },
  { tag: [t.typeName, t.tagName, t.className, t.definition(t.propertyName), t.special(t.variableName)], color: 'var(--c-name)' },
  { tag: [t.number, t.atom, t.color, t.unit], color: 'var(--c-num)' },
  { tag: t.invalid, color: 'var(--red)' },
])

/** Tabs or spaces, as the file already does it. */
export function indentOf(text: string) {
  const m = /^(\t| {2,8})(?=[^\s*])/m.exec(text.slice(0, 50_000))
  return !m ? '\t' : m[1] === '\t' ? '\t' : ' '.repeat(m[1]!.length >= 4 ? 4 : 2)
}

const lock = (info: FileInfo) => EditorState.readOnly.of(!!info.readOnly)

/** `listen` hears every change, whichever file is on screen. */
export function makeState(file: FileText, listen: Parameters<typeof EditorView.updateListener.of>[0] = () => undefined, more: Extension | null = null) {
  return EditorState.create({
    doc: file.text,
    extensions: [
      // The text comes with \n only. Without this a lone \r would silently become a line break on saving.
      EditorState.lineSeparator.of('\n'),
      EditorView.clipboardInputFilter.of(s => s.replace(/\r\n?/g, '\n')),
      lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), barGutter, foldGutter(), drawSelection(), dropCursor(),
      EditorState.allowMultipleSelections.of(true), indentOnInput(), syntaxHighlighting(colours), bracketMatching(),
      rectangularSelection({ eventFilter: e => e.button === 0 && (e.altKey || Editor.block) }), crosshairCursor(), highlightActiveLine(), highlightSelectionMatches(), search({ top: true }), closeBrackets(), more ?? autocompletion(),
      keymap.of([...closeBracketsKeymap, ...completionKeymap, indentWithTab, ...searchKeymap, ...historyKeymap, ...foldKeymap, ...defaultKeymap]),
      EditorState.phrases.of(phrases), EditorState.tabSize.of(4), indentUnit.of(indentOf(file.text)),
      EditorView.contentAttributes.of({ 'aria-label': '편집기', spellcheck: 'false' }),
      EditorView.updateListener.of(listen),
      readOnly.of(lock(file)), language.of([]), mates, lenses, webPaint(file.path, file.text),
    ],
  })
}

import { commonParts } from './complete'
export { common } from './complete'
export { changes } from './lsp'
export const plainParts = (path: string, open: Parameters<typeof commonParts>[1]): Extension => [commonParts(path, open), autocompletion({ activateOnTypingDelay: 60 })]
export const textOf = (t: string) => Text.of(t.split('\n'))
export { barSpec, barsOf, hintSpec, lensSpec } from './lens'
export { breakLine, breakParts, breaksOf, breakSpec, mateSpec, nowSpec } from './breaks'
export { javaParts, showMarks } from './javaedit'
export const reloadParts = (info: FileInfo): Pick<TransactionSpec, 'effects' | 'annotations'> =>
  ({ effects: readOnly.reconfigure(lock(info)), annotations: isolateHistory.of('full') })

/** When a change takes out both ends of a selection, the ends swap places in the new text. Then only the cursor stays. */
function upright(state: EditorState, spec: TransactionSpec): TransactionSpec {
  if (!spec.changes || spec.selection || state.selection.ranges.every(r => r.empty)) return spec
  const changes = state.changes(spec.changes), after = state.selection.map(changes)
  return after.ranges.every(r => r.from <= r.to) ? spec : { ...spec, selection: EditorSelection.single(Math.min(changes.newLength, changes.mapPos(state.selection.main.head, -1))) }
}

/** The one view; tabs only swap their state in and out. */
export class Editor {
  readonly view: EditorView
  private doc: Doc | null = null
  /** Every editor on the page: a document shown in one of them changes through that one. */
  private static all = new Set<Editor>()
  get current() { return this.doc }
  constructor(parent: HTMLElement, private failed: (e: unknown) => void) {
    Editor.all.add(this)
    this.view = new EditorView({ parent })
    // The search panel takes its text on keyup only; text pasted with the mouse would miss the first Enter.
    this.view.dom.addEventListener('input', e => { if (e.target instanceof Element && e.target.matches('.cm-search .cm-textfield')) e.target.dispatchEvent(new Event('change')) })
  }

  show(doc: Doc | null) {
    if (doc === this.doc) return
    // Only an open tab is worth remembering; `state` is kept up to date by the listener.
    if (this.doc) this.doc.scroll = this.view.scrollSnapshot()
    this.doc = doc
    this.view.setState(doc ? doc.state : EditorState.create())
    // The place of the document before means nothing here, and holding on to it costs rounds of measuring.
    this.view.scrollDOM.scrollTop = this.view.scrollDOM.scrollLeft = 0
    // The editor puts the last place it heard of back when it gets the focus; the browser would tell the new one only later.
    this.view.scrollDOM.dispatchEvent(new Event('scroll'))
    if (doc?.scroll) { this.settle(); this.view.dispatch({ effects: doc.scroll }) }
  }
  /** Measures a document shown just now before it is scrolled. Both at once take more rounds than the editor allows, and the cursor is left undrawn. */
  private settle() { this.view.elementAtHeight(0) }
  apply(doc: Doc, spec: TransactionSpec) {
    spec = upright(doc.state, spec)
    const holder = doc === this.doc ? this : [...Editor.all].find(e => e.doc === doc)
    if (holder) holder.view.dispatch(spec); else doc.state = doc.state.update(spec).state
  }
  async colour(doc: Doc) {
    const pack = languageOf(doc.path).load
    if (!pack) return
    try { const l = await pack(); this.apply(doc, { effects: language.reconfigure(l) }) } catch (e) { this.failed(e) }
  }
  /** No colours, for a file looked at as nothing but text. */
  plain(doc: Doc) { this.apply(doc, { effects: language.reconfigure([]) }) }
  goTo(place: Pick<Place, 'line' | 'col' | 'endCol'>) {
    this.settle()
    const { doc } = this.view.state, line = doc.line(Math.max(1, Math.min(doc.lines, place.line)))
    const at = (col: number) => Math.min(line.to, line.from + Math.max(0, col))
    const a = at(place.col), b = at(place.endCol ?? place.col)
    this.view.dispatch({ selection: EditorSelection.single(a, b), effects: EditorView.scrollIntoView(a, { y: 'center' }) })
  }
  focus() { this.view.focus() }
  dispose() { Editor.all.delete(this); this.doc = null; this.view.destroy() }
  /** Dragging picks a block of columns, in every editor. */
  static block = false
  toggleBlock() { Editor.block = !Editor.block; document.body.classList.toggle('blockpick', Editor.block); this.view.focus(); return Editor.block }
  find() { this.view.focus(); openSearchPanel(this.view) }
  line() { this.view.focus(); gotoLine(this.view) }
  act(what: 'undo' | 'redo' | 'assist' | 'comment') { this.view.focus(); ({ undo, redo, assist: startCompletion, comment: toggleComment })[what](this.view) }
}

/** Two versions of a file side by side, only to look at. */
export function twoSides(parent: HTMLElement, path: string, old: string, text: string) {
  const side = (doc: string, name: string) => ({ doc, extensions: [EditorState.lineSeparator.of('\n'), EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': name }), lineNumbers(), highlightSpecialChars(), syntaxHighlighting(colours), EditorState.phrases.of(phrases), EditorState.tabSize.of(4), language.of([])] })
  const view = new MergeView({ parent, a: side(old, '바꾸기 전'), b: side(text, '바꾼 후'), gutter: false, highlightChanges: false, collapseUnchanged: { margin: 3, minSize: 6 }, diffConfig: { scanLimit: 2000, timeout: 1000 } })
  void languageOf(path).load?.().then(l => { for (const v of [view.a, view.b]) v.dispatch({ effects: language.reconfigure(l) }) }, e => console.warn(e))
  return view
}

/** Two versions of a file in one text: lines taken out above those put in, unchanged stretches folded. */
export function compare(parent: HTMLElement, path: string, old: string, text: string) {
  const view = new EditorView({ parent, state: EditorState.create({ doc: text, extensions: [
    EditorState.lineSeparator.of('\n'), EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': '비교' }), lineNumbers(), highlightSpecialChars(), drawSelection(), syntaxHighlighting(colours), search({ top: true }), keymap.of([...searchKeymap, ...defaultKeymap]), EditorState.phrases.of(phrases), EditorState.tabSize.of(4), language.of([]),
    unifiedMergeView({ original: old, mergeControls: false, collapseUnchanged: { margin: 4, minSize: 8 }, diffConfig: { scanLimit: 2000, timeout: 1000 } }),
  ] }) })
  void languageOf(path).load?.().then(l => view.dispatch({ effects: language.reconfigure(l) }), e => console.warn(e))
  return view
}

/** A small editor for SQL; Ctrl+Enter runs. */
export function sqlView(parent: HTMLElement, text: string, names: () => string[], run: () => void) {
  const path = 'query.sql', own: CompletionSource = c => { const w = c.matchBefore(/[\w$가-힣]+$/); return w || c.explicit ? { from: w?.from ?? c.pos, options: names().map(label => ({ label, type: 'property', boost: 20 })), validFor: /^[\w$가-힣]*$/ } : null }
  const view = new EditorView({ parent, state: EditorState.create({ doc: text, extensions: [EditorState.lineSeparator.of('\n'), EditorView.clipboardInputFilter.of(s => s.replace(/\r\n?/g, '\n')), EditorView.contentAttributes.of({ 'aria-label': 'SQL', spellcheck: 'false' }), Prec.highest(keymap.of([{ key: 'Ctrl-Enter', run: () => { run(); return true } }])), lineNumbers(), history(), drawSelection(), syntaxHighlighting(colours), bracketMatching(), closeBrackets(), search({ top: true }), highlightActiveLine(), highlightSelectionMatches(),
    keymap.of([...closeBracketsKeymap, ...completionKeymap, indentWithTab, ...searchKeymap, ...historyKeymap, ...defaultKeymap]), EditorState.phrases.of(phrases), EditorState.tabSize.of(4), plainParts(path, () => []), EditorState.languageData.of(() => [{ autocomplete: own }]), language.of([])] }) })
  void languageOf(path).load?.().then(l => view.dispatch({ effects: language.reconfigure(l) }), e => console.warn(e))
  return view
}

/** A text to look at, coloured by what the name says. */
export function readView(parent: HTMLElement, name: string, text: string) {
  const view = new EditorView({ parent, state: EditorState.create({ doc: text, extensions: [EditorState.readOnly.of(true), EditorView.contentAttributes.of({ 'aria-label': '내용' }), lineNumbers(), foldGutter(), highlightSpecialChars(), drawSelection(), syntaxHighlighting(colours), search({ top: true }), keymap.of([...searchKeymap, ...defaultKeymap]), EditorState.phrases.of(phrases), language.of([])] }) })
  void languageOf(name).load?.().then(l => view.dispatch({ effects: language.reconfigure(l) }), e => console.warn(e))
  return view
}

export function placeOf(doc: Doc): Place {
  const { state } = doc, head = state.selection.main.head, line = state.doc.lineAt(head)
  return { path: doc.path, line: line.number, col: head - line.from }
}
