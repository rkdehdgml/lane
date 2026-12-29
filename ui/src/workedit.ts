import { Text, type ChangeSpec } from '@codemirror/state'
import { changes, steps, type TextEdit, toPath, type WorkspaceEdit } from './lsp'
import { base, folder, key } from './paths'
import type { Doc, Tabs } from './tabs'
import type { FileText, Host } from './types'

export interface EditNeeds {
  host: Pick<Host, 'read' | 'save' | 'create' | 'rename' | 'remove'>
  tabs: Tabs
  change(doc: Doc, changes: ChangeSpec): void
  moved(from: string, to: string): void
  /** Files written without a tab. */
  written(paths: string[]): void
}
/** Makes the edits in every file: open ones through their tab (so undo works), the others on disk. Gives the number of files. Looks at all files before it writes the first. */
export async function applyEdit(edit: WorkspaceEdit, need: EditNeeds): Promise<number> {
  const all = steps(edit), read = new Map<string, FileText>(), done = new Set<string>()
  for (const s of all) if ('edits' in s && s.edits.length) {
    const path = toPath(s.textDocument.uri), doc = need.tabs.find(path)
    if (!path) throw new Error('라이브러리의 파일은 고칠 수 없습니다.')
    const file = doc ? null : await need.host.read(path)
    const why = doc?.info.readOnly || file?.readOnly
    if (why) throw new Error(`${base(path)}: ${why}`)
    if (doc?.trouble) throw new Error(`${base(path)}: 디스크의 파일과 달라 고칠 수 없습니다. 먼저 다시 읽으세요.`)
    if (file) read.set(key(path), file)
  }
  const written: string[] = []
  for (const s of all) {
    if ('edits' in s) {
      if (!s.edits.length) continue
      const path = toPath(s.textDocument.uri), doc = need.tabs.find(path)
      if (doc) {
        const clean = !doc.dirty
        need.change(doc, changes(doc.state.doc, s.edits))
        // A tab that is not on screen does not notice by itself, and a tab without changes is not saved.
        need.tabs.touched(doc)
        if (clean) await need.tabs.save(doc)
      } else {
        const file = read.get(key(path)) ?? await need.host.read(path)
        const text = replaced(file.text, s.edits), stamp = await need.host.save({ ...file, text })
        read.set(key(path), { ...file, text, stamp })
        written.push(path)
      }
      done.add(key(path))
    } else if (s.kind === 'create') { const p = toPath(s.uri); await need.host.create(folder(p), base(p), false, ''); done.add(key(p)) }
    else if (s.kind === 'delete') { await need.host.remove(toPath(s.uri)); done.add(key(toPath(s.uri))) }
    else {
      const from = toPath(s.oldUri), to = toPath(s.newUri), f = read.get(key(from))
      await need.host.rename(from, to)
      if (f) { read.delete(key(from)); read.set(key(to), { ...f, path: to }) }
      need.moved(from, to)
      done.delete(key(from)); done.add(key(to))
    }
  }
  if (written.length) need.written(written)
  return done.size
}
export function replaced(text: string, edits: TextEdit[]) {
  const doc = Text.of(text.split('\n'))
  let out = '', last = 0
  for (const c of changes(doc, edits)) { out += text.slice(last, c.from) + c.insert; last = c.to }
  return out + text.slice(last)
}
