import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Change, Commit, Conflict, GitHost, GitStatus, Sides } from '../src/types'
import type { Clash, Found, Part, Past, Revision, SvnStatus, VcsHost, VcsNeeds } from '../src/vcs/host'
import { Vcs } from '../src/vcs/index'
import { readVcs, type VcsSaved } from '../src/vcs/model'
import { usualLines } from '../src/vcs/share'
import { cut, exact, filled, leftMark, settle, statusOf, unpatch, when, wrongBranch } from '../src/vcs/text'
import { later, wait } from './help'

const A = 'C:\\work\\shop', B = 'C:\\work\\util', C = 'C:\\work\\old', D = 'C:\\work\\batch'
const change = (path: string, kind = 'modified', old = ''): Change => ({ path, kind, old })
const DISK = 'one\n<<<<<<< HEAD\nMINE\n=======\nTHEIRS\n>>>>>>> develop\nend\n'
const conflict = (more: Partial<Conflict> = {}): Conflict => ({ base: 'one\nend\n', ours: 'one\nMINE\nend\n', theirs: 'one\nTHEIRS\nend\n', disk: DISK, ourName: 'main', theirName: 'develop', note: '', ...more })

function world(saved: Partial<VcsSaved> = {}) {
  let kept: VcsSaved = { auto: true, list: true, projects: {}, ...saved }
  const git: GitStatus = { top: A, branch: 'main', busy: '', changes: [change('src/A.java'), change('conf/db.xml'), change('new.txt', 'untracked')] }
  const svn: SvnStatus = { url: 'svn://example.invalid/r/trunk', path: 'trunk', revision: 7, changes: [change('Date.java'), change('Fresh.java', 'untracked')] }
  const sides: Sides = { old: 'a\nb\n', new: 'a\nc\n', note: '' }, log: Commit[] = [{ id: 'aaaaaaa1', short: 'aaaaaaa', author: 'kim', date: new Date().toISOString(), title: '첫 커밋', branch: 'main' } as Commit]
  const it = { git, svn, projects: [A, B, C, D], unsaved: [] as string[], here: '', conflicts: new Map<string, Conflict>(), tools: ['git', 'svn'].map((id): Found => ({ id, path: `C:\\${id}.exe`, version: '1.0', problem: '' })), past: [] as Past[] }
  const g = {
    past: vi.fn(async () => ({ base: null, pieces: [] })),
    status: vi.fn(async (r: string) => r === A ? { ...it.git, changes: [...it.git.changes] } : { top: '', branch: '', busy: '', changes: [] }), diff: vi.fn(async () => sides), log: vi.fn(async () => log), files: vi.fn(async () => [change('src/A.java')]), fileDiff: vi.fn(async () => sides),
    commit: vi.fn(async (_r: string, paths: string[]) => { it.git.changes = it.git.changes.filter(c => !paths.includes(c.path)); return 'abc1234' }), restore: vi.fn(async () => undefined), branches: vi.fn(async () => [{ name: 'main', remote: false, current: true }, { name: 'develop', remote: false, current: false }]),
    switch: vi.fn(async () => undefined), createBranch: vi.fn(async () => undefined), merge: vi.fn(async () => false), pull: vi.fn(async () => false), push: vi.fn(async () => undefined), init: vi.fn(async () => undefined),
    conflict: vi.fn(async (_r: string, p: string) => it.conflicts.get(p) ?? conflict()), resolve: vi.fn(async (_r: string, p: string) => { it.git.changes = it.git.changes.filter(c => c.path !== p) }), finishMerge: vi.fn(async () => { it.git.busy = '' }), abortMerge: vi.fn(async () => { it.git.busy = ''; it.git.changes = [] }),
  } satisfies GitHost
  const s = {
    working: vi.fn(async (r: string) => r === B), status: vi.fn(async () => ({ ...it.svn, changes: [...it.svn.changes] })), incoming: vi.fn(async () => [change('Other.java')]), incomingDiff: vi.fn(async () => sides), diff: vi.fn(async () => sides), update: vi.fn(async () => false), switch: vi.fn(async () => false), connect: vi.fn(async () => undefined), commit: vi.fn(async () => '8'),
    revert: vi.fn(async () => undefined), lock: vi.fn(async () => undefined), log: vi.fn(async (): Promise<Revision[]> => [{ revision: 7, author: 'lee', date: '2026-01-02T00:00:00Z', title: '고침', path: '/trunk', files: [change('/trunk/Date.java')] }]), fileDiff: vi.fn(async () => sides),
    conflict: vi.fn(async () => conflict({ ourName: '내 작업본', theirName: '저장소' })), resolve: vi.fn(async (_r: string, p: string) => { it.svn.changes = it.svn.changes.filter(c => c.path !== p) }), take: vi.fn(async () => undefined),
  }
  const vcs = {
    tools: vi.fn(async () => it.tools), run: vi.fn(async (_r: string, line: string) => ({ shown: line, code: 0, out: line.includes('status') ? 'M src/Board.java\n? tmp.txt\n' : line.includes('diff') ? '--- a\n+++ b\n@@ -1,2 +1,2 @@\n x\n-size = 10\n+size = 20\n' : 'done' })),
    merged: vi.fn(async () => ['pom.xml']), take: vi.fn(async (_r: string, p: string) => { it.git.changes = it.git.changes.filter(c => c.path !== p) }), svn: s, past: vi.fn(async () => it.past), pastDiff: vi.fn(async () => sides), pastRestore: vi.fn(async () => undefined),
  } satisfies VcsHost
  const need = {
    host: { git: g, read: vi.fn(async (path: string) => ({ path, text: 'x\nsize = 20\n', encoding: 'UTF-8', bom: false, eol: '\n', stamp: '1', readOnly: '' })) }, vcs, projects: () => it.projects, unsaved: () => it.unsaved, here: () => it.here, open: vi.fn(), touched: vi.fn(),
    saved: () => kept, save: vi.fn((v: VcsSaved) => { kept = v }), show: vi.fn(() => { if (!v.el.isConnected) document.getElementById('app')!.append(v.el); v.shown() }), tell: vi.fn(), who: (p: string) => p.endsWith('A.java') ? '구현' : '',
  } satisfies VcsNeeds
  const v: Vcs = new Vcs(need)
  return { v, it, g, s, vcs, need, kept: () => kept }
}
const all = (css: string) => [...document.querySelectorAll<HTMLElement>(css)].filter(e => !e.closest('[hidden]'))
const find = (css: string, text: string) => { const e = all(css).find(e => e.textContent!.includes(text)); if (!e) throw Error(`no ${css} with "${text}" in ${all(css).map(e => e.textContent).join(' | ')}`); return e }
const click = async (css: string, text = '') => { const e = find(css, text); if ((e as HTMLButtonElement).disabled) throw Error(text + ' is off: ' + e.title); e.click(); await wait(30) }
const type = (css: string, text: string) => { const e = document.querySelector<HTMLInputElement>(css)!; e.value = text; e.dispatchEvent(new Event('input', { bubbles: true })) }
/** Rows are found by the height a click has; jsdom gives no places, so the row says where it is. */
const row = async (list: string, text: string, inner = '') => {
  const host = document.querySelector<HTMLElement>(list)!, rows = [...host.querySelector('.ll-rows')!.children], i = rows.findIndex(r => r.textContent!.includes(text)), high = list === '.vc-files' ? 46 : 34
  if (i < 0) throw Error(`no row "${text}" in ${rows.map(r => r.textContent).join(' | ')}`)
  const at = inner ? rows[i]!.querySelector(inner)! : rows[i]!
  at.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientY: i * (rows[0]!.classList.contains('vc-node') ? 26 : high) + 5 })); await wait(30)
}
const group = (name: string) => { const out: string[] = []; let on = false; for (const r of document.querySelector('.vc-files .ll-rows')!.children) { if (r.classList.contains('vc-group')) on = r.textContent!.startsWith(name); else if (on) out.push(r.querySelector('.name')!.textContent!) } return out }
const said = () => document.querySelector('.vc-info[role=status]')!.textContent!

