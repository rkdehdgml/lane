import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command } from '../src/commands'
import { Setup, type SetupNeeds } from '../src/setup'
import type { Check, Facts, Found, NewProject, Report, SetupHost, Tool } from '../src/setup/host'
import { applyKeys, clashes, keysOf, type Scheme, showKeys, stroke, TABLE } from '../src/setup/keys'
import { freshSetup, heapFor, keepWorkspace, savedSetup, type SetupSaved } from '../src/setup/saved'
import { compare, readTeam } from '../src/setup/teamsetup'
import { verdict } from '../src/setup/plugins'
import { since } from '../src/setup/welcome'
import { key } from '../src/paths'
import { Store } from '../src/store'
import type { FileText, Host } from '../src/types'
import { wait } from './help'

const sources = import.meta.glob<string>('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }), src = (f: string) => sources['../src/' + f] ?? ''
const command = (id: string, keys = ''): Command => ({ id, name: id, keys, run: () => undefined })
/** Every command of the program as it stands in the source, without starting it. */
const all = (): Command[] => {
  const out: Command[] = []
  for (const f of ['app.ts', 'servers/index.ts', 'setup/index.ts', 'vcs/index.ts', 'agents/index.ts']) for (const m of src(f).matchAll(/id: '(\w+)', name: (?:'[^']*'|[^,]+), keys: '([^']*)'/g)) if (!out.some(c => c.id === m[1])) out.push(command(m[1]!, m[2]))
  // The agents write their names and keys in a shorter way.
  for (const m of src('app.ts').matchAll(/(\w+): \['[^']*', '((?:Ctrl|Alt|Shift|F\d)[^']*)'\]/g)) out.push(command(m[1]!, m[2]))
  expect(out.some(c => c.id === 'newSession')).toBe(true)
  return out
}
const found = (path: string, more: Partial<Found> = {}): Found => ({ name: path.split('\\').pop()!, path, problem: '', kinds: ['Java'], vcs: 'Git', run: '', project: true, ...more })
const tool = (id: string, more: Partial<Tool> = {}): Tool => ({ id, name: id, note: '', group: 'db', path: 'C:\\x\\' + id, version: '', get: 'example', checks: [], rivals: [], own: false, ...more })
const check = (result: Check['result']): Check => ({ what: 'w', need: 'n', now: 'x', result })

function world(saved: Partial<SetupSaved> = {}) {
  const disk = new Map<string, string>(), kept: { now: unknown } = { now: { ...freshSetup(), ...saved } }, projects: string[] = [], commands = all(), store = new Store(null)
  const facts: Facts = { jdks: [{ version: 17, path: 'C:\\jdk17' }], python: 'C:\\py.exe', node: 'n', npm: 'n', pnpm: '', yarn: '', maven: '', gradle: '', svn: '', git: 'g', home: 'C:\\home' }
  const report: Report = { processes: [{ pid: 1, parent: 0, name: 'lane.exe', part: 'lane', memory: 50 << 20 }, { pid: 2, parent: 1, name: 'java.exe', part: 'java', memory: 300 << 20 }], total: 350 << 20, heap: { used: 100 << 20, size: 200 << 20 }, heapNote: '', ram: 32 * 2 ** 30, free: 2 ** 33 }
  const setup = {
    look: vi.fn(async (p: string[]) => p.map(x => found(x, x.includes('none') ? { problem: '없는 폴더입니다.' } : { project: !x.includes('space') }))), survey: vi.fn(async (d: string) => ({ here: found(d, { project: false }), inside: [found(d + '\\a'), found(d + '\\docs', { project: false, kinds: ['문서'], vcs: '' }), found(d + '\\b')] })),
    facts: vi.fn(async () => facts), create: vi.fn(async (a: NewProject) => ({ path: a.dir, open: a.dir + '\\x', next: '', notes: ['알림'] })), tools: vi.fn(async (): Promise<Tool[]> => []), register: vi.fn(async (p: string): Promise<[string, string]> => ['driver:' + p.toLowerCase(), p]),
    backup: vi.fn(async (_k: string, _t: string) => 'C:\\b'), backups: vi.fn(async () => [] as { path: string; time: number; text: string }[]), changed: vi.fn(async (): Promise<[string, number][]> => []), times: vi.fn(async (p: string[]) => p.map(x => disk.has(key(x)) ? 5 : 0 as number)), encoding: vi.fn(async () => ''), findText: vi.fn(async () => ({ hits: [], files: 7, more: false })), findFiles: vi.fn(async () => []),
    lombok: vi.fn(async (_on: boolean) => undefined), measure: vi.fn(async () => report), sinceStart: vi.fn(async () => 1234), restart: vi.fn(async () => undefined),
  } satisfies SetupHost
  const file = (path: string, text: string): FileText => ({ path, text, encoding: 'UTF-8', bom: false, eol: '\n', stamp: '1', readOnly: '' })
  const git = { init: vi.fn(async () => undefined), status: vi.fn(async () => 'status') }
  const host = {
    git, read: vi.fn(async (p: string) => { const t = disk.get(key(p)); if (t === undefined) throw '파일이 없습니다'; return file(p, t) }), save: vi.fn(async (f: FileText) => { disk.set(key(f.path), f.text); return '2' }), create: vi.fn(async (d: string, n: string, dir: boolean, t: string) => { if (!dir) disk.set(key(`${d}\\${n}`), t); return `${d}\\${n}` }),
    list: vi.fn(async (d: string) => { if (d.endsWith('.team')) throw '없는 폴더'; return [{ name: '.env', path: d + '\\.env', dir: false }, { name: 'a', path: d + '\\a', dir: false }] }), pickFolder: vi.fn(async () => 'D:\\picked'), pickFile: vi.fn(async () => 'D:\\picked.jar'),
    lang: { find: vi.fn(async () => 'pylsp'), start: vi.fn() }, java: { info: vi.fn(async () => ({ jdks: facts.jdks })) }, db: { drivers: vi.fn(async () => ['C:\\m2\\a.jar']), start: vi.fn(async () => 'link') }, findText: vi.fn(async () => ({ hits: [], files: 1, more: false })), findFiles: vi.fn(async () => []), project: vi.fn(async () => ({ maven: true })), tomcat: vi.fn(async () => 'ready'),
  }
  let after = () => undefined as void
  const need = {
    host: host as unknown as Host, setup, store, saved: () => kept.now, keep: vi.fn((s: SetupSaved) => { kept.now = s }), commands, root: () => projects[0] ?? '', projects: () => projects,
    openProject: vi.fn(async (p: string) => { if (p.includes('gone')) return false; if (!projects.includes(p)) projects.push(p); after(); return true }), closeProjects: vi.fn(async () => { projects.splice(0); after(); return true }), openFile: vi.fn(async (_f: unknown) => undefined), openPage: vi.fn(), showWelcome: vi.fn(), run: vi.fn(), sessions: () => [], theme: vi.fn(), javaRestart: vi.fn(), refreshTree: vi.fn(async () => undefined), layout: vi.fn(), view: () => null,
    runs: { busy: '', watch: new Set<() => void>() }, runText: vi.fn(() => '{}'), takeRun: vi.fn(), tell: vi.fn(), alert: vi.fn(), openFiles: () => [{ path: 'C:\\w\\b\\B.java', root: 'C:\\w\\b' }, { path: 'C:\\w\\a\\gone.java', root: 'C:\\w\\a' }], wake: { java: vi.fn(), git: vi.fn(), db: vi.fn() }, mayRestart: vi.fn(async () => true),
  } satisfies SetupNeeds
  const s = new Setup(need)
  after = () => s.opened()
  return { s, need, setup, host, disk, kept, projects, store, commands, now: () => savedSetup(kept.now) }
}
const $ = (q: string) => document.querySelector<HTMLElement>(q)!, $$ = (q: string) => [...document.querySelectorAll<HTMLElement>(q)]
const press = (text: string, at = '.su-frame') => { const b = $$(at + ' button, ' + at + ' [role=treeitem]').filter(x => x.textContent!.trim() === text && !x.hidden).at(-1); if (!b) throw new Error('no ' + text); b.click() }
const field = (label: string) => $$(`[aria-label="${label}"]`).at(-1) as HTMLInputElement
const type = (label: string, v: string) => { const f = field(label); f.value = v; f.dispatchEvent(new Event('input', { bubbles: true })); f.dispatchEvent(new Event('change', { bubbles: true })) }
const pick = (value: string) => { const r = $$('input[type=radio]').find(x => (x as HTMLInputElement).value === value) as HTMLInputElement; r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })) }
beforeEach(() => { document.body.replaceChildren(); document.head.replaceChildren() })

describe('keys', () => {
  const plan = (scheme: Scheme) => ({ scheme, custom: {}, doubleShift: true })
  it('has the keys of the table in all three schemes', () => {
    const cs = all(), row = (s: Scheme) => TABLE.map(([id]) => showKeys(keysOf(s, cs.find(c => c.id === id)!)))
    expect(row('eclipse')).toEqual(['Ctrl+Shift+T', 'Ctrl+H', 'Ctrl+D', 'Ctrl+Alt+↓', 'Alt+Shift+R', 'Ctrl+1', 'Ctrl+Shift+F'])
    expect(row('vscode')).toEqual(['Ctrl+T', 'Ctrl+Shift+F', 'Ctrl+Shift+K', 'Shift+Alt+↓', 'F2', 'Ctrl+.', 'Shift+Alt+F'])
    expect(row('intellij')).toEqual(['Ctrl+N', 'Ctrl+Shift+F', 'Ctrl+Y', 'Ctrl+D', 'Shift+F6', 'Alt+Enter', 'Ctrl+Alt+L'])
  })
  it('has no clash with the real commands of the program', () => {
    const cs = all()
    expect(cs.length).toBeGreaterThan(60)
    for (const s of ['eclipse', 'vscode', 'intellij'] as const) expect(clashes(cs, plan(s)).map(x => `${s} ${x.keys}: ${x.a.id}, ${x.b.id}`)).toEqual([])
  })
  it('changes commands and brings them back', () => {
    const cs = [command('find', 'Ctrl+H'), command('save', 'Ctrl+S'), command('everywhere', 'Shift Shift')]
    applyKeys(cs, { scheme: 'vscode', custom: { save: 'F4' }, doubleShift: false })
    expect(cs.map(c => c.keys)).toEqual(['Ctrl+Shift+F', 'F4', ''])
    applyKeys(cs, plan('eclipse'))
    expect(cs.map(c => c.keys)).toEqual(['Ctrl+H', 'Ctrl+S', 'Shift Shift'])
  })
  it('finds clashes, also with the first of two strokes and in another order', () => {
    const cs = [command('a', 'Alt+Shift+X, R'), command('b', 'Alt+Shift+X, T'), command('c', 'Ctrl+A / F9')], p = (custom: Record<string, string>) => clashes(cs, { scheme: 'eclipse', custom, doubleShift: true }).length
    expect([p({}), p({ c: 'Shift+Alt+X' }), p({ a: 'F9' }), p({ a: '' })]).toEqual([0, 2, 1, 0])
  })
  it('reads a stroke by its place on the keyboard', () => {
    const e = (code: string, m = '') => stroke({ code, ctrlKey: m.includes('c'), altKey: m.includes('a'), shiftKey: m.includes('s'), metaKey: false })
    expect([e('KeyK', 'cs'), e('ArrowDown', 'a'), e('F2'), e('KeyA'), e('KeyA', 's'), e('ControlLeft', 'c')]).toEqual(['Ctrl+Shift+K', 'Alt+Down', 'F2', '', '', ''])
  })
})

describe('what is kept', () => {
  it('survives broken storage', () => {
    for (const x of [null, 3, 'x', [], { parts: 1, workspaces: [3, {}], team: 4, custom: [1], added: [['a']], fontSize: 900, scheme: 'emacs', before: {} }]) expect(savedSetup(x)).toEqual(freshSetup())
    expect(savedSetup({ parts: { java: 'off', git: 'off', db: 'start' } }).parts).toMatchObject({ java: 'first', git: 'off', db: 'start' })
    expect(heapFor(8 * 2 ** 30)).toBe(512); expect(heapFor(32 * 2 ** 30)).toBe(2048); expect(heapFor(0)).toBe(512)
  })
  it('keeps one entry for a workspace', () => {
    const s = keepWorkspace(keepWorkspace(freshSetup(), 'C:\\W', ['a'], 1), 'c:\\w', ['b'], 2)
    expect(s.workspaces).toEqual([{ path: 'c:\\w', folders: ['b'], used: 2 }])
  })
})

describe('new project', () => {
  it('goes through its steps for every kind and makes what was chosen', async () => {
    for (const [kind, label] of [['spring', '빌드 도구'], ['java', '빌드 도구'], ['web', 'Target runtime'], ['ts', '패키지 관리'], ['py', 'Python'], ['mvn', '만드는 방법'], ['egov', '실행환경 버전'], ['any', '']] as const) {
      const w = world(); w.s.newProject(); await wait()
      expect((document.querySelector('input[type=radio]:checked') as HTMLInputElement).value).toBe('spring')
      expect($$('.su-choice')).toHaveLength(8)
      pick(kind); press('Next >')
      if (label) expect(field(label)).toBeTruthy(); else expect($('.su-main').textContent).toContain('파일을 추가하면 형식에 맞는 편집기가 열립니다.')
      type('Project name', 'my-shop'); expect(field('위치').value).toBe('C:\\home\\my-shop')
      press('Next >')
      expect($$('.su-sum dd').map(d => d.textContent)).toEqual([expect.any(String), 'my-shop', 'C:\\home\\my-shop', 'Git 저장소 만들기'])
      expect(w.setup.create).not.toHaveBeenCalled()
      press('Finish'); await wait(5)
      expect(w.setup.create.mock.calls[0]![0]).toMatchObject({ kind, name: 'my-shop', dir: 'C:\\home\\my-shop' })
      expect(w.host.git.init).toHaveBeenCalledWith('C:\\home\\my-shop'); expect(w.projects).toEqual(['C:\\home\\my-shop']); expect(w.need.openFile).toHaveBeenCalled()
      expect(document.querySelector('.su-frame')).toBeNull(); await vi.waitFor(() => press('확인', '.dialog')); await wait()
    }
  })
  it('stays open and says why when it cannot be made', async () => {
    const w = world(); w.setup.create.mockRejectedValueOnce('이미 있는 폴더입니다'); w.s.newProject(); await wait()
    press('Next >'); type('Project name', 'a?b'); press('Next >'); expect($('.su-why').textContent).toContain('이름에')
    type('Project name', 'ok'); press('Next >'); press('Finish'); await wait(5)
    expect($('.su-why').textContent).toContain('이미 있는'); expect(w.projects).toEqual([]); press('Cancel'); expect(document.querySelector('.su-frame')).toBeNull()
  })
  it('filters the kinds', async () => { world().s.newProject(); await wait(); type('종류 검색', '파이'); expect($$('.su-choice')).toHaveLength(0); type('종류 검색', 'react'); expect($$('.su-choice b').map(b => b.textContent)).toEqual(['JavaScript, TypeScript']); press('Cancel') })
})

describe('folders and workspaces', () => {
  it('opens only what is ticked', async () => {
    const w = world(); w.s.folder({ path: 'C:\\w' }); await wait()
    expect($$('.su-list th').map(t => t.textContent)).toEqual(['찾은 폴더', '내용', '형상관리', '실행 방법'])
    const boxes = $$('.su-list input') as HTMLInputElement[]
    expect(boxes.map(b => b.checked)).toEqual([false, true, false, true])
    expect($$('.su-list tr')[3]!.textContent).toContain('없음실행 안 함')
    boxes[3]!.click(); boxes[2]!.click(); $$('.su-body > .su-tick input')[0]!.click()
    press('열기'); await wait(5)
    expect(w.projects).toEqual(['C:\\w\\a', 'C:\\w\\docs']); expect(w.now().dots).toBe(false); expect(w.need.refreshTree).toHaveBeenCalled(); expect(w.need.wake.java).not.toHaveBeenCalled()
  })
  it('gets the build ready for an import, and cancel opens nothing', async () => {
    const w = world(); w.s.folder({ path: 'C:\\w', way: 'import' }); await wait(); press('열기'); await wait(5); expect(w.need.wake.java).toHaveBeenCalledTimes(1)
    const v = world(); v.s.folder({ path: 'C:\\w' }); await wait(); press('Cancel'); await wait(); expect(v.need.openProject).not.toHaveBeenCalled()
  })
  it('changes between workspaces and keeps the projects of each', async () => {
    const w = world(); expect(await w.s.start()).toBe(true); await wait()
    expect(field('Workspace').value).toBe('C:\\home')
    type('Workspace', 'C:\\none'); press('Launch'); await wait(5); expect($('.su-why').textContent).toContain('없는 폴더')
    type('Workspace', 'C:\\space1'); pick('web'); press('Launch'); await wait(5)
    expect(w.now()).toMatchObject({ workspace: 'C:\\space1', ask: true, mode: 'web', parts: { java: 'start', git: 'first' } })
    press('열기'); await wait(5)
    expect(w.projects).toEqual(['C:\\space1\\a', 'C:\\space1\\b']); expect(w.need.wake.java).toHaveBeenCalledTimes(1); expect(w.need.wake.git).not.toHaveBeenCalled()
    w.s.workspace(); type('Workspace', 'C:\\space2'); $$('.su-tick input')[0]!.click(); press('Launch'); await wait(5); press('Cancel')
    expect(w.projects).toEqual([]); expect(w.now().ask).toBe(false)
    w.s.workspace(); type('Workspace', 'C:\\space1'); press('Launch'); await wait(5)
    expect(w.projects).toEqual(['C:\\space1\\a', 'C:\\space1\\b'])
  })
  it('opens the last workspace without asking, and forgets no project whose drive is away', async () => {
    const w = world({ ask: false, workspace: 'C:\\w', workspaces: [{ path: 'C:\\w', folders: ['C:\\w\\a', 'E:\\gone'], used: 1 }] })
    expect(await w.s.start()).toBe(false); expect(w.projects).toEqual(['C:\\w\\a']); await wait(); expect(w.s.startMs).toBe(1234)
    await w.s.open(['C:\\w\\c'], false)
    expect(w.now().workspaces[0]!.folders).toEqual(['C:\\w\\a', 'C:\\w\\c', 'E:\\gone'])
  })
  it('leaves the workspace alone after Cancel', async () => {
    const w = world({ workspace: 'C:\\w', workspaces: [{ path: 'C:\\w', folders: ['C:\\w\\a'], used: 1 }] }); await w.s.start(); press('Cancel')
    await w.s.open(['D:\\other'], false); expect(w.now().workspaces[0]!.folders).toEqual(['C:\\w\\a'])
  })
})

describe('preferences', () => {
  it('counts only after Apply', async () => {
    const w = world(), find = () => w.commands.find(c => c.id === 'find')!.keys; await w.s.start('x')
    w.s.settings(); expect($('.su-leaf.on').textContent).toBe('Keys'); expect($$('.su-leaf').map(l => l.textContent)).toEqual(['General', 'Appearance', 'Editors', 'Keys', 'Startup and Shutdown', 'Java', 'JavaScript, TypeScript', 'Python', 'eGovFrame', 'Maven', 'Server', 'Team', 'Git', 'SVN', '다른 형상관리', '에이전트'])
    expect($$('.su-choice small').map(e => e.textContent)).toEqual(['기본값, 쓰던 그대로', 'Windows 기본 배열', 'Windows 기본 배열']); expect(document.querySelector('.su-more[open]')).toBeNull()
    pick('vscode'); expect($$('.su-key')[0]!.textContent).toBe('Ctrl+T'); press('Cancel'); expect(find()).toBe('Ctrl+H')
    w.s.settings(); pick('vscode'); press('Apply'); await wait(); expect(find()).toBe('Ctrl+Shift+F'); expect(document.querySelector('.su-frame')).toBeTruthy()
    press('Restore Defaults'); press('Apply and Close'); await wait(); expect(find()).toBe('Ctrl+H'); expect(document.querySelector('.su-frame')).toBeNull()
  })
  it('tells about a clash before it is kept', async () => {
    const w = world(); await w.s.start('x'); w.s.settings(); $$('.su-key')[1]!.click()
    $('.shade:last-child .dialog').dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 's', ctrlKey: true, bubbles: true })); await wait()
    expect($('.su-main .su-warn').textContent).toContain('Ctrl+S'); press('Apply and Close'); await wait()
    expect(document.body.textContent).toContain('키가 겹칩니다'); press('취소', '.dialog'); await wait(); expect(w.now().custom).toEqual({}); press('Cancel')
  })
  it('has every setting of the page before it', async () => {
    const w = world(); w.s.settings('java'); await wait(); for (const l of ['메모리 한도', '쉬면 끄기', 'JDK']) expect(field(l)).toBeTruthy()
    field('메모리 한도').value = '2048'; field('메모리 한도').dispatchEvent(new Event('change')); press('Appearance'); expect(field('화면 색')).toBeTruthy(); field('화면 색').value = 'dark'; field('화면 색').dispatchEvent(new Event('change')); press('Maven'); type('settings.xml', 'C:\\s.xml'); press('Editors'); field('글자 크기').value = '18'; field('글자 크기').dispatchEvent(new Event('change'))
    press('Apply and Close'); await wait(); expect(w.need.tell).toHaveBeenCalledWith(expect.stringContaining('찾을 수 없습니다')); w.disk.set('c:\\s.xml', '<settings/>'); press('Apply and Close'); await wait()
    expect(w.store.now.settings).toMatchObject({ heap: 2048, maven: 'C:\\s.xml' }); expect(w.need.theme).toHaveBeenCalledWith('dark'); expect(w.need.javaRestart).toHaveBeenCalledTimes(1); expect(document.head.textContent).toContain('18px')
  })
  it('opens the page that another window calls by its name', () => {
    const w = world(); for (const [name, page] of [['Appearance', 'Appearance'], ['Java', 'Java'], ['JavaScript, TypeScript', 'JavaScript, TypeScript'], ['Python', 'Python'], ['Server', 'Server'], ['Team', 'Git'], ['Keys', 'Keys'], ['?', 'Keys']] as const) { w.s.settings(name); expect($('.su-leaf.on').textContent, name).toBe(page); press('Cancel') }
  })
  it('filters and folds the tree, and leads to the other windows', async () => {
    const w = world(); w.s.settings(); press('Java'); expect(field('메모리 한도')).toBeTruthy(); $$('.su-leaf').find(l => l.textContent === 'Java')!.querySelector('button')!.click(); expect($$('.su-leaf').some(l => l.textContent === 'Code Style')).toBe(true)
    type('설정 검색', '톰캣'); expect($$('.su-leaf').map(l => l.textContent)).toEqual(['Server']); type('설정 검색', ''); press('Startup and Shutdown'); expect(w.need.openPage).toHaveBeenCalled(); expect(document.querySelector('.su-frame')).toBeNull()
    w.s.settings(); press('다른 형상관리'); w.s.settings(); press('에이전트'); expect(w.need.run.mock.calls).toEqual([['share'], ['agentPrefs']])
  })
})

