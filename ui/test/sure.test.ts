import { expect, it, vi } from 'vitest'
import { Java } from '../src/java'
import { History } from '../src/history'
import { inOpen } from '../src/openfind'
import { kin } from '../src/refactor'
import type { WorkspaceEdit } from '../src/lsp'
import type { FileText } from '../src/types'

const USE = 'C:\\p\\Use.java', LINE = 'String s = "가나다" + item.getTitle();'
const edit = (from: number): WorkspaceEdit => ({ changes: { 'file:///C:/p/Use.java': [{ range: { start: { line: 0, character: from }, end: { line: 0, character: from + 8 } }, newText: 'getName' }] } })
function java(encoding = 'EUC-KR', text = LINE) {
  const told: string[] = [], apply = vi.fn(async () => true)
  const j = new Java({ host: {} as never, root: () => 'C:\\p', settings: () => ({ on: true, heap: 0, idle: 1, jdk: '', maven: '' }), changed() {}, tell() {}, apply, file: async path => ({ path, text, encoding, bom: false, eol: '\n', stamp: '1', readOnly: '' }) as FileText })
  const right = text.indexOf('getTitle'), inner = j as unknown as { start(): Promise<void>; connected: boolean; rpc: unknown; take(e: WorkspaceEdit): Promise<boolean> }
  let lent = false
  inner.start = async () => undefined; inner.connected = true
  inner.rpc = { tell: (m: string, p: { textDocument: { text?: string } }) => { told.push(m); if (m.endsWith('didOpen')) lent = p.textDocument.text === text; if (m.endsWith('didClose')) lent = false }, ask: async () => edit(lent ? right : right + 3) }
  return { j, told, right, apply, take: (e: WorkspaceEdit) => inner.take(e) }
}
const at = (e: WorkspaceEdit | null) => e!.changes!['file:///C:/p/Use.java']![0]!.range.start.character
const doc = { path: 'C:\\p\\Item.java', state: { selection: { main: { head: 0 } }, doc: { lineAt: () => ({ number: 1, from: 0 }) } } } as never

it('a new name is asked for again once the server has the right text of a Korean file', async () => {
  const { j, told, right } = java()
  expect(at(await j.rename(doc, 'getName'))).toBe(right)
  j.release(); expect(told).toEqual(['textDocument/didOpen', 'textDocument/didClose'])
})
it('English lines need no second question', async () => {
  const { j, told } = java('EUC-KR', 'item.getTitle();\n// 가')
  await j.rename(doc, 'getName'); expect(told).toEqual([])
})
it('a change that cannot be asked for again is refused rather than put in the wrong place', async () => {
  const bad = java(); await expect(bad.take(edit(3))).rejects.toThrow('인코딩'); expect(bad.apply).not.toHaveBeenCalled()
  const good = java('UTF-8'); await good.take(edit(3)); expect(good.apply).toHaveBeenCalled()
})
it('names a class of a library whichever way the server writes it', () => {
  const { j } = java()
  expect(j.path('jdt://contents/java.base/java.lang/String.class?=p/%5C/usr%3Cjava.lang(String.class')).toBe('JDT:\\java.lang\\String.class')
  expect(j.path('jdt:/=p/%5C/x.jar%3Cjava.util(List.class')).toBe('JDT:\\java.util\\List.class')
})
it('places follow a renamed folder', () => {
  const h = new History(); h.visit({ path: 'C:\\p\\a\\x.java', line: 1, col: 0 }); h.visit({ path: 'C:\\p\\b.java', line: 1, col: 0 }); h.moved('C:\\p\\a', 'C:\\p\\c')
  expect(h.go(-1)!.path).toBe('C:\\p\\c\\x.java')
})
it('finds the neighbours of a method', () => {
  const r = (line: number) => ({ start: { line, character: 0 }, end: { line, character: 5 } }), s = (name: string, line: number, children = [] as never[]) => ({ name, kind: 6, range: r(line), selectionRange: r(line), children })
  const got = kin([s('A', 0, [s('getTitle()', 1), s('other()', 2)] as never[])], { line: 1, character: 2 })!
  expect([got.me.name, got.all.map(x => x.name)]).toEqual(['getTitle()', ['other()']])
})
it('searches the open files', () => { expect(inOpen([{ path: USE, text: LINE }], { text: 'ge.T', case: true, word: false, regex: true, files: '' }, 10).hits).toHaveLength(1) })