// jsdom measures nothing, and the editor asks.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList
beforeEach(() => { document.body.innerHTML = '<div id="app"></div>' })
afterEach(() => { vi.restoreAllMocks() })

describe('texts', () => {
  it('settles conflicts three ways and keeps the rest', () => {
    const parts = cut(DISK)!
    expect(settle(parts, 'mine')).toEqual({ text: 'one\nMINE\nend\n', marks: [[2, 2]] })
    expect(settle(parts, 'both')).toEqual({ text: 'one\nMINE\nTHEIRS\nend\n', marks: [[2, 3]] })
    expect(settle(parts, 'theirs').text).toBe('one\nTHEIRS\nend\n')
    const base = cut('<<<<<<< a\nx\n||||||| b\nbase\n=======\ny\n>>>>>>> c\nmid\n<<<<<<< a\n=======\nz\n>>>>>>> c')!
    expect(settle(base, 'both').text).toBe('x\ny\nmid\nz'); expect(settle(base, 'mine').text).toBe('x\nmid\n')
    expect(cut('plain\n=======\ntitle')).toBeNull(); expect(cut('<<<<<<< a\nx\n')).toBeNull()
    expect(leftMark('a\n>>>>>>> x')).toBe(2); expect(leftMark('Title\n=======\n<<<<<<<<<')).toBe(0)
  })
  it('gets the old text back out of a diff, or says that it does not fit', () => {
    expect(unpatch('x\nsize = 20\ny\n', '@@ -1,2 +1,2 @@\n x\n-size = 10\n+size = 20\n')).toBe('x\nsize = 10\ny\n')
    expect(unpatch('a\nb\nc\nd\n', '@@ -1,1 +1,2 @@\n a\n+b\n@@ -3 +4,0 @@\n')).toBeNull()
    expect(unpatch('a\nc', '@@ -2 +1,0 @@\n-b\n')).toBe('a\nb\nc')
    expect(unpatch('other\n', '@@ -1 +1 @@\n-x\n+y\n')).toBeNull(); expect(unpatch('a', 'no diff')).toBeNull()
  })
  it('reads the status of most tools', () => {
    expect(statusOf('M src\\A.java\nA  b c.txt\n! gone\n? new\ncvs update: Updating .\nM /etc/x\nM ../up\n').map(c => [c.kind, c.path])).toEqual([['modified', 'src/A.java'], ['added', 'b c.txt'], ['deleted', 'gone'], ['untracked', 'new']])
    expect(filled('hg commit -m {message} {files}', '', ['a b', 'c'], '고침 하나')).toBe('hg commit -m "고침 하나" "a b" c')
    const now = new Date(2026, 5, 10, 9); expect([when(+new Date(2026, 5, 10, 14, 5), now), when(+new Date(2026, 5, 9, 23), now), when(+new Date(2026, 5, 7), now), when(+new Date(2026, 4, 1), now)]).toEqual(['오후 2:05', '어제', '3일 전', '2026-05-01'])
    expect(usualLines('cvs', 'C:\\Program Files\\cvs.exe').status).toBe('"C:\\Program Files\\cvs.exe" -n -q update')
  })
  it('takes only settings that fit', () => {
    expect(readVcs(null)).toEqual({ auto: true, projects: {} })
    expect(readVcs({ auto: false, projects: { a: { tool: 'rm', out: [1, 'x'] }, b: { tool: 'cmd', lines: { status: 'x' } }, c: 3 } })).toEqual({ auto: false, projects: { a: { out: ['x'] }, b: { tool: 'cmd', out: [] } } })
  })
})

