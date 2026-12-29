import { autocompletion, type Completion, selectedCompletion, type CompletionContext, type CompletionResult, type CompletionSource, snippet } from '@codemirror/autocomplete'
import { type Diagnostic as Mark, lintGutter, setDiagnostics } from '@codemirror/lint'
import { type EditorState, type Extension, Prec, StateEffect, StateField, type Text } from '@codemirror/state'
import { EditorView, hoverTooltip, keymap, showTooltip, type Tooltip, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { h } from './dom'
import type { Java } from './java'
import { at, changes, type CompletionItem, type Diagnostic, markdown, prose, type Signatures, snippetText } from './lsp'
import type { Doc } from './tabs'

const severities = ['error', 'warning', 'info', 'hint'] as const
export const marks = (doc: Text, all: Diagnostic[]): Mark[] => all.map(d => {
  let from = at(doc, d.range.start), to = at(doc, d.range.end)
  if (from === to) { if (to < doc.length) to++; else if (from) from-- }
  return { from, to, severity: d.tags?.includes(1) ? 'hint' as const : severities[(d.severity ?? 1) - 1] ?? 'info', message: d.message, ...d.tags?.includes(1) && { markClass: 'cm-unused' }, ...d.tags?.includes(2) && { markClass: 'cm-old' } }
}).sort((a, b) => a.from - b.from)
export const showMarks = (state: EditorState, all: Diagnostic[]) => setDiagnostics(state, marks(state.doc, all))

const kinds: Record<number, string> = { 2: 'method', 3: 'function', 4: 'method', 5: 'property', 6: 'variable', 7: 'class', 8: 'interface', 9: 'namespace', 10: 'property', 13: 'enum', 14: 'keyword', 15: 'text', 20: 'constant', 21: 'constant', 22: 'class' }
const words = (parts: { code: boolean; text: string }[], cls: string) => h('div', { class: cls }, ...parts.map(p => h(p.code ? 'pre' : 'p', null, p.text)))

export function javaParts(java: Java, now: () => Doc | null, other: CompletionSource, go: (doc: Doc, i: number) => void, /** the statement behind a method of a class */ sql: (owner: string, method: string) => Promise<{ file: string; id: string } | null> = async () => null): Extension {
  const items = new WeakMap<Completion, CompletionItem>()
  const option = (item: CompletionItem, i: number): Completion => { const c = made(item, i); items.set(c, item); return c }
  const made = (item: CompletionItem, i: number): Completion => ({
    label: item.filterText ?? item.label.replace(/[(\s].*$/s, ''), displayLabel: item.label + (item.labelDetails?.detail ?? ''), type: kinds[item.kind ?? 1] ?? 'text', boost: Math.max(-99, 99 - i),
    ...(item.labelDetails?.description ?? item.detail) && { detail: item.labelDetails?.description ?? item.detail },
    info: async () => { try {
      const r = await java.resolve(item), d = r.documentation, sign = /([\w$]+)\.([\w$]+)(\([^)]*\))/.exec(r.detail ?? ''), found = java.java && (item.kind === 2 || item.kind === 3) && sign ? await sql(sign[1]!, sign[2]!).catch(() => null) : null
      if (!d && !found && !sign) return null
      const box = words(d ? markdown(typeof d === 'string' ? d : d.value) : [], 'jdoc')
      if (sign && java.java) box.prepend(h('p', null, h('b', null, sign[2]!), sign[3]!))
      if (found) box.append(h('p', null, h('b', null, '연결된 SQL')), h('pre', null, `${found.file}\nid="${found.id}"`))
      return box
    } catch { return null } },
    apply: (view, completion, from, to) => void put(view, completion, item, from, to),
  })
  /** Puts the text in at once; an import it needs follows when the server has named it. */
  async function put(view: EditorView, completion: Completion, item: CompletionItem, from: number, to: number) {
    const text = item.textEdit?.newText ?? item.insertText ?? item.label
    // It may begin before the word, as with $name.
    const r = item.textEdit && 'range' in item.textEdit ? item.textEdit.range : undefined
    if (r && r.start.line === view.state.doc.lineAt(from).number - 1) from = Math.min(from, at(view.state.doc, r.start))
    if (item.insertTextFormat === 2) snippet(snippetText(text))(view, completion, from, to)
    else view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.complete' })
    let more = item.additionalTextEdits
    const start = view.state.doc
    if (!more?.length) try { more = (await java.resolve(item)).additionalTextEdits } catch { return }
    if (!more?.length) return
    // Imports stand above; they fit as long as nothing above the inserted text was changed meanwhile.
    const head = start.lineAt(from).number - 1
    if (more.every(e => e.range.end.line < head) && (view.state.doc === start || view.state.doc.sliceString(0, start.line(Math.max(1, head)).to) === start.sliceString(0, start.line(Math.max(1, head)).to))) view.dispatch({ changes: changes(view.state.doc, more) })
  }
  async function source(c: CompletionContext): Promise<CompletionResult | null> {
    const doc = now(), word = c.matchBefore(/[\w$가-힣]*/)!, char = c.state.sliceDoc(word.from - 1, word.from)
    if (!doc) return null
    if (!java.can(doc.path)) return other(c)
    if (!c.explicit && !word.text && !(char && java.triggers.includes(char))) return null
    // Until the server is ready, and when it is switched off, keywords and names are better than nothing.
    // The small servers are ready in a moment: that is waited for.
    if (java.state !== 'ready') { const up = java.start().catch(() => undefined); if (!java.java) await Promise.race([up, new Promise(r => setTimeout(r, 1500))]); if ((java.state as string) !== 'ready') return c.aborted ? null : other(c) }
    const stop = new AbortController()
    c.addEventListener('abort', () => stop.abort())
    try {
      const got = await java.complete(doc, c.pos, word.text ? '' : char && java.triggers.includes(char) ? char : '', stop.signal)
      const items = got.items.sort((a, b) => (a.sortText ?? a.label) < (b.sortText ?? b.label) ? -1 : 1)
      if (!items.length && !java.java) return other(c)
      return { from: word.from, options: items.map(option), getMatch: (_c, on) => on ?? [], ...!got.isIncomplete && { validFor: /^[\w$가-힣]*$/ } }
    } catch { return c.aborted ? null : other(c) }
  }

  /** What Enter puts in, under the list. */
  const foot = ViewPlugin.define(view => {
    const draw = () => {
      const list = view.dom.querySelector('.cm-tooltip-autocomplete'), c = selectedCompletion(view.state), item = c && items.get(c)
      if (!list || !item) return
      const args = item.insertTextFormat === 2 ? [...(item.textEdit?.newText ?? item.insertText ?? '').matchAll(/\$\{\d+:([^}]+)\}/g)].map(m => m[1]!).filter(a => /^[\w$.]+$/.test(a) && new RegExp(`\\b${a.replace(/[$.]/g, '\\$&')}\\b`).test(view.state.sliceDoc(0, view.state.selection.main.head))) : []
      const text = args.length ? `현재 변수 ${args.join(', ')}를 인자로 채웁니다. Enter로 입력` : 'Enter로 입력'
      const at = list.querySelector('.cm-foot') ?? list.appendChild(h('div', { class: 'cm-foot' }))
      if (at.textContent !== text) at.textContent = text
    }
    let asked = 0
    return { update() { cancelAnimationFrame(asked); asked = requestAnimationFrame(draw) }, destroy() { cancelAnimationFrame(asked) } }
  })

  const setHelp = StateEffect.define<Tooltip | null>()
  const help = StateField.define<Tooltip | null>({
    create: () => null,
    update: (v, tr) => { for (const e of tr.effects) if (e.is(setHelp)) return e.value; return v && tr.docChanged ? { ...v, pos: tr.changes.mapPos(v.pos) } : v },
    provide: f => showTooltip.from(f),
  })
  const sign = (s: Signatures) => {
    const g = s.signatures[s.activeSignature ?? 0]!, p = g.parameters?.[g.activeParameter ?? s.activeParameter ?? 0]?.label
    const from = p === undefined ? -1 : typeof p === 'string' ? g.label.indexOf(p) : p[0], to = p === undefined || from < 0 ? from : typeof p === 'string' ? from + p.length : p[1]
    return h('div', { class: 'jsign' }, ...from < 0 ? [g.label] : [g.label.slice(0, from), h('b', null, g.label.slice(from, to)), g.label.slice(to)], s.signatures.length > 1 ? h('span', { class: 'side' }, `  (${(s.activeSignature ?? 0) + 1}/${s.signatures.length})`) : null)
  }
  const helper = ViewPlugin.define(view => {
    let timer: ReturnType<typeof setTimeout> | undefined, turn = 0
    const ask = () => { clearTimeout(timer); timer = setTimeout(async () => {
      const doc = now(), mine = ++turn, i = view.state.selection.main.head
      if (!doc) return
      let s: Signatures | null = null
      try { s = await java.signature(doc, i) } catch { /* nothing to show */ }
      if (mine === turn) view.dispatch({ effects: setHelp.of(s?.signatures.length ? { pos: Math.min(i, view.state.doc.length), above: true, create: () => ({ dom: sign(s) }) } : null) })
    }, 120) }
    return {
      update(u: ViewUpdate) {
        if (!u.docChanged && !u.selectionSet) return
        let typed = ''
        if (u.transactions.some(t => t.isUserEvent('input'))) u.changes.iterChanges((_a, _b, _c, _d, s) => { typed += s.toString() })
        if (/[(,]/.test(typed) || u.state.field(help)) ask()
      },
      destroy() { clearTimeout(timer); turn++ },
    }
  })
  const hover = hoverTooltip(async (view, i) => {
    const doc = now()
    if (!doc || !java.can(doc.path) || java.state !== 'ready' || !/[\w$]/.test(view.state.sliceDoc(i, i + 1))) return null
    let parts: ReturnType<typeof prose>
    try { parts = prose(await java.hover(doc, i)) } catch { return null }
    return parts.length ? { pos: i, above: true, create: () => ({ dom: words(parts, 'jdoc') }) } : null
  }, { hoverTime: 450 })
  return [
    autocompletion({ override: [source], activateOnTypingDelay: 60, maxRenderedOptions: 80, icons: true }), lintGutter(), hover, help, helper, foot,
    Prec.high(keymap.of([{ key: 'Escape', run: v => { if (!v.state.field(help)) return false; v.dispatch({ effects: setHelp.of(null) }); return true } }])),
    EditorView.domEventHandlers({ mousedown: (e, view) => {
      if (e.button !== 0 || !e.ctrlKey || e.altKey || e.shiftKey) return false
      const i = view.posAtCoords({ x: e.clientX, y: e.clientY }), doc = now()
      if (i === null || !doc || !/[\w$]/.test(view.state.sliceDoc(Math.max(0, i - 1), i + 1))) return false
      e.preventDefault(); go(doc, i)
      return true
    } }),
  ]
}