describe('performance', () => {
  it('shows numbers only after they were measured, and starts anew with the choice', async () => {
    const w = world(); w.s.performance(); const p = w.need.openPage.mock.calls[0]![0]; document.body.append(p.el); p.shown!()
    expect($$('.su-cell b').map(b => b.textContent)).toEqual(['측정 전', '측정 전', '측정 전', '측정 전']); expect($$('td:last-child').every(t => t.textContent === '측정 전')).toBe(true)
    w.need.runs.busy = '컴파일하는 중'; w.need.runs.watch.forEach(f => f()); await wait(15); w.need.runs.busy = ''; w.need.runs.watch.forEach(f => f())
    w.s.started(); await wait(); press('측정 시작', '.su-page'); await wait()
    expect($$('.su-cell b').map(b => b.textContent)).toEqual(['1.2초', '350 MB', '100 MB', '0.0초']); expect($$('td:last-child').map(t => t.textContent)).toEqual(['300 MB', '실행 안 함', 'Java에 포함', '실행 안 함', '실행 안 함', '실행 안 함'])
    expect([...(field('Java 개발 도구 불러오는 때') as unknown as HTMLSelectElement).options].map(o => o.text)).toEqual(['시작할 때', '처음 쓸 때'])
    field('Git 불러오는 때').value = 'off'; field('Git 불러오는 때').dispatchEvent(new Event('change')); field('최대 힙 메모리').value = 'auto'; field('최대 힙 메모리').dispatchEvent(new Event('change'))
    w.need.mayRestart.mockResolvedValueOnce(false); press('적용하고 다시 시작', '.su-page'); await wait(); expect(w.setup.restart).not.toHaveBeenCalled(); expect(w.now().parts.git).toBe('first')
    press('적용하고 다시 시작', '.su-page'); await wait(); expect(w.setup.restart).toHaveBeenCalled(); expect(w.now()).toMatchObject({ askNext: true, heapAuto: true, parts: { git: 'off' } }); expect(w.store.now.settings.heap).toBe(2048)
    p.shown!(); press('이전 설정으로 되돌리기', '.su-page'); await wait(); expect(w.now().parts.git).toBe('first'); expect(w.store.now.settings.heap).toBe(512)
  })
  it('comes back with the choice of a workspace and the open projects in it, also with a folder on the command line', async () => {
    const w = world(); await w.s.start('C:\\w\\a'); w.projects.push('C:\\w\\a', 'C:\\w\\b'); w.s.performance(); const p = w.need.openPage.mock.calls[0]![0]; document.body.append(p.el); p.shown!(); press('적용하고 다시 시작', '.su-page'); await wait()
    const v = world(w.now()); expect(v.now().workspaces[0]).toMatchObject({ path: 'C:\\w', folders: ['C:\\w\\a', 'C:\\w\\b'] }); expect(await v.s.start('C:\\w\\a')).toBe(true); expect(field('Workspace').value).toBe('C:\\w')
    v.disk.set(key('C:\\w\\b\\B.java'), 'x'); press('Launch'); await wait(5); expect(v.projects).toEqual(['C:\\w\\a', 'C:\\w\\b']); expect(v.need.openFile.mock.calls).toEqual([[{ path: 'C:\\w\\b\\B.java', root: 'C:\\w\\b' }]]); expect(v.now().reopen).toEqual([]); const u = world(v.now()); expect(await u.s.start('C:\\w\\a')).toBe(false)
  })
  it('really keeps back what is switched off', async () => {
    const w = world({ parts: { java: 'first', server: 'off', maven: 'off', git: 'off', db: 'off', lang: 'off' }, dots: false, skipBig: false, encoding: 'EUC-KR' }), h = w.s.host(w.need.host), cs = w.s.guard([command('runServer'), command('db'), command('links')])
    await expect(h.git.status('x')).rejects.toThrow('Git이 꺼져'); await expect(h.db.start(vi.fn(), vi.fn())).rejects.toThrow('꺼져'); await expect(h.tomcat('x', {} as never)).rejects.toThrow('꺼져')
    expect(await h.lang.find('python')).toBe(''); expect((await h.project('x')).maven).toBe(false); expect(w.s.javaConfig()).toEqual({ import: { maven: { enabled: false } } }); expect(cs.map(c => c.when!())).toEqual([false, false, true]); expect([w.s.offReason('db'), w.s.offReason('links')]).toEqual([expect.stringContaining('DB 도구가 꺼져'), ''])
    expect((await h.list('C:\\a', false)).map(e => e.name)).toEqual(['a']); expect((await h.findText('x', {} as never, 1)).files).toBe(7)
    w.disk.set(key('C:\\A.java'), 'class A {}'); w.disk.set(key('C:\\B.java'), '// 가'); w.disk.set(key('C:\\c.json'), '{}')
    expect(await Promise.all(['C:\\A.java', 'C:\\B.java', 'C:\\c.json'].map(async p => (await h.read(p)).encoding))).toEqual(['EUC-KR', 'UTF-8', 'UTF-8'])
    expect(w.host.git.status).not.toHaveBeenCalled(); w.s.keep({ parts: freshSetup().parts }); expect(await h.git.status('x')).toBe('status')
  })
})