describe('Git', () => {
  it('shows every project with its tool, and the changes of the one that was picked', async () => {
    const { v, vcs, need } = world({ projects: { 'c:\\work\\old': { tool: 'cmd', out: [], lines: { status: 'x status', diff: 'x diff {file}', pull: 'x up', commit: 'x ci -m {message} {files}' } } } })
    v.commands.changes(); await wait(60)
    await vi.waitFor(() => find('.vc-project', '연결 안 함'))
    expect(all('.vc-project').map(e => e.textContent)).toEqual(['shopGit', 'utilSVN', 'old다른 형상관리', 'batch연결 안 함'])
    expect(find('.vc-tool-line', 'main').textContent).toBe('Gitmain')
    expect(group('커밋할 파일')).toEqual(['A.java', 'db.xml']); expect(group('제외한 파일')).toEqual(['new.txt'])
    expect(document.querySelector('.vc-files')!.textContent).toContain('구현 세션이 수정')
    expect(all('.vc-sides span').map(e => e.textContent)).toEqual(['마지막 커밋', '내 작업본'])
    expect(document.querySelectorAll('.vc-diff .cm-editor')).toHaveLength(2)
    expect(all('.vc-th')[0]!.textContent).toBe('메시지브랜치작성자시점'); find('.vc-tr', '첫 커밋')
    expect(vcs.run).not.toHaveBeenCalled(); expect(need.show).toHaveBeenCalledTimes(1)
    expect([v.of(A)!.name, v.branch(A), v.mark(A + '\\src\\A.java'), v.mark('c:/work/shop/new.txt'), v.mark(A + '\\x'), v.of(B)!.changes]).toEqual(['Git', 'main', 'M', '?', '', 2])
    const shown = document.querySelector('.vc-diff .cm-editor'); await v.refresh(); await wait(30)
    expect(document.querySelector('.vc-diff .cm-editor')).toBe(shown)
  })
  it('commits what is ticked, and remembers what stays out', async () => {
    const { v, g, kept } = world(); v.commands.changes(); await wait(60)
    expect(find('.button', 'Commit').hasAttribute('disabled')).toBe(true)
    await row('.vc-files', 'db.xml', '.tick'); await row('.vc-files', 'new.txt', '.tick')
    expect(group('제외한 파일')).toEqual(['db.xml']); expect(kept().projects['c:\\work\\shop']!.out).toEqual(['conf/db.xml'])
    type('.vc-foot textarea', '  목록 고침 '); await click('.button.main', 'Commit')
    expect(g.commit).toHaveBeenCalledWith(A, ['src/A.java', 'new.txt'], '목록 고침'); expect(g.push).not.toHaveBeenCalled()
    expect(said()).toContain('abc1234'); expect(document.querySelector<HTMLTextAreaElement>('.vc-foot textarea')!.value).toBe('')
    expect(group('커밋할 파일')).toEqual([]); expect(group('제외한 파일')).toEqual(['db.xml'])
  })
  it('asks before it pushes, and says when only that failed', async () => {
    const { v, g } = world(); v.commands.changes(); await wait(60)
    type('.vc-foot textarea', 'x'); await click('.button', 'Commit and Push'); await click('.dialog .button', '취소'); expect(g.commit).not.toHaveBeenCalled()
    g.push.mockRejectedValueOnce('원격 저장소가 없어 올릴 수 없습니다.')
    await click('.button', 'Commit and Push'); await click('.dialog .button', '커밋하고 올리기')
    expect(g.commit).toHaveBeenCalledTimes(1); expect(said()).toMatch(/커밋했습니다.*올리지는 못했습니다/); expect(said()).toContain('원격 저장소가 없어')
  })
  it('warns about unsaved files before a branch, a merge or a pull', async () => {
    const { v, g, it: w } = world(); v.commands.changes(); await wait(60)
    w.unsaved = [A + '\\src\\A.java']
    await click('.button', 'Pull'); find('.dialog', 'A.java'); await click('.dialog .button', '취소'); expect(g.pull).not.toHaveBeenCalled()
    await click('.button', 'develop 병합'); await click('.dialog .button', '그대로 계속'); expect(g.merge).toHaveBeenCalledWith(A, 'develop')
    w.unsaved = [D + '\\x']; await click('.button', '브랜치 전환'); await click('.pitem', 'develop'); expect(g.switch).toHaveBeenCalledWith(A, 'develop')
    await click('.button', '브랜치 전환'); await click('.pitem', '새 브랜치'); type('.dialog input', 'a b'); expect(find('.dialog .button', '만들고 전환').hasAttribute('disabled')).toBe(true); type('.dialog input', 'feature/x'); await click('.dialog .button', '만들고 전환'); expect(g.createBranch).toHaveBeenCalledWith(A, 'feature/x')
  })
  it('asks before changes are thrown away', async () => {
    const { v, g } = world(); v.commands.changes(); await wait(60)
    await click('[aria-label="Synchronize 메뉴"]'); await click('.pitem', '고른 파일 되돌리기'); await click('.dialog .button', '취소'); expect(g.restore).not.toHaveBeenCalled()
    await click('[aria-label="Synchronize 메뉴"]'); await click('.pitem', '고른 파일 되돌리기'); await click('.dialog .button', '되돌리기'); expect(g.restore).toHaveBeenCalledWith(A, ['src/A.java', 'conf/db.xml'])
  })
  it('shows what a commit changed', async () => {
    const { v, g } = world(); v.commands.changes(); await wait(60)
    await row('.vc-below .vc-table', '첫 커밋'); expect(g.fileDiff).toHaveBeenCalledWith(A, 'aaaaaaa1', 'src/A.java', '')
    find('.vc-deep', 'A.java'); expect(all('.vc-sides span')[1]!.textContent).toContain('첫 커밋')
  })
})

describe('what must not get lost or slip in', () => {
  it('keeps a message that is typed while a commit runs', async () => {
    const { v, g } = world(); v.commands.changes(); await wait(60)
    const slow = later<string>(); g.commit.mockImplementationOnce(() => slow.promise)
    type('.vc-foot textarea', '첫째'); await click('.button.main', 'Commit'); type('.vc-foot textarea', '다음 메시지'); slow.done('abc1234\n커밋 훅이 바꾼 파일: x'); await wait(60)
    expect(document.querySelector<HTMLTextAreaElement>('.vc-foot textarea')!.value).toBe('다음 메시지'); expect(said()).toContain('커밋 훅이 바꾼 파일')
  })
  it('has the message again after a new start, for each project its own', async () => {
    const a = world(); a.v.commands.changes(); await wait(60); type('.vc-foot textarea', '쓰던 말'); expect(await a.v.mayEnd()).toBe(true); a.v.dispose()
    expect(readVcs(JSON.parse(JSON.stringify(a.kept()))).projects['c:\\work\\shop']!.message).toBe('쓰던 말')
    document.body.innerHTML = '<div id="app"></div>'
    const b = world(a.kept()); b.v.commands.changes(); await wait(60); const box = () => document.querySelector<HTMLTextAreaElement>('.vc-foot textarea')!.value
    expect(box()).toBe('쓰던 말'); await b.v.open(B); expect(box()).toBe(''); await b.v.open(A); expect(box()).toBe('쓰던 말')
    await click('.button.main', 'Commit'); expect(b.kept().projects['c:\\work\\shop']!.message).toBeUndefined()
  })
  it('says what another repository inside is, and leaves it out', async () => {
    const { v, g, it: w } = world(); w.git.changes.push(change('inner/', 'untracked')); v.commands.changes(); await wait(60)
    find('.vc-file', '다른 Git 저장소'); expect(group('제외한 파일')).toContain('inner')
    await click('[aria-label="Synchronize 메뉴"]'); await click('.pitem', '모두 커밋에 넣기'); expect(group('제외한 파일')).toEqual(['inner'])
    await row('.vc-files', 'inner', '.tick'); await click('.dialog .button', '취소'); expect(group('제외한 파일')).toEqual(['inner'])
    await row('.vc-files', 'inner', '.tick'); await click('.dialog .button', '번호만 넣기'); expect(group('제외한 파일')).toEqual([]); expect(g.commit).not.toHaveBeenCalled()
  })
  it('tells a file that is only tracked no longer from a deleted one', async () => {
    const { v, it: w } = world(); w.git.changes = [change('secret.txt', 'dropped')]; v.commands.changes(); await wait(60)
    find('.vc-file', '추적에서 뺀 파일'); find('.banner', '디스크의 파일은 그대로'); expect(v.mark(A + '\\secret.txt')).toBe('D')
  })
  it('knows the names Git refuses for a branch', async () => {
    for (const bad of ['a b', 'x..y', '-x', 'x.lock', 'x.lock/y', 'a//b', '/a', 'a/', '@', 'HEAD', 'x@{y', '.a', 'a/.b', 'a.', 'a\\b', 'a~1', 'main', 'MAIN', 'main/x', 'dev']) expect(wrongBranch(bad, ['main', 'dev/one']), bad).not.toBe('')
    for (const good of ['한글/기능-1', 'x@y', 'a.b', 'locked', 'dev/two']) expect(wrongBranch(good, ['main', 'dev/one']), good).toBe('')
    const { v, g } = world(); v.commands.changes(); await wait(60); await click('[aria-label="Synchronize 메뉴"]'); await click('.pitem', '새 브랜치'); type('.dialog input', 'develop'); find('.dialog .wrong', '이미 있는'); await click('.dialog .button', '취소'); expect(g.createBranch).not.toHaveBeenCalled()
  })
  it('offers a branch that was made outside', async () => {
    const { v, g } = world(); g.branches.mockResolvedValue([{ name: 'main', remote: false, current: true }]); v.commands.changes(); await wait(60); find('.vc-acts .button', '병합…')
    g.branches.mockResolvedValue([{ name: 'main', remote: false, current: true }, { name: 'develop', remote: false, current: false }]); await v.refresh(); await wait(30); find('.vc-acts .button', 'develop 병합')
  })
  it('stops an svn that hangs', async () => {
    const { v, s, vcs, need } = world(), slow = later<boolean>(), stop = vi.fn(async () => { slow.fail('멈췄습니다.'); return true }); Object.assign(vcs, { stop })
    await v.open(B); await wait(60); s.update.mockImplementationOnce(() => slow.promise); await click('.button', 'Update'); need.touched.mockClear(); await click('.button', '멈추기'); await wait(40)
    expect(stop).toHaveBeenCalledWith(B); expect(said()).toContain('멈췄습니다'); expect(need.touched).toHaveBeenCalled(); expect(all('.button').some(b => b.textContent === '멈추기')).toBe(false)
  })
  it('tells two saves of the same minute apart', () => {
    const now = new Date(2026, 5, 10, 15), at = +new Date(2026, 5, 10, 14, 5, 7); expect([exact(at, now), exact(at + 2000, now), exact(at - 86_400_000, now)]).toEqual(['오후 2:05:07', '오후 2:05:09', '어제 오후 2:05:07'])
  })
})

