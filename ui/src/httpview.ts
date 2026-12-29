import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language'
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search'
import { EditorState, Prec, StateField } from '@codemirror/state'
import { drawSelection, EditorView, gutter, GutterMarker, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import { requestAt } from './httptext'
import { runIcon } from './icons'
import { phrases } from './phrases'

const colours = HighlightStyle.define([
  { tag: t.keyword, color: 'var(--c-key)', fontWeight: '700' }, { tag: t.comment, color: 'var(--c-com)' }, { tag: t.string, color: 'var(--c-str)' }, { tag: t.propertyName, color: 'var(--c-name)' },
])
/** Address line, headers, an empty line, the body, until the next ###. */
const language = StreamLanguage.define<{ part: 'start' | 'head' | 'body' }>({
  startState: () => ({ part: 'start' }),
  token(s, state) {
    if (s.sol()) {
      if (s.match(/^###.*/)) { state.part = 'start'; return 'comment' }
      if (state.part !== 'body' && s.match(/^\s*(#|\/\/).*/)) return 'comment'
      if (state.part === 'head' && s.match(/^[^:\s]+(?=:)/)) return 'propertyName'
    }
    if (state.part === 'start') { if (s.match(/^\s*[A-Za-z]+(?=\s)/)) return 'keyword'; s.skipToEnd(); state.part = 'head'; return 'string' }
    s.skipToEnd()
    return null
  },
  blankLine(state) { if (state.part === 'head') state.part = 'body' },
})

/** Start of the line of the request that the cursor is in; -1 for none. */
const here = (s: EditorState) => { const r = requestAt(s.doc.toString(), s.selection.main.head); return r ? s.doc.lineAt(r.at).from : -1 }
const current = StateField.define<number>({ create: here, update: (v, t) => t.docChanged || t.selection ? here(t.state) : v })
/** The green triangle before that line; a press on it sends the request. */
const arrow = new class extends GutterMarker { override toDOM() { const b = document.createElement('span'); b.className = 'hrun'; b.title = '이 요청 보내기 (Ctrl+Enter)'; b.style.cssText = 'height:100%;display:grid;place-items:center;cursor:pointer'; b.append(runIcon(13)); return b } }()
const runGutter = (run: () => void) => [current, gutter({ class: 'hruns', initialSpacer: () => arrow, lineMarker: (v, l) => l.from === v.state.field(current) ? arrow : null, lineMarkerChange: u => u.startState.field(current) !== u.state.field(current),
  domEventHandlers: { mousedown: (v, l, e) => { if ((e as MouseEvent).button || l.from !== v.state.field(current)) return false; e.preventDefault(); run(); return true } } })]

/** The editor for requests; Ctrl+Enter sends the one with the cursor. */
export function httpView(parent: HTMLElement, text: string, run: () => void) {
  return new EditorView({ parent, state: EditorState.create({ doc: text, extensions: [
    EditorState.lineSeparator.of('\n'), EditorView.clipboardInputFilter.of(s => s.replace(/\r\n?/g, '\n')), EditorView.contentAttributes.of({ 'aria-label': 'HTTP 요청', spellcheck: 'false' }),
    Prec.highest(keymap.of([{ key: 'Ctrl-Enter', run: () => { run(); return true } }])), runGutter(run), lineNumbers(), history(), drawSelection(), highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), search({ top: true }),
    language, syntaxHighlighting(colours), keymap.of([indentWithTab, ...searchKeymap, ...historyKeymap, ...defaultKeymap]), EditorState.phrases.of(phrases), EditorState.tabSize.of(4),
  ] }) })
}