describe('team', () => {
  it('compares and counts what differs', () => {
    const rows = compare({ encoding: 'EUC-KR', formatter: '', java: 17, tomcat: '', maven: '', tools: ['git'] }, { encoding: 'UTF-8', java: 17, tomcat: '10.1', tools: ['git', 'lombok'] })
    expect(rows.map(r => [r.name, r.same])).toEqual([['파일 인코딩', false], ['코드 정렬', true], ['Java', true], ['Tomcat', false], ['Maven 저장소', true], ['필수 도구', false]]); expect(rows[5]!.state).toContain('1개 부족')
  })
  it('understands other names of one thing, and says so when it does not', () => {
    for (const e of ['MS949', 'ms949', 'CP949', 'x-windows-949', 'euc-kr', 'EUCKR']) expect(readTeam(JSON.stringify({ encoding: e })), e).toEqual({ encoding: 'EUC-KR' })
    expect(readTeam('{"encoding":"utf8","java":"JavaSE-17","tomcat":"v9.0"}')).toEqual({ encoding: 'UTF-8', java: 17, tomcat: '9.0' })
    const row = compare({ encoding: 'UTF-8', formatter: '', java: 17, tomcat: '', maven: '', tools: [] }, readTeam('{"encoding":"latin-9"}'))[0]!; expect(row).toMatchObject({ team: 'latin-9', state: '알 수 없는 값' })
  })
  it('knows the Tomcat of the server that is used', async () => {
    const w = world(); await w.s.open(['C:\\p'], false); localStorage.setItem('lane.servers', JSON.stringify({ roots: { [key('C:\\p')]: { servers: [{ id: 'ab', name: 'S', home: 'C:\\t10' }] } } }))
    try {
      w.setup.tools.mockImplementation((async (a: { added: [string, string][] }) => a.added.map(([id, path]) => tool(id, { path, version: '10.1.63' }))) as never); w.disk.set(key('C:\\p\\.team\\lane-settings.json'), '{"tomcat":"v9.0"}'); w.s.teamSetup(); await wait(5)
      expect($('.su-list').textContent).toContain('Tomcatv10.1v9.0다름'); press('Cancel')
    } finally { localStorage.removeItem('lane.servers') }
  })
  it('takes no path out of the project and no strange value', () => {
    expect(readTeam('{"formatter":"C:/x.xml","maven":"../s.xml","java":"17","tools":["git",3,"<b>"],"encoding":"x"}')).toEqual({ java: 17, tools: ['git'], odd: { encoding: 'x' } }); expect(() => readTeam('[]')).toThrow('형식')
  })
  it('applies only what differs, after a backup, and keeps keys', async () => {
    const w = world(); await w.s.open(['C:\\p'], false); w.disk.set(key('C:\\p\\.team\\lane-settings.json'), JSON.stringify({ encoding: 'EUC-KR', java: 21, keys: 'vscode', tools: ['lombok'] })); w.setup.tools.mockResolvedValue([tool('lombok')]); w.s.keep({ off: ['lombok'] })
    w.s.teamSetup(); await wait(5); expect($('.su-buttons .main').textContent).toBe('다른 항목 3개 적용'); expect($$('.su-body > .su-tick input').every(i => (i as HTMLInputElement).checked)).toBe(true)
    press('다른 항목 3개 적용'); await wait(5)
    expect(w.setup.backup).toHaveBeenCalledWith('settings', expect.any(String)); expect(w.now()).toMatchObject({ encoding: 'EUC-KR', off: [], scheme: 'eclipse' }); expect(document.body.textContent).toContain('JDK 21이 없습니다'); press('확인', '.dialog')
  })
  it('writes no account, no password and no path of this computer', async () => {
    const w = world(); await w.s.open(['C:\\p'], false); w.store.set({ settings: { ...w.store.now.settings, maven: 'C:\\Users\\someone\\settings.xml' } }); w.need.runText.mockReturnValue(JSON.stringify({ port: 8080, user: 'scott', args: { a: { args: '--password=tiger', vm: '-Xmx1g' } }, databases: ['jdbc:x://h/db', 'jdbc:x://scott:tiger@h/db'], home: 'C:\\Users\\someone' }))
    w.s.teamSetup(); await wait(5); expect($('.su-list').textContent).toContain('읽지 못했습니다'); expect($$('.su-list table')).toHaveLength(0); press('현재 설정을 팀 파일로 저장'); await wait(10)
    const t = w.disk.get(key('C:\\p\\.team\\lane-settings.json'))!; expect(t).toContain('8080'); expect(t).toContain('jdbc:x://h/db'); expect(t).not.toMatch(/scott|tiger|someone/); press('Cancel')
  })
  it('tells once when the file changed', async () => {
    const w = world(); w.disk.set(key('C:\\p\\.team\\lane-settings.json'), '{}'); await w.s.open(['C:\\p'], false); await wait(5); expect(w.need.alert).toHaveBeenCalledTimes(1); await w.s.checkTeam(); expect(w.need.alert).toHaveBeenCalledTimes(1)
    w.s.keep({ team: { ...w.s.saved.team, watch: false } }); w.setup.times.mockResolvedValue([9]); await w.s.checkTeam(); expect(w.need.alert).toHaveBeenCalledTimes(1)
  })
})