describe('solving conflicts', () => {
  const begin = async (files: [string, Conflict][]) => {
    const w = world(); w.it.git.changes = []; w.v.commands.changes(); await wait(60)
    w.g.merge.mockImplementationOnce(async () => { w.it.git.busy = '병합'; w.it.git.changes = files.map(([p]) => change(p, 'conflict')); for (const [p, c] of files) w.it.conflicts.set(p, c); return true })
    await click('.button', 'develop 병합'); await wait(60)
    return w
  }
  const result = () => EditorView.findFromDOM(document.querySelector<HTMLElement>('.vc-result .cm-editor')!)!
  it('opens by itself, applies one side or both, and ends the merge', async () => {
    const { g, need } = await begin([['src/A.java', conflict()], ['b.txt', conflict()]])
    expect(document.querySelector('.vc-git')).toBeNull()
    expect(find('.vc-says', 'A.java').textContent).toMatch(/develop.*main.*2개/)
    expect(all('.vc-merged .vc-tr').map(e => [...e.children].map(c => c.querySelector('.name')?.textContent ?? c.textContent))).toEqual([['A.java', 'src', '해결 중'], ['b.txt', '/', '충돌'], ['pom.xml', '/', '자동 병합됨']])
    expect(find('.vc-how', '둘 다').getAttribute('aria-pressed')).toBe('true'); expect(result().state.doc.toString()).toBe('one\nMINE\nTHEIRS\nend\n')
    await click('.vc-how', '내 것'); expect(result().state.doc.toString()).toBe('one\nMINE\nend\n'); expect(document.querySelectorAll('.vc-result .vc-mark')).toHaveLength(1)
    await click('.vc-how', '상대 것'); expect(result().state.doc.toString()).toBe('one\nTHEIRS\nend\n')
    result().dispatch({ changes: { from: 0, insert: 'hand\n' } }); expect(all('.vc-how.on')).toHaveLength(0)
    await click('.vc-how', '내 것'); await click('.dialog .button', '취소'); expect(result().state.doc.toString()).toContain('hand')
    await click('.button', '해결 완료'); await wait(30)
    expect(g.resolve).toHaveBeenCalledWith(A, 'src/A.java', 'hand\none\nTHEIRS\nend\n'); expect(g.finishMerge).not.toHaveBeenCalled()
    find('.vc-says', 'b.txt'); find('.vc-merged .vc-tr', '해결됨')
    await click('.button', '해결 완료'); await wait(60)
    expect(g.finishMerge).toHaveBeenCalledTimes(1); expect(document.querySelector('.vc-merge')).toBeNull(); expect(said()).toContain('병합을 마쳤습니다'); expect(need.touched).toHaveBeenCalled()
  })
  it('does not end while a mark is left, and says where', async () => {
    const { g } = await begin([['a.txt', conflict()]])
    result().dispatch({ changes: { from: 0, insert: '<<<<<<< x\n' } }); await click('.button', '해결 완료')
    expect(g.resolve).not.toHaveBeenCalled(); expect(find('.vc-why', '1번째 줄').textContent).toContain('완료할 수 없습니다')
  })
  it('takes a file that one side removed whole or not at all', async () => {
    const { g, vcs } = await begin([['a.txt', conflict({ note: '상대 브랜치에서 지운 파일입니다.', theirs: '', disk: 'one\nMINE\nend\n' })]])
    expect(find('.vc-how', '둘 다').hasAttribute('disabled')).toBe(true); find('[aria-label="상대 브랜치"]', '지웠습니다')
    await click('.button', '해결 완료'); expect(vcs.take).not.toHaveBeenCalled(); find('.vc-why', '고르지 않아')
    await click('.vc-how', '상대 것'); find('.vc-result', '파일이 지워집니다'); await click('.button', '해결 완료'); await wait(60)
    expect(vcs.take).toHaveBeenCalledWith(A, 'a.txt', true); expect(g.finishMerge).toHaveBeenCalled()
  })
  const two = () => ['a', 'b'].map((n): [string, Conflict] => [`${n}.txt`, conflict({ ours: `${n} mine\n`, theirs: `${n} theirs\n`, disk: `<<<<<<< HEAD\n${n} mine\n=======\n${n} theirs\n>>>>>>> develop\n` })])
  it('never writes the text of one file into another while it is read', async () => {
    const w = await begin(two()), { g } = w
    result().dispatch({ changes: { from: 0, insert: 'typed in a\n' } })
    await click('.vc-merged .vc-tr', 'b.txt'); expect(result().state.doc.toString()).toBe('b mine\nb theirs\n')
    const slow = later<Conflict>(); g.conflict.mockImplementationOnce(() => slow.promise)
    await click('.vc-merged .vc-tr', 'a.txt')
    // Nothing of b is on screen under the name of a, and a cannot be ended.
    expect(document.querySelector('.vc-result .cm-editor')).toBeNull(); const done = find('.button', '해결 완료') as HTMLButtonElement; expect(done.disabled).toBe(true); done.click(); await wait(30); expect(g.resolve).not.toHaveBeenCalled()
    // On to b before a was read, and back.
    await click('.vc-merged .vc-tr', 'b.txt'); slow.done(w.it.conflicts.get('a.txt')!); await wait(30); expect(result().state.doc.toString()).toBe('b mine\nb theirs\n')
    await click('.vc-merged .vc-tr', 'a.txt'); expect(result().state.doc.toString()).toBe('typed in a\na mine\na theirs\n')
    await click('.button', '해결 완료'); expect(g.resolve.mock.calls).toEqual([[A, 'a.txt', 'typed in a\na mine\na theirs\n']])
  })
  it('takes the sides from Git, not from marks that can be read two ways', async () => {
    const disk = '<<<<<<< HEAD\nTitle\n=======\nmy text\n=======\ntheir text\n>>>>>>> develop\nend\n'
    const parts: Part[] = [{ clash: true, same: '', ours: 'Title\n=======\nmy text\n', theirs: 'their text\n' }, { clash: false, same: 'end\n', ours: '', theirs: '' }]
    const c: Clash = { ...conflict({ disk }), parts, state: '' }
    await begin([['a.md', c]])
    await click('.vc-how', '내 것'); expect(result().state.doc.toString()).toBe('Title\n=======\nmy text\nend\n')
    await click('.vc-how', '상대 것'); expect(result().state.doc.toString()).toBe('their text\nend\n'); expect(document.querySelectorAll('.vc-result .vc-mark')).toHaveLength(1)
  })
  it('applies nothing by itself when the sides cannot be told apart', async () => {
    const disk = '<<<<<<< HEAD\nTitle\n=======\nmy text\n=======\ntheir text\n>>>>>>> develop\nend\n'
    const { g } = await begin([['a.md', conflict({ disk })]])
    expect(result().state.doc.toString()).toBe(disk); find('.vc-why', '가를 수 없어'); expect(all('.vc-how').every(b => (b as HTMLButtonElement).disabled)).toBe(true)
    await click('.button', '해결 완료'); expect(g.resolve).not.toHaveBeenCalled()
  })
  it('builds the result anew when the file is gone from the disk, and asks before an empty one', async () => {
    const parts: Part[] = [{ clash: true, same: '', ours: 'mine\n', theirs: 'theirs\n' }]
    const { g } = await begin([['a.txt', { ...conflict({ disk: '' }), parts, state: 'gone' } as Clash]])
    expect(result().state.doc.toString()).toBe('mine\ntheirs\n'); find('.vc-why', '지워져 있어')
    result().dispatch({ changes: { from: 0, to: result().state.doc.length } }); await click('.button', '해결 완료'); find('.dialog', '비어 있습니다'); await click('.dialog .button', '취소'); expect(g.resolve).not.toHaveBeenCalled()
    await click('.button', '해결 완료'); await click('.dialog .button', '빈 파일로 저장'); expect(g.resolve).toHaveBeenCalledWith(A, 'a.txt', '')
  })
  it('asks before the window closes over a typed result, also after another project was opened', async () => {
    const w = await begin(two()), { v } = w
    expect(await v.mayEnd()).toBe(true)
    result().dispatch({ changes: { from: 0, insert: 'work\n' } })
    let end = v.mayEnd(); await wait(20); find('.dialog', 'a.txt'); await click('.dialog .button', '취소'); expect(await end).toBe(false)
    await v.open(B); await wait(30); end = v.mayEnd(); await wait(20); await click('.dialog .button', '버리고 닫기'); expect(await end).toBe(true)
    await v.open(A); await wait(30); await click('.button', '병합 이어서'); await wait(30); expect(result().state.doc.toString()).toContain('work')
  })
  it('sees that the merge was given up outside, and keeps what was typed', async () => {
    const a = await begin([two()[0]!]); a.it.git.busy = ''; a.it.git.changes = []
    await a.v.refresh(); await wait(40); expect(document.querySelector('.vc-merge')).toBeNull(); expect(said()).toContain('밖에서')
    document.body.innerHTML = '<div id="app"></div>'
    const b = await begin([two()[0]!]); result().dispatch({ changes: { from: 0, insert: 'work\n' } }); b.it.git.busy = ''; b.it.git.changes = []
    await b.v.refresh(); await wait(40)
    expect(result().state.doc.toString()).toContain('work'); find('.vc-why', '저장되지 않았습니다'); expect((find('.button', '해결 완료') as HTMLButtonElement).disabled).toBe(true)
    await click('.button', '돌아가기'); await click('.dialog .button', '버리고 돌아가기'); expect(document.querySelector('.vc-merge')).toBeNull(); expect(await b.v.mayEnd()).toBe(true)
  })
  it('leads to the typed text of a merge that ended outside, also when the page is opened anew', async () => {
    const a = await begin([two()[0]!]); a.it.git.busy = ''; a.it.git.changes = []; await a.v.open(A); await wait(40)
    expect(document.querySelector('.vc-merge')).toBeNull(); expect(said()).not.toContain('충돌')
    document.body.innerHTML = '<div id="app"></div>'
    const b = await begin([two()[0]!]); result().dispatch({ changes: { from: 0, insert: 'work\n' } }); b.it.git.busy = ''; b.it.git.changes = []; await b.v.open(A); await wait(40)
    expect(result().state.doc.toString()).toContain('work'); find('.vc-says', '밖에서')
    await click('.button', '돌아가기'); await click('.dialog .button', '버리고 돌아가기'); await wait(40); expect(document.querySelector('.vc-merge')).toBeNull(); expect(said()).not.toContain('충돌'); await b.v.open(A); await wait(40); expect(document.querySelector('.vc-merge')).toBeNull()
  })
  it('sees by itself that the merge ended when the window gets the focus, and says so only until the page is left', async () => {
    const w = await begin(two()); w.it.git.busy = ''; w.it.git.changes = []
    window.dispatchEvent(new Event('focus')); await Promise.all([w.v.refresh(), wait(60)]); expect(document.querySelector('.vc-merge')).toBeNull(); expect(said()).toContain('밖에서')
    await w.v.refresh(); await wait(30); expect(said()).toContain('밖에서')
    w.v.shown(); await wait(40); expect(said()).not.toContain('밖에서')
  })
  it('keeps typed text when the window gets the focus after the merge ended outside', async () => {
    const w = await begin(two()); result().dispatch({ changes: { from: 0, insert: 'work\n' } }); w.it.git.busy = ''; w.it.git.changes = []
    window.dispatchEvent(new Event('focus')); await wait(60); find('.vc-says', '밖에서'); expect(result().state.doc.toString()).toContain('work')
  })
  it('has a menu for the files in conflict', async () => {
    const w = await begin(two()), menu = '[aria-label="충돌 파일 메뉴"]'
    expect(all('.vc-merged .vc-state').map(e => `${e.textContent} ${e.querySelectorAll('svg').length}`)).toEqual(['해결 중 1', '충돌 1', '자동 병합됨 1']); expect(all('.vc-bar .vc-sign svg')).toHaveLength(1)
    w.it.git.changes = w.it.git.changes.filter((c: { path: string }) => c.path !== 'a.txt'); await click(menu); await click('.pitem', '다시 읽기'); await wait(40); find('.vc-says b', 'b.txt')
    await click(menu); await click('.pitem', '편집기에서 열기'); expect(w.need.open).toHaveBeenCalled()
    await click(menu); await click('.pitem', '병합 취소'); await click('.dialog .button', '되돌리기'); await wait(40); expect(w.g.abortMerge).toHaveBeenCalled()
  })
  it('goes to the file that was pressed while another one is being finished', async () => {
    const w = await begin([...two(), ['c.txt', conflict({ ours: 'c mine\n', theirs: 'c theirs\n', disk: '<<<<<<< HEAD\nc mine\n=======\nc theirs\n>>>>>>> develop\n' })]])
    let go = () => {}; w.g.resolve.mockImplementationOnce(() => new Promise<void>(r => { go = () => { w.it.git.changes = w.it.git.changes.filter((c: { path: string }) => c.path !== 'a.txt'); r() } }))
    await click('.button', '해결 완료'); await click('.vc-merged .vc-tr', 'c.txt'); go(); await wait(80); find('.vc-says b', 'c.txt'); expect(result().state.doc.toString()).toContain('c mine')
  })
  it('notices at the next failure that the merge ended outside', async () => {
    const w = await begin([two()[0]!]); result().dispatch({ changes: { from: 0, insert: 'work\n' } }); w.it.git.busy = ''; w.it.git.changes = []; w.g.resolve.mockRejectedValueOnce('충돌한 파일이 아닙니다: a.txt')
    await click('.button', '해결 완료'); await wait(40); find('.vc-says', '밖에서'); find('.vc-why', '저장되지 않았습니다'); expect(result().state.doc.toString()).toContain('work'); find('.button', '돌아가기')
  })
  it('keeps typed text when the file changes on disk', async () => {
    const w = await begin([two()[0]!]); result().dispatch({ changes: { from: 0, insert: 'work\n' } })
    w.it.conflicts.set('a.txt', conflict({ ours: 'a mine\n', theirs: 'a theirs\n', disk: 'by another program\n' })); await w.v.refresh(); await wait(40)
    expect(result().state.doc.toString()).toBe('work\na mine\na theirs\n'); find('.vc-why', '밖에서 바뀌었습니다')
  })
  it('gives a merge up only when asked twice', async () => {
    const { g } = await begin([['a.txt', conflict()]])
    await click('.button', '병합 취소'); await click('.dialog .button', '취소'); expect(g.abortMerge).not.toHaveBeenCalled()
    await click('.button', '병합 취소'); await click('.dialog .button', '되돌리기'); await wait(60)
    expect(g.abortMerge).toHaveBeenCalled(); expect(said()).toContain('취소했습니다')
  })
})

