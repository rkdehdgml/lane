import type { Text } from '@codemirror/state'
// Only what is used of the Language Server Protocol. Lines and characters count from 0, characters in UTF-16 like the editor.
export interface Pos { line: number; character: number }
export interface Range { start: Pos; end: Pos }
export interface TextEdit { range: Range; newText: string }
export interface Location { uri: string; range: Range }
export interface Diagnostic { range: Range; severity?: number; message: string; code?: string | number; source?: string; tags?: number[]; data?: unknown }
export type Resource = { kind: 'create'; uri: string } | { kind: 'rename'; oldUri: string; newUri: string } | { kind: 'delete'; uri: string }
export interface WorkspaceEdit { changes?: Record<string, TextEdit[]>; documentChanges?: ({ textDocument: { uri: string }; edits: TextEdit[] } | Resource)[] }
export interface Command { title: string; command: string; arguments?: unknown[] }
export interface CodeAction { title: string; kind?: string; edit?: WorkspaceEdit; command?: Command; data?: unknown; disabled?: { reason: string } }
export interface CompletionItem { label: string; labelDetails?: { detail?: string; description?: string }; kind?: number; detail?: string; documentation?: string | { value: string }; sortText?: string; filterText?: string; insertText?: string; insertTextFormat?: number; textEdit?: { newText: string; range?: Range; insert?: Range; replace?: Range }; additionalTextEdits?: TextEdit[]; data?: unknown; command?: Command; deprecated?: boolean; tags?: number[] }
export interface Signatures { signatures: { label: string; parameters?: { label: string | [number, number] }[]; activeParameter?: number }[]; activeSignature?: number; activeParameter?: number }
export interface DocSymbol { name: string; detail?: string; kind: number; range: Range; selectionRange: Range; children?: DocSymbol[] }
export type Hover = { contents: string | { value: string; language?: string; kind?: string } | (string | { value: string; language?: string })[]; range?: Range } | null

export function at(doc: Text, p: Pos) { if (p.line >= doc.lines) return doc.length; const l = doc.line(Math.max(0, p.line) + 1); return Math.min(l.to, l.from + p.character) }
export function pos(doc: Text, i: number): Pos { const l = doc.lineAt(i); return { line: l.number - 1, character: i - l.from } }
/** Edits as the editor wants them; the protocol lets several insert at one place, in their order. */
export const changes = (doc: Text, edits: TextEdit[]) => edits.map((e, i) => ({ from: at(doc, e.range.start), to: at(doc, e.range.end), insert: e.newText.replace(/\r\n?/g, '\n'), i })).sort((a, b) => a.from - b.from || a.i - b.i).map(({ i: _, ...c }) => c)

export const toUri = (path: string) => 'file:///' + path.replace(/\\/g, '/').replace(/^\/+/, '').split('/').map((s, i) => i === 0 && /^[a-z]:$/i.test(s) ? s : encodeURIComponent(s)).join('/')
export function toPath(uri: string) {
  if (!uri.startsWith('file:')) return ''
  const p = decodeURIComponent(uri.replace(/^file:\/*/, '')).replace(/\//g, '\\')
  return p.replace(/^([a-z]):/, (_, d: string) => d.toUpperCase() + ':')
}
/** All edits of files in one order, whichever of the two forms was used. */
export const steps = (e: WorkspaceEdit): NonNullable<WorkspaceEdit['documentChanges']> => e.documentChanges ?? Object.entries(e.changes ?? {}).map(([uri, edits]) => ({ textDocument: { uri }, edits }))

/** `${1:name}` and `$0` as the editor writes snippets. */
export const snippetText = (s: string) => s.replace(/\\([$}\\])|\$\{(\d+)\|([^,|]*)[^}]*\}|\$(\d+)|\$\{(\d+)\}/g, (_, plain, _n, first, bare, braced) => plain !== undefined ? plain : first !== undefined ? '${' + first + '}' : (bare ?? braced) === '0' ? '${}' : '${' + (bare ?? braced) + '}')
/** Text of a hover: code and prose, never HTML. */
export function prose(h: Hover): { code: boolean; text: string }[] {
  if (!h) return []
  return (Array.isArray(h.contents) ? h.contents : [h.contents]).flatMap(c => {
    if (typeof c !== 'string' && c.language) return [{ code: true, text: c.value }]
    return markdown(typeof c === 'string' ? c : c.value)
  }).filter(p => p.text.trim())
}
export function markdown(s: string): { code: boolean; text: string }[] {
  return s.split(/```/).map((part, i) => i % 2 ? { code: true, text: part.replace(/^\w*\n/, '').trimEnd() } : { code: false, text: part
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]*)`/g, '$1').replace(/^#+ /gm, '').replace(/\\([\\`*_{}[\]()#+\-.!<>])/g, '$1').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/^[ \t]*\* [^\n]*:\n[ \t]+\*[ \t]*$/gm, '').replace(/^([ \t]*)\* +/gm, '$1• ').replace(/\n{3,}/g, '\n\n').trim() })
}