describe('tools', () => {
  it('judges only by what was looked at', () => {
    const on = (id: string) => id !== 'off'
    expect([tool('a'), tool('off'), tool('a', { path: '' }), tool('a', { checks: [check('bad')] }), tool('a', { rivals: ['b'] }), tool('a', { rivals: ['off'], checks: [check('clash')] })].map(t => verdict(t, on))).toEqual(['on', 'off', 'absent', 'check', 'clash', 'on'])
  })
  it('does not call a tool of the Java analysis on while that is off', async () => {
    expect([verdict(tool('lombok'), id => id !== 'java'), verdict(tool('lombok'), () => true), verdict(tool('git'), id => id !== 'java')]).toEqual(['asleep', 'on', 'on'])
    const w = world(); w.store.set({ settings: { ...w.store.now.settings, java: false } }); w.s.keep({ off: ['lombok'] }); w.setup.tools.mockResolvedValue([tool('lombok', { group: 'frame' })]); w.s.plugins(); await wait(5); press('켜기'); await wait(5)
    expect(w.need.tell).toHaveBeenCalledWith(expect.stringContaining('Java 분석이 꺼져')); expect($('.su-verdict').textContent).toBe('Java 분석이 꺼져 있어 쓰이지 않음'); press('Close')
  })
  it('switches a tool off and on again, and says that no Eclipse plugin fits', async () => {
    const w = world(); w.setup.tools.mockResolvedValue([tool('lombok', { group: 'frame' }), tool('lang:go', { group: 'lang', path: '' })]); w.s.plugins(); await wait(5)
    expect($('.su-left').textContent).toContain('플러그인은 Lane에 설치할 수 없습니다'); expect($$('.su-tabs .vtab svg').length).toBe(3); expect($$('.su-verdict circle').map(c => c.getAttribute('fill'))).toEqual(['#1F9D6B', '#2F6FE4']); expect($$('.su-frame button').some(b => /^설치$/.test(b.textContent!))).toBe(false)
    press('끄기'); await wait(5); expect(w.setup.lombok).toHaveBeenLastCalledWith(false); expect(w.setup.backup).toHaveBeenCalledWith('tools', expect.stringContaining('lombok 끄기 전')); expect(w.need.javaRestart).toHaveBeenCalled()
    w.setup.backups.mockResolvedValue([{ path: 'x', time: 1, text: w.setup.backup.mock.calls[0]![1] }]); press('켜기'); await wait(5); press('끄기'); await wait(5); press('되돌리기'); expect($$('.su-item b').map(b => b.textContent)).toEqual(['lombok 끄기 전', '처음 설치 상태'])
    $('.su-item button').click(); await wait(5); expect(w.now().off).toEqual([]); press('Close')
  })
  it('solves two drivers for one database, also only for this run', async () => {
    const two = [tool('driver:c:\\a.jar', { name: 'a.jar', rivals: ['driver:c:\\b.jar'], checks: [check('clash')] }), tool('driver:c:\\b.jar', { name: 'b.jar', rivals: ['driver:c:\\a.jar'], checks: [check('clash')] })]
    for (const [way, kept, live] of [['swap', ['driver:c:\\b.jar'], ['C:\\a.jar']], ['try', [], ['C:\\a.jar']], ['leave', [], ['C:\\a.jar', 'C:\\b.jar']]] as const) {
      const w = world(); w.setup.tools.mockResolvedValue(two); w.host.db.drivers.mockResolvedValue(['C:\\a.jar', 'C:\\b.jar']); w.s.plugins(); await wait(5); press('해결 보기'); expect($('.su-table tr.differs circle').getAttribute('fill')).toBe('#D93B4A')
      const name = $$('.su-frame h2').at(-1)!.textContent; expect(name).toContain('b.jar'); press('Cancel', '.shade:last-child .su-frame'); await wait(5); $$('.su-item button')[0]!.click()
      expect((document.querySelector('input[type=radio]:checked') as HTMLInputElement).value).toBe('swap'); pick(way); press('계속'); await wait(5)
      expect(w.now().off).toEqual(kept); expect(await w.s.host(w.need.host).db.drivers('x', '')).toEqual(live); expect(w.setup.backup).toHaveBeenCalledTimes(way === 'leave' ? 0 : 1); press('Close')
    }
  })
  it('registers a file of a person', async () => {
    const w = world(); w.s.plugins(); await wait(5); press('도구 등록…'); await wait(); press('JDBC 드라이버 jar', '.dialog'); await wait(5); expect(w.now().added).toEqual([['driver:d:\\picked.jar', 'D:\\picked.jar']]); expect(await w.s.host(w.need.host).db.drivers('x', '')).toContain('D:\\picked.jar'); press('Close')
    w.projects.push('C:\\p'); w.s.register('maven', 'C:\\mvn.cmd'); expect(w.store.now.runs[key('C:\\p')]!.mvn).toBe('C:\\mvn.cmd')
  })
})