describe('SVN', () => {
  it('has its own commands and none of Git, and asks the server only when told to', async () => {
    const { v, s } = world(); await v.open(B); await wait(60)
    expect(all('.vc-acts .button').map(e => e.textContent)).toEqual(['Update', 'Synchronize', 'Lock…', 'Switch…', 'Revert…', 'Commit'])
    expect(find('.vc-tool-line', 'SVN').textContent).toBe('SVNtrunk, 리비전 7'); expect(all('.vc-sides span')[0]!.textContent).toBe('BASE 7'); expect(all('.vc-th')[0]!.textContent).toBe('RevisionDateChangesAuthorComment')
    expect(s.log).not.toHaveBeenCalled(); expect(s.incoming).not.toHaveBeenCalled()
    await row('.vc-below .vc-table', '여기를 누르면'); await row('.vc-below .vc-table', '고침'); expect(s.fileDiff).toHaveBeenCalledWith(B, 7, '/trunk/Date.java', '', 'modified')
    await click('.button', 'Synchronize'); expect(group('Update로 받을 파일')).toEqual(['Other.java'])
    await row('.vc-files', 'Fresh.java', '.tick'); type('.vc-foot textarea', '날짜'); await click('.button.main', 'Commit'); expect(s.commit).toHaveBeenCalledWith(B, ['Date.java', 'Fresh.java'], '날짜')
    await row('.vc-files', 'Date.java'); await click('.button', 'Lock'); await click('.pitem', 'Lock  Date.java'); expect(s.lock).toHaveBeenCalledWith(B, ['Date.java'], true); expect(said()).toContain('Date.java를 잠갔습니다')
  })
  it('solves a conflict of Update as Mark Resolved', async () => {
    const { v, s, g, it: w } = world(); await v.open(B); await wait(60)
    s.update.mockImplementationOnce(async () => { w.svn.changes = [change('Date.java', 'conflict')]; return true })
    await click('.button', 'Update'); await wait(60); find('.vc-says', 'Date.java'); find('.button', '나중에 하기')
    await click('.button', '해결 완료'); await wait(60)
    expect(s.resolve).toHaveBeenCalledWith(B, 'Date.java', 'one\nMINE\nTHEIRS\nend\n'); expect(g.finishMerge).not.toHaveBeenCalled(); expect(said()).toContain('Mark Resolved')
  })
  it('says why nothing works without the program', async () => {
    const { v, s } = world(); s.status.mockRejectedValue('이 PC에서 svn 명령줄 도구를 찾지 못했습니다.'); await v.open(B); await wait(60)
    expect(said()).toContain('찾지 못했습니다'); expect(v.of(B)!.name).toBe('SVN'); expect(all('.vc-acts .button')).toHaveLength(0)
  })
})

