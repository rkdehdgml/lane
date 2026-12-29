import { applyEdit } from '../src/workedit'
import { toUri } from '../src/lsp'
import { undo } from '@codemirror/commands'
import { expect, test } from 'vitest'
import { difference } from '../src/tabs'
import { Disk, later, tabsOn, text } from './help'

const A = 'C:\\p\\A.java', B = 'C:\\p\\B.java', C = 'C:\\p\\C.java'
function begin() { const disk = new Disk(); disk.put(A, 'a\nb\n'); disk.put(B, 'bb'); disk.put(C, 'cc'); return { disk, ...tabsOn(disk) } }

test('opens a file once, whatever the spelling of its path', async () => {
  const { disk, tabs } = begin()
  const [one, two] = await Promise.all([tabs.open(A), tabs.open(A)])
  expect(one ?? two).toBeTruthy()
  await tabs.open('c:/p/a.java')
  expect(tabs.docs).toHaveLength(1)
  expect(disk.read).toHaveBeenCalledTimes(1)
})
test('the file asked for last is shown, even if an earlier one arrives later', async () => {
  const { disk, tabs } = begin(), slow = later<void>(), file = disk.files.get(A)!
  disk.read.mockImplementationOnce(async () => { await slow.promise; return file })
  const first = tabs.open(A)
  await tabs.open(B)
  slow.done()
  expect(await first).toBeNull()
  expect(tabs.active!.path).toBe(B)
  expect(tabs.docs).toHaveLength(2)
})
test('an error of the back end reaches the caller', async () => {
  const { tabs } = begin()
  await expect(tabs.open('C:\\p\\none')).rejects.toBe('파일이 없습니다')
  expect(tabs.docs).toHaveLength(0)
})
test('modified comes and goes with the text', async () => {
  const { tabs, type } = begin(), d = (await tabs.open(A))!
  type(d, 'x')
  expect(d.dirty).toBe(true)
  d.state = d.state.update({ changes: { from: 0, to: 1 } }).state
  tabs.touched(d)
  expect(d.dirty).toBe(false)
})
test('saves with stamp, encoding and line ending of the file', async () => {
  const { disk, tabs, type } = begin()
  disk.put(A, '가', { encoding: 'EUC-KR', eol: '\r\n' })
  const d = (await tabs.open(A))!
  type(d, '나')
  expect(await tabs.save(d)).toBe(true)
  expect(disk.files.get(A)).toMatchObject({ text: '나가', encoding: 'EUC-KR', eol: '\r\n' })
  type(d, '다')
  expect(await tabs.save(d)).toBe(true) // the new stamp was taken over
  expect(d.dirty).toBe(false)
})
test('text typed during a save stays unsaved, and a second save waits', async () => {
  const { disk, tabs, type } = begin(), d = (await tabs.open(A))!, gate = later<void>(), real = disk.save.getMockImplementation()!
  type(d, '1')
  disk.save.mockImplementationOnce(async f => { await gate.promise; return real(f) })
  const first = tabs.save(d)
  await Promise.resolve()
  type(d, '2')
  const second = tabs.save(d)
  gate.done()
  expect(await first).toBe(true)
  expect(await second).toBe(true)
  expect(disk.files.get(A)!.text).toBe('21a\nb\n')
  expect(d.dirty).toBe(false)
})
test('conflict: cancel keeps the text, reload takes the disk and can be undone', async () => {
  const { disk, tabs, need, type } = begin(), d = (await tabs.open(A))!
  type(d, 'mine ')
  disk.put(A, 'theirs\n')
  expect(await tabs.save(d)).toBe(false)
  expect(text(d.state)).toBe('mine a\nb\n')
  expect(d).toMatchObject({ dirty: true, trouble: 'changed' })
  need.askConflict.mockResolvedValue('reload')
  expect(await tabs.save(d)).toBe(false)
  expect(text(d.state)).toBe('theirs\n')
  expect(d).toMatchObject({ dirty: false, trouble: '' })
  undo({ state: d.state, dispatch: t => { d.state = t.state } })
  tabs.touched(d)
  expect(text(d.state)).toBe('mine a\nb\n')
  expect(await tabs.save(d)).toBe(true)
  expect(disk.files.get(A)!.text).toBe('mine a\nb\n')
})
test('a new time stamp without new text is no conflict', async () => {
  const { disk, tabs, need, type } = begin(), d = (await tabs.open(A))!
  type(d, 'x')
  disk.put(A, 'a\nb\n')
  expect(await tabs.save(d)).toBe(true)
  expect(need.askConflict).not.toHaveBeenCalled()
})
test('other save errors are shown as they are', async () => {
  const { disk, tabs, need, type } = begin(), d = (await tabs.open(A))!
  type(d, '😀')
  disk.save.mockRejectedValueOnce("'😀' 글자는 EUC-KR로 저장할 수 없습니다")
  expect(await tabs.save(d)).toBe(false)
  expect(need.tell).toHaveBeenCalledWith("'😀' 글자는 EUC-KR로 저장할 수 없습니다")
  expect(d.dirty).toBe(true)
})
test('read-only files cannot be edited or saved', async () => {
  const { disk, tabs } = begin()
  disk.put(C, 'x', { readOnly: '너무 큽니다' })
  const d = (await tabs.open(C))!
  expect(d.state.readOnly).toBe(true)
  expect(disk.save).not.toHaveBeenCalled()
})
test('focus: unmodified files are read again silently, others when shown', async () => {
  const { disk, tabs, need } = begin(), a = (await tabs.open(A))!, b = (await tabs.open(B))!
  disk.put(A, 'a2'); disk.put(B, 'b2', { readOnly: '잠김' })
  await tabs.checkAll()
  expect(text(b.state)).toBe('b2')
  expect(b.state.readOnly).toBe(true)
  expect(text(a.state)).toBe('a\nb\n')
  tabs.show(a)
  await a.busy
  expect(text(a.state)).toBe('a2')
  expect(a.dirty).toBe(false)
  expect(need.askConflict).not.toHaveBeenCalled()
})
test('focus: the read-only attribute is followed although the contents are the same', async () => {
  const { disk, tabs } = begin()
  const file = { ...disk.files.get(A)!, readOnly: '읽기 전용 속성' }
  disk.files.set(A, file)
  const d = (await tabs.open(A))!
  disk.files.set(A, { ...file, readOnly: '' })
  await tabs.checkAll()
  expect(d.state.readOnly).toBe(false)
  expect(d.info.readOnly).toBe('')
})
test('focus: a modified file asks once', async () => {
  const { disk, tabs, need, type } = begin(), d = (await tabs.open(A))!
  type(d, 'x')
  disk.put(A, 'other')
  await tabs.checkAll(); await tabs.checkAll()
  expect(need.askConflict).toHaveBeenCalledTimes(1)
  expect(d.trouble).toBe('changed')
  await tabs.reloadNow(d)
  expect(text(d.state)).toBe('other')
})
test('focus: a deleted file keeps its text and recovers; a locked one is not called deleted', async () => {
  const { disk, tabs } = begin(), d = (await tabs.open(A))!, was = disk.files.get(A)!
  disk.files.delete(A)
  await tabs.checkAll()
  expect(d.trouble).toBe('gone')
  expect(text(d.state)).toBe('a\nb\n')
  disk.files.set(A, was)
  await tabs.checkAll()
  expect(d.trouble).toBe('')
  disk.read.mockRejectedValueOnce('사용 중')
  await tabs.checkAll()
  expect(d.trouble).toBe('')
})
test('closing asks only for unsaved files and does what was answered', async () => {
  const { disk, tabs, need, type } = begin(), a = (await tabs.open(A))!, b = (await tabs.open(B))!
  expect(await tabs.close([b])).toBe(true)
  expect(need.askUnsaved).not.toHaveBeenCalled()
  expect(tabs.active).toBe(a)
  type(a, 'x')
  expect(await tabs.close([a])).toBe(false)
  expect(tabs.docs).toEqual([a])
  need.askUnsaved.mockResolvedValue('save')
  expect(await tabs.close([a])).toBe(true)
  expect(disk.files.get(A)!.text).toBe('xa\nb\n')
  expect(tabs.active).toBeNull()
  const c = (await tabs.open(C))!
  type(c, 'x')
  need.askUnsaved.mockResolvedValue('drop')
  expect(await tabs.close([c])).toBe(true)
  expect(disk.files.get(C)!.text).toBe('cc')
})
test('a tab stays when saving fails, and so does the program', async () => {
  const { disk, tabs, need, type } = begin(), a = (await tabs.open(A))!
  type(a, 'x')
  need.askUnsaved.mockResolvedValue('save')
  disk.save.mockRejectedValue('디스크가 가득 찼습니다')
  expect(await tabs.close([a])).toBe(false)
  expect(await tabs.mayEnd()).toBe(false)
  expect(tabs.docs).toEqual([a])
  need.askUnsaved.mockResolvedValue('drop')
  expect(await tabs.mayEnd()).toBe(true)
})
test('closing everything also drops files still being read', async () => {
  const { disk, tabs } = begin(), gate = later<void>(), file = disk.files.get(A)!
  disk.read.mockImplementationOnce(async () => { await gate.promise; return file })
  const p = tabs.open(A)
  await tabs.closeAll()
  gate.done()
  expect(await p).toBeNull()
  expect(tabs.docs).toHaveLength(0)
})
test('stepping goes round', async () => {
  const { tabs } = begin()
  await tabs.open(A); await tabs.open(B)
  tabs.step(1); expect(tabs.active!.path).toBe(A)
  tabs.step(-1); expect(tabs.active!.path).toBe(B)
})
test('difference rebuilds the text', () => {
  for (const [a, b] of [['', 'x'], ['aaa', 'aa'], ['abc', 'abXc'], ['x😀y', 'x😁y'], ['같은 글', '같은 말'], ['ab', 'ab']] as const) {
    const d = difference(a, b)
    expect(d ? a.slice(0, d.from) + d.insert + a.slice(d.to) : a).toBe(b)
  }
})