describe('welcome', () => {
  it('invents nothing', async () => {
    const w = world(), el = document.createElement('div'); await w.s.welcome(el)
    expect(el.querySelectorAll('.su-card')).toHaveLength(0); expect(el.textContent).not.toMatch(/board-web|BoardController|merge\.py/); expect([...el.querySelectorAll('section:nth-child(2) b')].map(b => b.textContent)).toEqual(['새 프로젝트', '폴더 열기', '형상관리에서 가져오기', '팀 설정 맞추기'])
  })
  it('shows the last four files that are still there, newest first', async () => {
    const w = world(), el = document.createElement('div'); for (const n of [1, 2, 3, 4, 5, 6]) w.store.addFile(`C:\\p\\f${n}.java`, 'C:\\p', true); w.store.addFile('C:\\p\\seen.java', 'C:\\p'); w.store.addFile('C:\\p\\f1.java', 'C:\\p'); w.store.addFolder('C:\\p'); w.setup.times.mockImplementation(async p => p.map(x => x.includes('f6') ? 0 : Date.now() - Number(/f(\d)/.exec(x)![1]) * 1000)); await w.s.welcome(el)
    expect([...el.querySelectorAll('.su-card b')].map(b => b.textContent)).toEqual(['f1.java', 'f2.java', 'f3.java', 'f4.java']); expect(el.querySelector('section .side')!.textContent).toBe('Java, Git'); (el.querySelector('.su-card') as HTMLElement).click(); expect(w.need.openFile).toHaveBeenCalledWith(expect.objectContaining({ path: 'C:\\p\\f1.java', root: 'C:\\p' }))
  })
  it('says when in words', () => { const n = new Date(2026, 0, 2, 0, 30).getTime(); expect([since(n - 60_000 * 20, n), since(n - 60_000 * 40, n), since(n - 86_400_000 * 3, n), since(n - 86_400_000 * 40, n)]).toEqual(['오늘 00:10', '어제', '3일 전', '2025-11-23']) })
})

describe('the editor for requests', () => {
  it('has one green triangle before the request of the cursor, which sends it', async () => {
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
    const { httpView } = await import('../src/httpview'), run = vi.fn(), v = httpView(document.body, 'GET http://a/\n\n### b\nPOST http://b/\n', run)
    // The first one is hidden: it only keeps the width.
    const lines = () => $$('.hruns .cm-gutterElement').slice(1).map(e => !!e.querySelector('.hrun'))
    expect(lines().filter(Boolean).length).toBe(1); v.dispatch({ selection: { anchor: v.state.doc.length } }); expect(lines().filter(Boolean).length).toBe(1)
    const hit = () => $('.hruns').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); hit(); expect(run).not.toHaveBeenCalled()
    v.dispatch({ selection: { anchor: 0 } }); hit(); expect(run).toHaveBeenCalledTimes(1); v.destroy()
  })
})