describe('Synchronize and History as in Eclipse', () => {
  const rows = () => [...document.querySelector('.vc-files .ll-rows')!.children].map(r => (r.querySelector('.vc-way')?.textContent ?? '') + r.querySelector('.name')!.textContent)
  const menu = async (text: string, item: string) => { const host = document.querySelector('.vc-files .ll-rows')!, i = [...host.children].findIndex(r => r.querySelector('.name')!.textContent === text); host.children[i]!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientY: i * 26 + 5 })); await wait(10); await click('.pitem', item) }
  it('shows folders, and what goes out, comes in and was changed on both sides', async () => {
    const { v, s, it: w, kept } = world({ list: false }); w.svn.changes = [change('src/main/java/A.java'), change('src/main/java/B.java', 'untracked'), change('web/x.jsp'), change('pom.xml')]
    s.incoming.mockResolvedValue([change('src/main/java/A.java'), change('web/new.jsp', 'added')])
    await v.open(B); await wait(60)
    expect(rows()).toEqual(['util', 'src/main/java', '→A.java', '→B.java', 'web', '→x.jsp', '→pom.xml']); expect(s.incoming).not.toHaveBeenCalled()
    await click('[aria-label^="Incoming Mode"]'); await wait(30); expect(rows()).toEqual(['util', 'src/main/java', '↔A.java', 'web', '←new.jsp'])
    await click('[aria-label^="Conflicts Mode"]'); expect(rows()).toEqual(['util', 'src/main/java', '↔A.java']); await click('[aria-label^="Outgoing Mode"]'); expect(rows()).toHaveLength(7)
    await click('[aria-label^="Incoming/Outgoing"]'); expect(rows()).toContain('←new.jsp'); expect(s.incoming).toHaveBeenCalledTimes(1)
    await row('.vc-files', 'new.jsp'); expect(s.incomingDiff).toHaveBeenCalledWith(B, 'web/new.jsp', 'added'); expect(all('.vc-sides span').map(e => e.textContent)).toEqual(['내 작업본', '저장소 최신 (HEAD)'])
    // A folder is taken into the commit, or left out, with all that is in it; what only the server has is never committed.
    await row('.vc-files', 'util', '.tick'); type('.vc-foot textarea', 'm'); await row('.vc-files', 'web', '.tick'); await click('.button.main', 'Commit'); expect(s.commit).toHaveBeenCalledWith(B, ['src/main/java/A.java', 'src/main/java/B.java', 'pom.xml'], 'm')
    await click('[aria-label="모두 접기"]'); expect(rows()).toEqual(['util', 'src/main/java', 'web', '→pom.xml']); await row('.vc-files', 'web', '.twist'); expect(rows()).toContain('→x.jsp')
    await click('[aria-label="목록으로 보기"]'); expect(kept().list).toBe(true); find('.vc-group', '커밋할 파일')
  })
  it('shows the history of one file, and that file of each revision', async () => {
    const { v, s, it: w } = world({ list: false }); w.svn.changes = [change('src/Date.java'), change('src/New.java', 'untracked')]
    s.log.mockResolvedValue([{ revision: 7, author: 'lee', date: '2026-01-02T00:00:00Z', title: '고침', path: '/trunk', files: [change('/trunk/a.txt'), change('/trunk/src/Date.java')] }])
    await v.open(B); await wait(60); await menu('Date.java', 'Show History'); expect(s.log).toHaveBeenLastCalledWith(B, 0, 100, 'src/Date.java'); expect(document.querySelector('.vc-of')!.textContent).toBe('src/Date.java')
    await row('.vc-below .vc-table', '고침'); expect(s.fileDiff).toHaveBeenLastCalledWith(B, 7, '/trunk/src/Date.java', '', 'modified')
    await click('.button', '프로젝트 전체 이력'); expect(s.log).toHaveBeenLastCalledWith(B, 0, 100, '')
    await v.history(B, B + '\\src\\New.java'); expect(s.log).toHaveBeenCalledTimes(2); find('.vc-say', '아직 커밋하지 않은')
    await v.history(B, B + '\\src'); expect(s.log).toHaveBeenLastCalledWith(B, 0, 100, 'src'); await v.history(B, B); expect(s.log).toHaveBeenLastCalledWith(B, 0, 100, '')
  })
  it('shows the history of a file in Git, and takes back one file only', async () => {
    const { v, g } = world({ list: false }); await v.history(A, A + '\\src\\A.java'); await wait(30); expect(g.log).toHaveBeenLastCalledWith(A, 0, 100, 'src/A.java')
    await menu('db.xml', 'Revert'); await click('.dialog .button', '되돌리기'); expect(g.restore).toHaveBeenCalledWith(A, ['conf/db.xml'])
  })
  it('keeps out all that was left out, however many', async () => {
    const { v, s, it: w, kept } = world({ list: false }), many = Array.from({ length: 700 }, (_, i) => change(`src/F${i}.java`)); w.svn.changes = [...many, change('pom.xml')]
    await v.open(B); await wait(60); await row('.vc-files', 'src', '.tick'); type('.vc-foot textarea', 'm'); await click('.button.main', 'Commit'); expect(s.commit).toHaveBeenCalledWith(B, ['pom.xml'], 'm')
    expect(readVcs(kept()).projects[B.toLowerCase()]!.out).toHaveLength(700)
  })
  it('compares a file that was deleted here with the one of the server', async () => {
    const { v, s, it: w } = world({ list: false }); w.svn.changes = [change('a.txt', 'deleted')]; await v.open(B); await wait(60)
    await menu('a.txt', '저장소 최신과 비교'); expect(s.incomingDiff).toHaveBeenCalledWith(B, 'a.txt', 'modified')
  })
  it('gives a late answer only to the history that asked', async () => {
    const { v, s, g, it: w } = world({ list: false }), slow = later<Revision[]>(); w.svn.changes = [change('New.java', 'untracked')]
    await v.open(B); await wait(60); s.log.mockReturnValueOnce(slow.promise); void v.history(B, B + '\\Date.java'); await wait(30)
    await v.history(B, B + '\\New.java'); slow.done([{ revision: 7, author: 'lee', date: '2026-01-02T00:00:00Z', title: '늦은 답', path: '/trunk', files: [] }]); await wait(30); find('.vc-say', '아직 커밋하지 않은')
    // The files of a commit come after the history of another file was opened.
    const files = later<Change[]>(); await v.history(A, A + '\\src\\A.java'); await wait(60); g.files.mockReturnValueOnce(files.promise); await row('.vc-below .vc-table', '첫 커밋'); await v.history(A, A + '\\conf\\db.xml'); g.fileDiff.mockClear()
    files.done([change('src/A.java')]); await wait(30); expect(g.fileDiff).not.toHaveBeenCalled(); expect(all('.vc-deep')).toHaveLength(0)
  })
  it('goes on with a long history after another project was looked at', async () => {
    const { v, s } = world({ list: false }), page = (from: number) => Array.from({ length: 100 }, (_, i): Revision => ({ revision: from - i, author: 'lee', date: '2026-01-02T00:00:00Z', title: `r${from - i}`, path: '/', files: [] })), slow = later<Revision[]>(), end = async () => { const e = document.querySelector<HTMLElement>('.vc-below .vc-table')!; e.scrollTop = 99_999; e.dispatchEvent(new Event('scroll')); await wait(60) }
    s.log.mockResolvedValueOnce(page(300)).mockReturnValueOnce(slow.promise); await v.open(B); await wait(60); await v.history(B, B); await wait(30); await end(); expect(s.log).toHaveBeenLastCalledWith(B, 200, 100, '')
    await v.open(A); await wait(60); slow.done(page(200)); await wait(30); s.log.mockResolvedValue([]); await v.open(B); await wait(60); await end(); expect(s.log).toHaveBeenLastCalledWith(B, 100, 100, '')
  })
  it('opens the file under the name it had then', async () => {
    const { v, s, g } = world({ list: false }), at = new Date().toISOString()
    g.log.mockResolvedValue([{ id: 'bbbbbbb1', short: 'bbbbbbb', author: 'kim', date: at, title: '옛날', path: 'src/Old.java' } as Commit]); g.files.mockResolvedValue([change('a.txt'), change('src/Old.java')])
    await v.history(A, A + '\\src\\A.java'); await wait(60); await row('.vc-below .vc-table', '옛날'); expect(g.fileDiff).toHaveBeenLastCalledWith(A, 'bbbbbbb1', 'src/Old.java', '')
    s.log.mockResolvedValue([{ revision: 7, author: 'lee', date: at, title: '이름', path: '/trunk', files: [change('/trunk/New.java', 'added', '/trunk/Old.java')] }, { revision: 5, author: 'lee', date: at, title: '전에', path: '/trunk', files: [change('/trunk/a.txt'), change('/trunk/Old.java')] }])
    await v.history(B, B + '\\New.java'); await wait(60); await row('.vc-below .vc-table', '전에'); expect(s.fileDiff).toHaveBeenLastCalledWith(B, 5, '/trunk/Old.java', '', 'modified')
  })
  it('leaves another project alone when an Update ends', async () => {
    const { v, s, it: w } = world({ list: false, }), slow = later<boolean>(); w.projects = [A, B, D]; s.working.mockImplementation(async (r: string) => r === B || r === D)
    await v.open(D); await wait(60); await click('[aria-label^="Incoming Mode"]'); await wait(30); expect(rows()).toContain('←Other.java')
    await v.open(B); await wait(60); s.update.mockReturnValueOnce(slow.promise); await click('.button', 'Update'); await v.open(D); await wait(60); slow.done(true); await wait(60)
    expect(rows()).toContain('←Other.java'); expect(all('.vc-page')).not.toHaveLength(0); expect(s.conflict).not.toHaveBeenCalled()
  })
})

