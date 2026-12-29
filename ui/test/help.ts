import { EditorState } from '@codemirror/state'
import { vi } from 'vitest'
import { makeState, reloadParts } from '../src/editor'
import { type Doc, Tabs, type TabsNeeds } from '../src/tabs'
import type { Entry, FileText } from '../src/types'

export const wait = (ms = 0) => new Promise(r => setTimeout(r, ms))
export function later<T>() { let done!: (v: T) => void, fail!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { done = a; fail = b }); return { promise, done, fail } }

/** A disk that refuses a save when the file changed, like the back end. */
export class Disk {
  files = new Map<string, FileText>()
  private n = 0
  put(path: string, text: string, more: Partial<FileText> = {}) { this.files.set(path, { path, text, encoding: 'UTF-8', bom: false, eol: '\n', readOnly: '', ...more, stamp: String(++this.n) }) }
  read = vi.fn(async (path: string) => { const f = this.files.get(path); if (!f) throw '파일이 없습니다'; return { ...f } })
  save = vi.fn(async (f: FileText) => { const old = this.files.get(f.path); if (!old || old.stamp !== f.stamp) throw '바뀐 파일입니다'; this.put(f.path, f.text, { encoding: f.encoding, eol: f.eol, bom: f.bom }); return this.files.get(f.path)!.stamp })
  list = vi.fn(async (dir: string): Promise<Entry[]> => [...this.files.keys()].filter(p => p.startsWith(dir + '\\')).map(p => ({ name: p.slice(dir.length + 1), path: p, dir: false })))
}
export function tabsOn(disk: Disk) {
  const need = {
    host: disk, makeState: async (f: FileText) => makeState(f), apply: (d: Doc, s: Parameters<TabsNeeds['apply']>[1]) => { d.state = d.state.update(s).state }, reloadParts,
    askUnsaved: vi.fn<TabsNeeds['askUnsaved']>(async () => 'cancel'), askConflict: vi.fn<TabsNeeds['askConflict']>(async () => 'cancel'), tell: vi.fn(), changed: vi.fn(),
  }
  const tabs = new Tabs(need)
  const type = (d: Doc, insert: string) => { d.state = d.state.update({ changes: { from: 0, insert }, userEvent: 'input' }).state; tabs.touched(d) }
  return { tabs, need, type }
}
export const text = (s: EditorState) => s.doc.toString()