test('an edit over several files reaches the disk for the tab on screen, a tab behind it and a file without a tab', async () => {
  const { disk, tabs, type } = begin(), D = 'C:\\p\\D.java', written: string[] = []
  disk.put(D, 'dd')
  await tabs.open(C); await tabs.open(B); const a = (await tabs.open(A))!, b = tabs.find(B)!, c = tabs.find(C)!
  type(c, 'x') // unsaved before the edit: changed, but not saved behind the person's back
  const e = (path: string) => ({ textDocument: { uri: toUri(path) }, edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } }, newText: 'N' }] })
  // Like the editor: only the document on screen tells of its changes by itself.
  const change = (d: typeof a, changes: Parameters<typeof d.state.update>[0]['changes']) => { d.state = d.state.update({ changes }).state; if (d === tabs.active) tabs.touched(d) }
  const n = await applyEdit({ documentChanges: [e(A), e(B), e(C), e(D)] }, { host: disk as never, tabs, change, moved: () => undefined, written: p => written.push(...p) })
  expect(n).toBe(4)
  expect([A, B, C, D].map(f => disk.files.get(f)!.text)).toEqual(['N\nb\n', 'Nb', 'cc', 'Nd'])
  expect([a, b, c].map(d => d.dirty)).toEqual([false, false, true]); expect(c.state.doc.toString()).toBe('Ncc'); expect(written).toEqual([D])
})
test('a selection never ends before it starts when the whole text is replaced', async () => {
  const { Editor, makeState } = await import('../src/editor')
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList; Range.prototype.getBoundingClientRect = () => new DOMRect()
  const file = { path: 'a.txt', text: 'one two three', encoding: 'UTF-8', bom: false, eol: '\n', stamp: '', readOnly: '' }, e = new Editor(document.createElement('div'), () => undefined)
  const doc = { path: 'a.txt', state: makeState(file) } as unknown as Parameters<typeof e.apply>[0]
  e.apply(doc, { selection: { anchor: 4, head: 7 } }); e.apply(doc, { changes: { from: 0, to: 13, insert: 'something longer' } })
  for (const r of doc.state.selection.ranges) expect(r.from).toBeLessThanOrEqual(r.to)
})
test('a file removed outside is made again when the person wants that', async () => {
  const { disk, tabs, need, type } = begin(), d = (await tabs.open(A))!, more = need as typeof need & { askGone: unknown; create: unknown }
  let yes = false
  more.askGone = async () => yes; more.create = async (p: string) => disk.put(p, '')
  type(d, 'x'); disk.files.delete(A)
  expect(await tabs.save(d)).toBe(false); expect(disk.files.has(A)).toBe(false); expect(text(d.state)).toBe('xa\nb\n')
  yes = true
  expect(await tabs.save(d)).toBe(true); expect(disk.files.get(A)!.text).toBe('xa\nb\n'); expect(d.trouble).toBe(''); expect(d.dirty).toBe(false)
})
test('the project decides the encoding of the first letters that are not English', async () => {
  const { disk, tabs, need, type } = begin(), d = (await tabs.open(A))!, asked: string[] = []
  Object.assign(need, { encodingFor: async (p: string) => { asked.push(p); return 'EUC-KR' } })
  type(d, 'x'); await tabs.save(d); expect(asked).toEqual([]); expect(disk.files.get(A)!.encoding).toBe('UTF-8')
  type(d, '가'); await tabs.save(d); expect(asked).toEqual([A]); expect(disk.files.get(A)!.encoding).toBe('EUC-KR')
})