describe('commands of the user, and no tool', () => {
  const lines = { status: 'x status', diff: 'x diff {file}', pull: 'x up', commit: 'x ci -m {message} {files}' }
  it('runs each command only for its button', async () => {
    const { v, vcs } = world({ projects: { 'c:\\work\\old': { tool: 'cmd', out: [], lines } } }); await v.open(C); await v.refresh(); await wait(60)
    expect(vcs.run).not.toHaveBeenCalled(); find('.vc-line', 'x status')
    await click('.button', '상태 새로 고침'); expect(vcs.run.mock.calls).toEqual([[C, 'x status', '', [], '']]); expect(group('바뀐 파일')).toEqual(['Board.java'])
    await row('.vc-files', 'Board.java'); expect(vcs.run).toHaveBeenCalledTimes(1); find('.vc-diff', 'x diff src/Board.java')
    await click('.button', '비교하기'); expect(all('.vc-sides span').map(e => e.textContent)).toEqual(['저장소 내용', '내 작업본']); expect(document.querySelector('.cm-merge-a')!.textContent).toContain('size = 10')
    type('.vc-foot textarea', '크기 고침'); find('.vc-line', 'x ci -m "크기 고침" src/Board.java'); await click('.button.main', '커밋'); expect(vcs.run.mock.calls.at(-1)).toEqual([C, lines.commit, '', ['src/Board.java'], '크기 고침'])
    await click('.button', '받기'); expect(vcs.run.mock.calls.at(-1)![1]).toBe('x up'); find('.vc-sides', 'x up'); expect(vcs.run).toHaveBeenCalledTimes(4)
  })
  it('warns when a commit does not say which files', async () => {
    const { v, vcs } = world({ projects: { 'c:\\work\\old': { tool: 'cmd', out: [], lines: { ...lines, commit: 'x submit' } } } }); await v.open(C); await wait(60); await click('.button', '상태 새로 고침')
    type('.vc-foot textarea', 'm'); await click('.button.main', '커밋'); find('.dialog', '{files}'); await click('.dialog .button', '취소'); expect(vcs.run).toHaveBeenCalledTimes(1)
  })
  it('goes back to what a file held before', async () => {
    const { v, vcs, it: w } = world(); const path = D + '\\merge.py'; w.past = [{ path, at: Date.now(), size: 1100 }, { path, at: Date.now() - 1, size: 900 }]
    await v.open(D); await wait(60)
    expect(group('오늘 바뀐 파일')).toEqual(['merge.py']); find('.vc-file', '2번 저장'); expect(all('.vc-th')[0]!.textContent).toBe('저장 시각파일크기'); find('.vc-tr', '1.1 KB')
    await row('.vc-below .vc-table', '900 B'); expect(vcs.pastDiff).toHaveBeenLastCalledWith(path, w.past[1]!.at); expect(all('.vc-sides span')[1]!.textContent).toBe('지금')
    await row('.vc-files', 'merge.py', '.tick'); await click('.button', '이전 내용으로'); await click('.pitem', '900 B'); await click('.dialog .button', '되돌리기'); expect(vcs.pastRestore).toHaveBeenCalledWith(path, w.past[1]!.at)
  })
})

