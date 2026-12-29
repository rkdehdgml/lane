import type { DocSymbol, TextEdit, WorkspaceEdit } from './lsp'
import { steps, toPath, toUri } from './lsp'
import { key } from './paths'
import { Rpc } from './rpc'
import type { Host } from './types'

export interface Spot { path: string; line: number; col: number }
export interface LinkRow { state: 'OK' | 'MISSING' | 'UNKNOWN'; name: string; result: string; column: string; note: string; jsp: Spot | null; mapper: Spot | null }
export interface LinkReport { title: string; message: string; rows: LinkRow[] }
export interface NamePlan { edits: { from: Spot; to: Spot; text: string; what: string }[]; doubts: { at: Spot; why: string }[] }
export type Ask = <T>(method: string, params: object) => Promise<T>

/** The helper that reads a whole project. Started when asked, ended after a minute without work. */
export class Tools {
  private rpc: Promise<Rpc> | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private busy = 0
  constructor(private host: Pick<Host, 'db'>) {}
  readonly ask: Ask = async <T>(method: string, params: object) => {
    clearTimeout(this.timer)
    this.busy++
    try {
      const rpc = await (this.rpc ??= (async () => { const r = new Rpc(); r.ended = () => { this.rpc = null }; try { await r.open((h, e) => this.host.db.start(h, e)); return r } catch (e) { this.rpc = null; throw e } })())
      return await rpc.ask<T>(method, params)
    } finally { if (!--this.busy) this.timer = setTimeout(() => this.stop(), 60_000) }
  }
  stop() { clearTimeout(this.timer); const r = this.rpc; this.rpc = null; void r?.then(r => r.stop(), () => undefined) }
}

/** What a rename in Java means for mappers and pages; null when it means nothing there. */
export interface Named { kind: 'property' | 'method' | 'type'; owner: string; old: string }
const CLASS = 5, METHOD = 6, FIELD = 8, ENUM = 10, INTERFACE = 11
/** Finds the renamed thing in the symbols of the file that declares it. */
export function named(symbols: DocSymbol[], line: number, character: number, old: string): Named | null {
  const pack = symbols.find(s => s.kind === 4)?.name ?? ''
  const look = (all: DocSymbol[], up: string, holder: DocSymbol | null): Named | null => {
    for (const s of all) {
      const name = s.name.replace(/[(<\s].*$/s, ''), full = up + name, r = s.selectionRange, type = [CLASS, ENUM, INTERFACE, 23].includes(s.kind)
      if (name === old && r.start.line === line && r.start.character <= character && character <= r.end.character) {
        if (type) return { kind: 'type', owner: full, old }
        const owner = up.replace(/[.$]$/, '')
        if (s.kind === METHOD && holder?.kind === INTERFACE) return { kind: 'method', owner, old }
        // Java itself renames the getter and the setter along.
        if (s.kind === FIELD && holder?.kind !== ENUM) return { kind: 'property', owner, old }
        return null
      }
      if (type) { const inner = look(s.children ?? [], full + '$', s); if (inner) return inner }
    }
    return null
  }
  return look(symbols, pack ? pack + '.' : '', null)
}
/** Both edits as one. Every range counts in the texts as they are now, so edits of one file have to stand together, before that file moves. */
export function joined(java: WorkspaceEdit, plan: NamePlan): WorkspaceEdit {
  const all = steps(java).map(s => 'edits' in s ? { ...s, edits: [...s.edits] } : s)
  const more = new Map<string, { path: string; edits: TextEdit[] }>(), p = (s: Spot) => ({ line: s.line - 1, character: s.col })
  for (const e of plan.edits) { const k = key(e.from.path), m = more.get(k) ?? { path: e.from.path, edits: [] }; m.edits.push({ range: { start: p(e.from), end: p(e.to) }, newText: e.text }); more.set(k, m) }
  const first: typeof all = []
  for (const [k, m] of more) {
    const there = all.find(s => 'edits' in s && key(toPath(s.textDocument.uri)) === k)
    // A place both found is changed once.
    if (there && 'edits' in there) there.edits.push(...m.edits.filter(e => !there.edits.some(o => o.range.start.line === e.range.start.line && o.range.start.character <= e.range.end.character && e.range.start.character <= o.range.end.character)))
    else first.push({ textDocument: { uri: toUri(m.path) }, edits: m.edits })
  }
  return { documentChanges: [...first, ...all] }
}