describe('connecting a project', () => {
  it('lists seven tools, says what the PC has, and makes a repository', async () => {
    const { v, g, kept, it: w } = world(); await v.open(D); await wait(60); void v.share(); await wait(60)
    expect(all('.vc-tool b').map(e => e.textContent)).toEqual(['Git', 'SVN', 'Mercurial', 'Perforce', 'CVS', '그 밖의 도구', '연결 안 함'])
    expect(document.querySelector<HTMLInputElement>('.vc-tool input:checked')!.value).toBe('git'); expect(document.querySelector<HTMLInputElement>('.vc-auto input')!.checked).toBe(true); find('.vc-lead', 'batch')
    expect(document.querySelector<HTMLInputElement>('.vc-field input')!.value).toBe(D + '\\.git'); find('.vc-tool', '이 PC에 프로그램이 없음')
    document.querySelector<HTMLInputElement>('input[value=hg]')!.click(); expect(find('.button', 'Finish').hasAttribute('disabled')).toBe(true); find('.vc-note', '설치')
    document.querySelector<HTMLInputElement>('input[value=git]')!.click(); await click('.button', 'Cancel'); expect(g.init).not.toHaveBeenCalled(); expect(kept().projects).toEqual({})
    void v.share(); await wait(60); w.projects = [D]; g.status.mockResolvedValue({ top: D, branch: 'main', busy: '', changes: [] }); g.status.mockClear()
    document.querySelector<HTMLInputElement>('input[value=none]')!.click(); find('.vc-note', '나중에 언제든 연결할 수 있습니다.'); document.querySelector<HTMLInputElement>('input[value=git]')!.click(); await click('.button', 'Finish'); await wait(60)
    expect(g.init).toHaveBeenCalledWith(D); expect(kept().projects['c:\\work\\batch']!.tool).toBe('git'); find('.vc-tool-line', 'main')
  })
  it('keeps the commands of another tool, and shows why a server said no', async () => {
    const { v, s, vcs, kept } = world(); await v.open(D); await wait(60); void v.share(); await wait(60)
    document.querySelector<HTMLInputElement>('input[value=svn]')!.click(); s.connect.mockRejectedValueOnce('서버에 닿지 못했습니다.')
    const f = () => [...document.querySelectorAll<HTMLInputElement>('.vc-field input')]; expect(f().map(e => e.value)).toEqual(['', ''])
    f()[0]!.value = 'svn://example.invalid/r/'; f()[0]!.dispatchEvent(new Event('input')); f()[1]!.value = '/trunk/batch'; f()[1]!.dispatchEvent(new Event('input')); await click('.button', 'Finish')
    expect(s.connect).toHaveBeenCalledWith(D, 'svn://example.invalid/r/trunk/batch'); find('.vc-wrong', '닿지 못했습니다'); expect(kept().projects).toEqual({})
    document.querySelector<HTMLInputElement>('input[value=cmd]')!.click(); expect(all('.vc-field span').map(e => e.textContent)).toEqual(['상태 확인 명령', '비교 명령', '받기 명령', '커밋 명령'])
    await click('.button', 'Finish'); find('.vc-wrong', '상태 확인 명령'); f()[0]!.value = ' x status '; f()[0]!.dispatchEvent(new Event('input')); await click('.button', 'Finish'); await wait(60)
    expect(kept().projects['c:\\work\\batch']!.lines!.status).toBe('x status'); expect(vcs.run).not.toHaveBeenCalled(); find('.vc-tool-line', '명령줄로 연결')
  })
  it('finds nothing by itself when told not to', async () => {
    const { v, g } = world({ auto: false }); await v.open(A); expect(v.of(A)!.way).toBe('none'); expect(g.status).not.toHaveBeenCalled()
  })
})
