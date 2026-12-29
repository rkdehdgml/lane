import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetText } from '../src/agents/accounts'
import { called, readRooms } from '../src/agents/chat'
import { newer } from '../src/agents/core'
import { readRuns, printed, testSums, testWhy } from '../src/agents/flows'
import { told } from '../src/agents/marks'
import { mark, marked, rebase } from '../src/agents/hunks'
import type { AgentEvent, AgentsHost, AgentsNeeds, BotAsk, BotNews, Here, Launch, OpenDoc, Problem, Terminalish } from '../src/agents/host'
import { Agents } from '../src/agents/index'
import { boxed, front, markdown } from '../src/agents/md'
import { merge, readPrefs, usualPrefs } from '../src/agents/prefs'
import { Session } from '../src/agents/session'
import { undo } from '@codemirror/commands'
import { makeState } from '../src/editor'
import type { TermHost } from '../src/types'
import { Disk, later, wait } from './help'

const ROOT = 'C:\\work\\shop'
type Fake = Terminalish & { typed: string[]; out(t: string): void; end(code: number): void; job: { command: string[]; env?: Record<string, string> } | null }
/** `box` is the folder on the disk; two worlds with the same one are two windows of Lane. */
function world(more: Partial<AgentsNeeds> = {}, box = new Map<string, string>()) {
  const seen = new Map<string, string>(), consoles: Fake[] = [], bots: { ask: BotAsk; hear(n: BotNews): void; answers: [string, boolean][]; stopped: boolean }[] = [], disk = new Disk()
  let ear: (e: AgentEvent) => void = () => undefined
  const host = {
    listen: vi.fn(async (h: typeof ear) => { ear = h }), prepare: vi.fn(async (a: Launch) => ({ command: ['x', a.agent], env: {}, end: '' })), forget: vi.fn(async () => undefined), changes: vi.fn<AgentsHost['changes']>(async () => null), settle: vi.fn(async () => undefined),
    tools: vi.fn(async () => ['claude', 'codex', 'git', 'svn', 'powershell', 'bash', 'cmd', 'wsl'].map(id => ({ id, name: id === 'powershell' ? 'PowerShell 7' : id === 'svn' ? 'SVN 명령줄 도구' : id, path: '', version: '1', problem: id === 'svn' ? '설치 필요' : '' }))),
    account: vi.fn<AgentsHost['account']>(async () => ({ loggedIn: true, plan: 'max', five: null, week: null, note: '아직 모릅니다' })), accountAdd: vi.fn(async () => 'a1'),
    bot: vi.fn(async (ask: BotAsk, hear: (n: BotNews) => void) => { const b = { ask, hear, answers: [] as [string, boolean][], stopped: false }; bots.push(b); return { answer: async (id: string, ok: boolean) => { b.answers.push([id, ok]) }, stop: async () => { b.stopped = true } } }),
    load: vi.fn(async (n: string) => { const t = box.get(n) ?? ''; seen.set(n, t); return t }),
    // As the program does it: never over a text this window has not seen.
    keep: vi.fn(async (n: string, t: string) => { if ((box.get(n) ?? '') !== (seen.get(n) ?? '')) throw '다른 Lane 창이 먼저 저장했습니다.'; box.set(n, t); seen.set(n, t) }),
  } satisfies AgentsHost
  const makeConsole = async (term: TermHost): Promise<Terminalish> => {
    const c = { el: document.createElement('div'), running: false, code: null, onend: null, typed: [] as string[], job: null, resize() {}, focus() {}, recolour() {}, dispose() {}, stop: async () => undefined, type(t: string) { void write(t) }, out() {}, end() {} } as unknown as Fake
    let write = async (_: string) => undefined as void
    const inner: TermHost = { ...term, start: term.start }
    c.run = async job => { c.job = job; const t = await inner.start(job.command, job.dir, job.env ?? {}, 80, 24, () => undefined, code => { c.onend?.(code) }); write = t.write }
    consoles.push(c)
    return c
  }
  const here: { now: Here | null } = { now: { path: `${ROOT}\\src\\BoardController.java`, line: 56, to: 56, text: '' } }, problems: Problem[] = [{ path: `${ROOT}\\src\\BoardController.java`, line: 3, text: 'x cannot be resolved', error: true }]
  const page = document.createElement('div'); document.body.append(page)
  let a!: Agents
  const need = {
    host, root: () => ROOT, projects: () => [ROOT], here: () => here.now, problems: () => problems, unsaved: vi.fn(() => [] as string[]), route: vi.fn(async () => [`${ROOT}\\src\\BoardMapper.xml`]), tables: vi.fn(async () => 'BOARD(ID)'), serverError: vi.fn(() => 'NPE'), links: vi.fn(async () => ({ title: 'BoardMapper', all: 7, bad: 0 })), tests: vi.fn(async () => ({ command: ['mvn.cmd', 'test'] })),
    doc: vi.fn<AgentsNeeds['doc']>(() => null), disk: vi.fn(async () => undefined), open: vi.fn(async () => undefined), openNamed: vi.fn(), showChanges: vi.fn(), showTests: vi.fn(), preferences: vi.fn(), tell: vi.fn(),
    show: vi.fn((s: string) => { if (s !== 'agentPrefs') page.replaceChildren(a.screens[s as 'agents']); a.shown(s as 'agents') }),
    files: { ...disk, read: disk.read, save: disk.save, list: vi.fn(async () => []), create: vi.fn(async (d: string, n: string, f: boolean, t: string) => { if (!f) disk.put(`${d}\\${n}`, t); return `${d}\\${n}` }), pickFolder: vi.fn(async () => ''), git: { status: vi.fn(async () => ({ top: ROOT, branch: 'm', busy: '', changes: [{ path: 'a', old: '', kind: 'M' }, { path: 'b', old: '', kind: 'M' }] })) },
      term: { shell: async () => ['x'], start: vi.fn(async (_c, _d, _e, _w, _h, hear, end) => { const c = consoles.at(-1)!; c.out = t => hear(new TextEncoder().encode(t)); c.end = end; return { id: 1, pid: 1, write: async (t: string) => { c.typed.push(t) }, drawn() {}, resize: async () => undefined, stop: async () => undefined } }) } },
    makeConsole, ...more,
  } as unknown as AgentsNeeds & { [K in 'show' | 'tell' | 'showChanges' | 'openNamed' | 'showTests' | 'preferences' | 'tables' | 'tests' | 'links']: ReturnType<typeof vi.fn> }
  a = new Agents(need)
  page.append(a.panel, a.button, a.usage)
  const event = (kind: AgentEvent['kind'], e: Partial<AgentEvent> = {}) => { ear({ session: host.prepare.mock.calls.at(-1)![0].session, kind, tool: '', text: '', files: [], five: null, week: null, ...e }) }
  return { a, need, host, box, consoles, bots, disk, page, here, problems, event }
}
const find = (t: string, css = 'button') => [...document.querySelectorAll<HTMLElement>(css)].filter(b => b.textContent?.trim().includes(t))
const press = async (t: string, css?: string) => { const b = find(t, css).at(-1); if (!b) throw Error(`no ${t}`); if ((b as HTMLButtonElement).disabled) throw Error(`${t} is off`); b.click(); await wait(5) }
const say = (css: string, t: string) => { const i = [...document.querySelectorAll<HTMLInputElement>(css)].at(-1)!; i.value = t; i.dispatchEvent(new Event('input', { bubbles: true })) }
/** Opens a session through the window a person uses. */
async function open(w: ReturnType<typeof world>, agent = 'claude') { w.a.commands.newSession(); await wait(5); if (agent !== 'claude') { document.querySelector<HTMLInputElement>(`input[value=${agent}]`)!.click(); await wait() } await press('세션 열기'); await wait(10); if (agent === 'claude') w.event('start'); await wait() }

// jsdom lays nothing out; CodeMirror only needs an answer.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList
Range.prototype.getBoundingClientRect = () => new DOMRect()
beforeEach(() => { document.body.replaceChildren(); const app = document.createElement('div'); app.id = 'app'; document.body.append(app) })
afterEach(() => { vi.useRealTimers() })

describe('sessions', () => {
  it('shows nothing that is not there', async () => {
    const w = world(); await w.a.load()
    for (const s of ['agents', 'side', 'workflow', 'flows', 'chat', 'notes'] as const) { w.need.show(s); await wait(2); expect(document.body.textContent).not.toMatch(/설계|구현 세션|교차 검토|기획이|검토관|42%|65%|예시|준비 중|페이지 이동/) }
    expect(w.a.panel.textContent).toContain('열린 세션이 없습니다')
    expect(w.a.usage.textContent).toBe('에이전트 사용량')
    expect(w.host.listen).not.toHaveBeenCalled(); expect(w.host.tools).not.toHaveBeenCalled(); expect(w.host.account).not.toHaveBeenCalled()
  })
  it('starts what was chosen, with what may be told', async () => {
    const w = world(); await w.a.load(); w.disk.put(`${ROOT}\\AGENTS.md`, 'rules here')
    w.a.commands.newSession(); await wait(5)
    const radio = [...document.querySelectorAll<HTMLInputElement>('.ag-choice input')]
    expect(radio.filter(r => r.checked).map(r => r.value)).toEqual(['claude', 'powershell'])
    expect([...document.querySelectorAll<HTMLInputElement>('.ag-form .ag-check input')].map(c => c.checked)).toEqual([true, true])
    expect(document.querySelector('.ag-dialog option')!.textContent).toBe(`shop, Git, ${ROOT}`)
    await press('세션 열기'); await wait(10)
    const l = w.host.prepare.mock.calls[0]![0]
    expect(l).toMatchObject({ agent: 'claude', shell: 'powershell', dir: ROOT, login: false })
    expect(l.context).toContain('src\\BoardController.java:56'); expect(l.context).toContain('cannot be resolved'); expect(l.context).toContain('rules here')
    expect(w.need.show).toHaveBeenLastCalledWith('agents'); expect(w.page.querySelector('.ag-cell')!.contains(w.consoles[0]!.el)).toBe(true)
  })
  it('keeps back what the settings hide, and cancel starts nothing', async () => {
    const w = world(); w.box.set('prefs', JSON.stringify({ sees: { file: false, problems: false } })); await w.a.load()
    await open(w); expect(w.host.prepare.mock.calls[0]![0].context).toBe('')
    w.a.commands.newSession(); await wait(5); await press('취소')
    expect(w.host.prepare).toHaveBeenCalledTimes(1); expect(w.need.show).toHaveBeenLastCalledWith('agents')
  })
  it('stays in the window and says why when a session cannot start', async () => {
    const w = world(); w.host.prepare.mockRejectedValueOnce('Git Bash를 찾지 못했습니다.')
    w.a.commands.newSession(); await wait(5); await press('세션 열기')
    expect(document.querySelector('.ag-dialog .wrong')!.textContent).toContain('Git Bash'); expect(find('세션 열기').length).toBe(1)
  })
  it('follows Claude and answers once, only beside the terminal', async () => {
    const w = world(); await open(w)
    w.event('prompt'); await wait(); expect(w.a.panel.textContent).toContain('작업 중')
    w.event('ask', { tool: 'Bash', text: 'mvn -q test' }); await wait()
    expect(w.a.panel.textContent).toContain('승인 대기'); expect(w.a.button.textContent).toContain('1')
    // Another tool that ends meanwhile does not take the question away.
    w.event('did', { tool: 'Read', text: 'Read' }); await wait(); expect(w.a.panel.textContent).toContain('승인 대기')
    w.a.button.click(); const list = document.querySelector('.ag-attention')!
    expect(list.textContent).toContain('Claude 1: 명령 실행 허용'); expect(list.textContent).toContain('mvn -q test'); expect([...list.querySelectorAll('button')].map(b => b.textContent)).toEqual(['닫기', '가서 보기'])
    expect(find('이번만 허용').length).toBe(0)
    await press('가서 보기'); expect(w.need.show).toHaveBeenLastCalledWith('side')
    expect(document.querySelector('.ag-ask')!.textContent).toContain('명령 실행을 허용할까요?mvn -q test')
    const yes = find('이번만 허용')[0]!; yes.click(); yes.click(); await wait()
    expect(w.consoles[0]!.typed).toEqual(['1']); expect(document.querySelector('.ag-ask')).toBeNull(); expect(w.a.button.querySelector('.ag-count')!.textContent).toBe('')
    w.event('ask', { tool: 'Bash', text: 'rm x' }); await wait(); await press('거절'); expect(w.consoles[0]!.typed).toEqual(['1', '\x1b'])
    w.event('ask', { tool: 'AskUserQuestion', text: 'q' }); await wait(); expect(find('이번만 허용').length).toBe(0); expect(find('터미널에서 답하기').length).toBe(1)
    w.event('stop'); await wait(); expect(w.a.panel.textContent).toContain('완료')
  })
  it('sends a text with the file and the problems, and never into a question', async () => {
    const w = world(); await open(w); w.need.show('side'); await wait()
    expect(document.querySelector('.ag-with')!.textContent).toMatch(/BoardController 56줄Problems 1개$/)
    const box = document.querySelector<HTMLTextAreaElement>('.ag-say textarea')!
    expect(box.placeholder).toBe('Claude 1 세션에 보낼 말')
    say('.ag-say textarea', 'fix it\x1b[31m'); await press('보내기'); await wait(170)
    const [paste, enter] = w.consoles[0]!.typed
    expect(paste!.startsWith('\x1b[200~fix it[31m\n\n[IDE에서 함께 보냄]\n열린 파일: src\\BoardController.java:56\nProblems 1개:')).toBe(true); expect(paste!.endsWith('\x1b[201~')).toBe(true); expect(enter).toBe('\r')
    expect(box.value).toBe('')
    say('.ag-say textarea', 'more'); w.event('ask', { tool: 'Bash', text: 'x' }); await wait()
    expect((find('보내기').at(-1) as HTMLButtonElement).disabled).toBe(true); expect(document.querySelector('.ag-say')!.textContent).toContain('먼저 그 물음에 답하세요')
  })
  it('holds Enter back when a question comes up while pasting', async () => {
    const w = world(); await open(w); w.need.show('side'); await wait(); say('.ag-say textarea', 'go'); await press('보내기')
    w.event('ask', { tool: 'Bash', text: 'x' }); await wait(170); expect(w.consoles[0]!.typed).not.toContain('\r')
  })
  it('reads Codex from its own notes', async () => {
    const w = world(); await open(w, 'codex'); const c = w.consoles[0]!, state = () => w.a.panel.textContent
    c.out('› Working(1s • esc to interrupt)'); await wait(); expect(state()).toContain('작업 중')
    c.out('\x1b]9;Approval requ'); c.out('ested: mvn test\x07'); await wait(); expect(state()).toContain('승인 대기')
    w.need.show('side'); await wait(); expect(find('이번만 허용').length).toBe(0); expect(find('터미널에서 답하기').length).toBe(1)
    c.type('y'); await wait(); expect(state()).toContain('작업 중')
    c.out('\x1b]9;Agent turn complete\x07'); await wait(); expect(state()).toContain('완료'); expect(w.host.account).toHaveBeenCalledWith('codex', '')
    c.out('\x1b]9;lane-agent-end\x07'); await wait(); say('.ag-say textarea', 'x'); expect(document.querySelector('.ag-say')!.textContent).toContain('셸만 남았습니다')
  })
  it('Codex that falls silent is no longer at work', () => {
    vi.useFakeTimers(); const s = new Session('s', 'x', 'codex', 'cmd', ROOT, '', () => undefined)
    s.shown('Working('); expect(s.state).toBe('working'); vi.advanceTimersByTime(7000); expect(s.state).toBe('done')
    s.typed('\r'); expect(s.state).toBe('working'); vi.advanceTimersByTime(7000); expect(s.state).toBe('done')
  })
  it('filters, lays out and leads on', async () => {
    const w = world(); await open(w); w.event('stop'); await open(w); w.event('ask', { tool: 'Bash', text: 'x' }); await open(w, 'shell'); await wait()
    const names = () => [...document.querySelectorAll('.ag-left .ag-row .name')].map(e => e.textContent), cells = () => [...document.querySelectorAll('.ag-cell b')].map(e => e.textContent)
    expect(names()).toEqual(['Claude 1', 'Claude 2', '셸 1']); expect(document.querySelector('.ag-project')!.textContent).toBe('shopGit'); expect(find('바뀐 파일 2개').length).toBe(1)
    await press('대기 1', '.ag-tab'); expect(names()).toEqual(['Claude 2']); await press('완료 1', '.ag-tab'); expect(names()).toEqual(['Claude 1']); await press('전체', '.ag-tab')
    expect(cells().length).toBe(3); await press('2칸'); expect(cells()).toEqual(['Claude 2', '셸 1']); await press('1칸'); expect(cells()).toEqual(['셸 1'])
    await press('Claude 1', '.ag-left .ag-row'); expect(cells()).toEqual(['Claude 1'])
    await press('바뀐 파일'); expect(w.need.showChanges).toHaveBeenLastCalledWith(undefined, ROOT)
    await press('Claude 2', '.ag-left .ag-row'); expect(w.need.show).toHaveBeenLastCalledWith('side')
    w.need.show('agents'); await press('진행 중인 흐름 보기'); expect(w.need.show).toHaveBeenLastCalledWith('flows')
  })
  it('does not take a terminal apart when only a state changes', async () => {
    const w = world(); await open(w); const cell = document.querySelector('.ag-cell')!, seen = vi.fn(); const o = new MutationObserver(seen); o.observe(cell.querySelector('.ag-term')!, { childList: true }); o.observe(document.querySelector('.ag-cells')!, { childList: true })
    w.event('prompt'); await wait(); w.event('stop'); await wait(5); expect(seen).not.toHaveBeenCalled()
  })
  it('tells when the same file is changed by both, and of failed tests', async () => {
    const w = world(); await open(w); vi.mocked(w.need.unsaved).mockReturnValue([`${ROOT}\\A.java`])
    w.event('did', { tool: 'Edit', files: ['c:\\work\\shop\\a.java'] }); w.a.testsFailed('테스트 1개 실패', 'BoardServiceTest'); await wait(); w.a.button.click()
    const list = document.querySelector('.ag-attention')!; expect(list.textContent).toContain('IDE 알림'); expect(list.textContent).toContain('확인 필요 2')
    await press('비교'); expect(w.need.showChanges).toHaveBeenCalledWith('c:\\work\\shop\\a.java'); w.a.button.click(); await press('결과 보기'); expect(w.need.showTests).toHaveBeenCalled()
    w.a.testsPassed(); await wait(); expect(w.a.button.querySelector('.ag-count')!.textContent).toBe('')
    w.a.button.click(); expect(list.textContent).toContain('지금 확인할 것이 없습니다')
  })
  it('pins the present file for the session', async () => {
    const w = world(); w.a.commands.sendFile(); await wait(5); expect(w.need.tell).toHaveBeenCalledWith(expect.stringContaining('보낼 세션이 없습니다')); await press('취소')
    await open(w); w.a.commands.sendFile(); w.here.now = null; w.a.look(); await wait(300)
    expect(w.need.show).toHaveBeenLastCalledWith('side'); expect(document.querySelector('.ag-with')!.textContent).toContain('BoardController 56줄')
  })
  it('asks before it ends an agent and before the window closes', async () => {
    const w = world(); await open(w); w.event('prompt'); await wait(); const p = w.a.mayClose(); await wait(5); expect(document.querySelector('.dialog')!.textContent).toContain('1개가 아직 일하고'); await press('취소'); expect(await p).toBe(false)
    document.querySelector<HTMLButtonElement>('.ag-cell [aria-label$=끝내기]')!.click(); await wait(5); await press('끝내기', '.dialog button'); expect(w.host.forget).toHaveBeenCalled(); expect(w.a.panel.textContent).toContain('열린 세션이 없습니다')
  })
})

describe('changes in the editor', () => {
  const view = (text: string, base: string) => { const run = { keep: vi.fn(), clean: () => true, undone: vi.fn() }, v = new EditorView({ state: makeState({ path: 'a', text, encoding: '', bom: false, eol: '\n', stamp: '', readOnly: '' }), parent: document.body }); v.dispatch(mark(v.state, { name: '일', base, run })!); return { v, run } }
  it('keeps one part and takes another back', async () => {
    const { v, run } = view('1\nzwei\n3\n4\n5\nsechs\n', '1\n2\n3\n4\n5\n6\n')
    expect(marked(v.state)).toBe(2); expect(v.dom.textContent).toContain('일 세션이 바꾼 부분 1 / 2'); expect(v.dom.querySelectorAll('.ag-added').length).toBe(2)
    find('되돌리기')[0]!.click(); expect(v.state.doc.toString()).toBe('1\n2\n3\n4\n5\nsechs\n'); expect(run.undone).toHaveBeenCalledWith(true); expect(marked(v.state)).toBe(1)
    find('유지')[0]!.click(); expect(run.keep).toHaveBeenCalledWith('1\n2\n3\n4\n5\nsechs\n'); expect(marked(v.state)).toBe(0); expect(v.dom.querySelector('.ag-hunk')).toBeNull()
  })
  it.each([['a\nb', 'a'], ['a', 'a\nb'], ['', 'a\nb\n'], ['a\nb\n', ''], ['x\na\n', 'a\n'], ['a\n', 'a\nb\nc\n'], ['a', 'a\n']])('undoing all of %j gives %j again', (now, base) => {
    const { v } = view(now, base); for (let i = 0; i < 5 && marked(v.state); i++) find('되돌리기')[0]!.click(); expect(v.state.doc.toString()).toBe(base)
    const o = view(now, base); for (let i = 0; i < 5 && marked(o.v.state); i++) o.v.dom.querySelector<HTMLElement>('.ag-hbar .main')!.click(); expect(o.v.state.doc.toString()).toBe(now); expect(marked(o.v.state)).toBe(0); v.destroy(); o.v.destroy()
  })
  it('marks the open file after the session wrote it', async () => {
    const w = world(); await open(w); let state: EditorState = makeState({ path: 'a', text: 'new\n', encoding: '', bom: false, eol: '\n', stamp: '', readOnly: '' })
    const doc: OpenDoc = { get state() { return state }, dirty: false, apply: s => { state = state.update(s).state }, save: vi.fn(async () => undefined) }; vi.mocked(w.need.doc).mockReturnValue(doc); w.host.changes.mockResolvedValue({ old: 'old\n', new: 'new\n', note: '' })
    w.event('did', { tool: 'Edit', files: [w.here.now!.path.toUpperCase()] }); await wait(400); expect(w.need.disk).toHaveBeenCalled(); expect(marked(state)).toBe(1)
    w.host.changes.mockResolvedValue(null); w.a.shown('side'); await wait(300); expect(marked(state)).toBe(0)
  })
})

describe('accounts and settings', () => {
  it('shows real numbers only, amber above 60, and warns above 80 once', async () => {
    const w = world(); await open(w); const soon = Math.round(Date.now() / 1000) + 3600
    w.event('limits', { five: { used: 61, resets: soon }, week: { used: 18, resets: soon } }); await wait()
    expect(w.a.usage.textContent).toBe('Claude 5시간61%'); expect(w.a.usage.querySelector('.much')).not.toBeNull()
    w.event('limits', { five: { used: 40, resets: soon } }); await wait(); expect(w.a.usage.textContent).toBe('Claude 5시간61%')
    w.event('limits', { five: { used: 81, resets: soon } }); w.event('limits', { five: { used: 85, resets: soon } }); expect(w.need.tell.mock.calls.filter(c => String(c[0]).includes('사용량이')).length).toBe(1)
    w.host.account.mockImplementation(async t => t === 'codex' ? { loggedIn: true, plan: '', five: null, week: { used: 65, resets: soon }, note: '' } : { loggedIn: false, plan: '', five: null, week: null, note: '' })
    w.a.usage.click(); await wait(10); const d = document.querySelector('.ag-dialog')!
    expect(d.textContent).toContain('85%'); expect(d.textContent).toContain('65%'); expect(d.textContent).toContain('로그인하지 않음'); expect(d.textContent).not.toContain('예시'); expect(d.querySelectorAll('.ag-used').length).toBe(2)
  })
  it('adds an account by the login of the tool, then switches', async () => {
    const w = world(); w.a.commands.accounts(); await wait(5); await press('계정 추가'); await press('Codex', '.pitem'); say('.dialog input[type=text]', '회사'); await press('로그인하기'); await wait(20)
    expect(w.host.prepare.mock.calls[0]![0]).toMatchObject({ agent: 'codex', account: 'a1', login: true, prompt: '', context: '' })
    w.a.commands.accounts(); await wait(5); await press('이 계정으로 전환'); await press('닫기', '.ag-dialog button'); await wait()
    await open(w, 'codex'); expect(w.host.prepare.mock.calls.at(-1)![0].account).toBe('a1'); expect(JSON.parse(w.box.get('prefs')!).used).toEqual({ claude: '', codex: 'a1' })
  })
  it('saves on Apply and forgets on Cancel', async () => {
    const w = world(); w.a.commands.agentPrefs(); await wait(5); const d = document.querySelector('.ag-dialog')!
    expect([...d.querySelectorAll('tbody tr')].map(r => r.textContent)).toEqual([expect.stringContaining('연결됨'), expect.stringContaining('연결됨'), expect.stringContaining('연결됨'), expect.stringContaining('설치 필요')])
    expect([...d.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].map(c => c.checked)).toEqual([true, true, true, false, true, true, true])
    d.querySelector<HTMLInputElement>('input[type=checkbox]')!.click(); await press('Cancel'); expect(w.box.has('prefs')).toBe(false)
    w.a.commands.agentPrefs(); await wait(5); const s = document.querySelector<HTMLSelectElement>('.ag-dialog select')!; s.value = 'bash'; s.dispatchEvent(new Event('change')); await press('Apply and Close'); expect(JSON.parse(w.box.get('prefs')!).shell).toBe('bash')
    w.a.commands.newSession(); await wait(5); expect(document.querySelector<HTMLInputElement>('input[value=bash]')!.checked).toBe(true); await press('취소')
    w.a.commands.agentPrefs(); await wait(5); await press('Keys'); expect(w.need.preferences).toHaveBeenCalledWith('Keys'); expect(document.querySelector('.ag-dialog')).toBeNull()
  })
  it('takes broken settings as none, and compares limits by their window', () => {
    expect(readPrefs('{')).toEqual(usualPrefs()); expect(readPrefs('{"shell":"fish","used":{"claude":"a9"},"sees":{"file":1}}')).toEqual(usualPrefs())
    const l = (used: number, resets: number) => ({ used, resets }); expect(newer(l(50, 1000), l(40, 1010))).toEqual(l(50, 1000)); expect(newer(l(50, 1000), l(2, 9000))).toEqual(l(2, 9000)); expect(newer(l(5, 9000), l(90, 1000))).toEqual(l(5, 9000))
    const noon = new Date(2026, 5, 1, 12).getTime(); expect(resetText(l(1, noon / 1000 + 3600), noon)).toBe('오후 1:00에 초기화')
  })
})

describe('flows', () => {
  const step = async (n: string) => press(n, '.ag-pad .button')
  it('goes on only when a person says so, and back three times at most', async () => {
    const w = world(); await w.a.load(); w.a.commands.workflow(); await wait(); await press('새 흐름', '.ag-foot button')
    for (const s of ['Claude', '테스트', '내 확인']) await step(s)
    expect([...document.querySelectorAll('.ag-node b')].map(e => e.textContent)).toEqual(['구현', '테스트', '내가 확인']); expect(document.querySelectorAll('.ag-board .back:not(.tip)').length).toBe(1)
    await press('구현', '.ag-node'); say('.ag-prompt', '계획대로'); expect([...document.querySelectorAll<HTMLInputElement>('.ag-form .ag-check input')].map(c => c.checked)).toEqual([true, true, true, false])
    document.querySelectorAll<HTMLInputElement>('.ag-form .ag-check input')[2]!.click(); await wait(5); expect(JSON.parse(w.box.get('flows')!)[0].steps[0]).toMatchObject({ prompt: '계획대로', give: { tables: false, route: true } })
    await press('이 흐름 시작'); say('.dialog input', '검색 고치기'); await press('시작', '.dialog button'); await wait(20)
    const l = w.host.prepare.mock.calls[0]![0]; expect(l.prompt).toBe('일: 검색 고치기\n\n계획대로'); expect(l.context).toContain('BoardMapper.xml'); expect(l.context).not.toContain('BOARD(ID)')
    const bars = () => [...document.querySelectorAll('.ag-run li')].map(e => e.className)
    w.event('start'); w.event('prompt'); await wait(); expect(bars()).toEqual(['working', 'todo', 'todo'])
    w.event('did', { tool: 'Edit', files: ['c:\\a'] }); w.event('ask', { tool: 'Bash', text: 'x' }); await wait(); expect(bars()[0]).toBe('waiting')
    w.event('stop'); await wait(20); expect(bars()).toEqual(['done', 'todo', 'todo']); expect(document.querySelector('.ag-run li')!.textContent).toContain('파일 1개'); expect(w.need.tests).not.toHaveBeenCalled()
    for (let n = 1; n <= 3; n++) {
      w.need.show('flows'); await press('테스트 시작'); await wait(10); expect(w.consoles.at(-1)!.job!.command).toEqual(['mvn.cmd', 'test'])
      w.consoles.at(-1)!.out('Tests run: 5, Failures: 1, Errors: 0, Skipped: 0\r\n'); w.consoles.at(-1)!.end(1); await wait(); expect(bars()).toEqual(['done', 'problem', 'todo']); expect(document.querySelector('.ag-run')!.textContent).toContain('5개 중 1개 실패')
      await press(`되돌아가기 (${n - 1}/3)`); await wait(200); expect(w.host.prepare).toHaveBeenCalledTimes(1); expect(w.consoles[0]!.typed.join('')).toContain('Tests run: 5, Failures: 1'); w.event('prompt'); w.event('stop'); await wait()
    }
    await press('테스트 시작'); await wait(10); w.consoles.at(-1)!.end(1); await wait(); expect((find('되돌아가기 (3/3)')[0] as HTMLButtonElement).disabled).toBe(true)
    await press('다시 하기'); await wait(10); w.consoles.at(-1)!.out('Tests run: 5, Failures: 0, Errors: 0\r\n'); w.consoles.at(-1)!.end(0); await wait(); expect(document.querySelector('.ag-run')!.textContent).toContain('5개 통과')
    await press('내가 확인 시작'); await wait(); expect(w.a.waiting().map(i => i.title)).toEqual(['검색 고치기: 내가 확인']); await press('확인 완료'); expect(document.querySelector('.ag-run')!.textContent).toContain('모든 단계를 마쳤습니다')
  })
  it('knows what was going on is over after a new start', () => {
    const steps = [{ id: 'a', kind: 'claude', name: 'x' }, { id: 'b', kind: 'check', name: 'y' }], run = (at: number, s: string[]) => readRuns(JSON.stringify([{ id: '1', title: 't', root: 'r', at, backs: 0, flow: { id: 'f', name: 'n', steps }, steps: s.map(state => ({ state, text: '' })) }]))[0]!
    expect(run(0, ['working', 'todo']).steps[0]).toMatchObject({ state: 'problem', text: 'Lane이 닫혀 멈춤' }); expect(run(1, ['done', 'waiting']).steps[1]!.state).toBe('waiting'); expect(readRuns('[{"id":"1"}]')).toEqual([])
  })
  it('reads the sums of tests', () => { expect(testSums('Tests run: 2, Failures: 0, Errors: 0\nTests run: 9, Failures: 1, Errors: 1')).toBe('9개 중 2개 실패'); expect(testSums('8 tests completed, 1 failed')).toBe('8개 중 1개 실패'); expect(testSums('      Tests  53 passed (53)')).toBe('53개 통과'); expect(testSums('BUILD')).toBe('') })
})

describe('chat', () => {
  async function room(w: ReturnType<typeof world>, mode?: string) {
    await w.a.load(); w.a.commands.chat(); await wait()
    for (const [n, edit] of [['가온', false], ['나래', true]] as const) { await press('새 봇'); await wait(5); say('.ag-dialog input[type=text]', n); if (edit) document.querySelector<HTMLInputElement>('input[value=edit]')!.click(); await press('만들기') }
    await press('새 대화방'); await press('다음'); say('.dialog input', '팀'); await press('만들기', '.dialog button'); await wait()
    if (mode) { const s = document.querySelector<HTMLSelectElement>('select[aria-label="대화 방식"]')!; s.value = mode; s.dispatchEvent(new Event('change')); await wait() }
  }
  const talk = async (t: string) => { say('.ag-page > .ag-grow textarea', t); await press('보내기', '.ag-pad .button.main'); await wait(10) }
  it('lets the bot that is called answer, and asks before it changes anything', async () => {
    const w = world(); await room(w); expect(document.querySelector('.ag-w280')!.textContent).toContain('봇 2')
    await talk('@나래 고쳐 줘'); expect(w.bots.length).toBe(1); const b = w.bots[0]!
    expect(b.ask).toMatchObject({ agent: 'claude', dir: ROOT, edit: true, resume: '' }); expect(b.ask.prompt).toContain('사용자: @나래 고쳐 줘'); expect(b.ask.prompt).toContain('이름 7개 중 0개'); expect(b.ask.prompt).not.toContain('BOARD(ID)')
    b.hear({ kind: 'session', id: 'r1' }); b.hear({ kind: 'ask', id: 'q', tool: 'Edit', text: 'boardList.jsp\n- a\n+ b', files: [`${ROOT}\\boardList.jsp`] }); await wait()
    expect(document.querySelector('.ag-two')!.textContent).toContain('허용을 기다리는 봇 1'); expect(w.a.waiting()[0]!.title).toBe('나래: 파일 수정 허용')
    const yes = find('이번만 허용')[0]!; yes.click(); yes.click(); await wait(); expect(b.answers).toEqual([['q', true]])
    b.hear({ kind: 'text', text: 'boardList.jsp 12줄을 고쳤습니다. @가온 봐 줘' }); b.hear({ kind: 'end', error: '' }); await wait(10)
    expect(w.bots.length).toBe(1); expect(find('변경 1개 보기').length).toBe(1); await press('boardList.jsp', '.ag-file'); expect(w.need.openNamed).toHaveBeenCalledWith('boardList.jsp', 12); expect(document.querySelector('.ag-text .ag-at')!.textContent).toBe('@가온')
    await talk('@나래 하나 더'); expect(w.bots[1]!.ask.resume).toBe('r1'); expect(w.bots[1]!.ask.prompt).not.toContain('고쳐 줘')
    w.bots[1]!.hear({ kind: 'ask', id: 'z', tool: 'Bash', text: 'rm', files: [] }); await wait(); await press('거절'); expect(w.bots[1]!.answers).toEqual([['z', false]]); await press('멈추기'); await wait(5); expect(w.bots[1]!.stopped).toBe(true); expect(document.querySelector('.ag-talk')!.textContent).toContain('답을 멈췄습니다')
  })
  it('lets bots call each other only when it is free, and not without end', async () => {
    const w = world(); await room(w, 'free'); await talk('@가온 시작')
    for (let i = 0; i < 9 && w.bots.length > i; i++) { const o = i % 2 ? '가온' : '나래'; w.bots[i]!.hear({ kind: 'text', text: `@${o} 네 차례` }); w.bots[i]!.hear({ kind: 'end', error: '' }); await wait(10) }
    expect(w.bots.length).toBe(6); expect(document.querySelector('.ag-talk')!.textContent).toContain('답이 6개가 되어')
  })
  it('shows a hidden folder to nobody and says what went wrong', async () => {
    const w = world(); await room(w); document.querySelector<HTMLInputElement>('.ag-w280 .ag-check input')!.click(); await wait(); await talk('안녕')
    expect(w.bots[0]!.ask).toMatchObject({ dir: '', edit: false }); w.bots[0]!.hear({ kind: 'end', error: 'Claude Code 로그인이 필요합니다.' }); await wait(5); expect(document.querySelector('.ag-talk')!.textContent).toContain('가온: Claude Code 로그인이 필요합니다.')
    const past = readRooms(w.box.get('rooms')!); expect(past[0]!.said.length).toBe(2)
    await press('워크플로로 보내기'); expect(w.need.show).toHaveBeenLastCalledWith('workflow')
  })
  it('knows names inside names', () => { const b = (name: string) => ({ id: name, name, agent: 'claude' as const, edit: false, rules: '' }); expect(called('@구현이 그리고 @구현', [b('구현'), b('구현이')]).map(x => x.name)).toEqual(['구현이']); expect(called('@b @a', [b('a'), b('b')]).map(x => x.name)).toEqual(['b', 'a']) })
})

describe('why a test run failed', () => {
  it('names the line that tells it', () => {
    expect(testWhy("\x1b[2J\x1b[H'mvn'은(는) 내부 또는 외부 명령, 실행할 수 있는 프로그램, 또는\r\n배치 파일이 아닙니다.\r\n")).toBe("'mvn'은(는) 내부 또는 외부 명령, 실행할 수 있는 프로그램, 또는 배치 파일이 아닙니다.")
    expect(testWhy('[INFO] Scanning\n[ERROR] \n[ERROR] Failed to execute goal compile: cannot find symbol\n')).toBe('Failed to execute goal compile: cannot find symbol')
    expect(testWhy('* What went wrong:\nTask test not found\n')).toBe('Task test not found')
    expect(testWhy('> start\n> node t.js\n')).toBe(''); expect(testWhy('error ' + 'x'.repeat(200)).length).toBe(160)
    expect(testWhy('[INFO] ---\n[ERROR] COMPILATION ERROR : \n[INFO] ---\n[ERROR] /C:/a/ItemController.java:[11,16] cannot find symbol\n')).toBe('/C:/a/ItemController.java:[11,16] cannot find symbol')
  })
  it('keeps the lines and drops what only turned', () => expect(printed('\\\x1b[1G|\x1b[1G\x1b[0K\n\n> node t.js\x1b[5;1HTests: 2 failed, 3 passed\r\n/\n')).toEqual(['> node t.js', 'Tests: 2 failed, 3 passed']))
  it('shows it at the step', async () => {
    const w = world(); await w.a.load(); w.need.tests.mockResolvedValue('mvn test'); w.a.commands.workflow(); await wait(5)
    await press('새 흐름'); await press('테스트', '.ag-pad .button'); await press('이 흐름 시작'); say('.dialog input', '일'); await press('시작', '.dialog button'); await wait(20)
    const s = (w.a as unknown as { core: { sessions: { shown(t: string): void; ended(n: number): void }[] } }).core.sessions.at(-1)!
    s.shown("'mvn'은(는) 내부 또는 외부 명령이 아닙니다.\r\n"); s.ended(1); await wait(10)
    expect(document.querySelector('.ag-run li')!.textContent).toContain("실패 (코드 1): 'mvn'은(는) 내부 또는 외부 명령")
  })
})
describe('files a bot names', () => {
  it('come below, each once, with the line', () => {
    const { say, files } = told('BoardMapper.xml 6줄과 boardList.jsp, 다시 BoardMapper.xml. @가온 봐', ['가온'])
    expect(files).toEqual([{ name: 'BoardMapper.xml', line: 6 }, { name: 'boardList.jsp', line: 0 }])
    expect(say.map(x => typeof x === 'string' ? x : x.textContent).join('')).toBe('BoardMapper.xml 6줄과 boardList.jsp, 다시 BoardMapper.xml. @가온 봐')
  })
})
describe('a press and a redraw', () => {
  const mouse = (e: Element, t: string) => e.dispatchEvent(new MouseEvent(t, { bubbles: true }))
  it('leaves a button alone between press and release, and draws afterwards', async () => {
    const w = world(); await w.a.load(); w.a.commands.workflow(); await wait(5); await press('새 흐름'); await press('Claude', '.ag-pad .button')
    const b = find('Codex')[0]!, core = (w.a as unknown as { core: { changed(): void } }).core
    mouse(b, 'mousedown'); core.changed(); await wait(5)
    expect(b.isConnected).toBe(true)
    mouse(b, 'mouseup'); b.click(); await wait(20)
    expect(document.querySelector('.ag-two')?.textContent).toContain('2단계')
    expect(b.isConnected).toBe(false)
  })
  it('does not wait for ever when the release is never heard', async () => {
    const w = world(); await w.a.load(); w.a.commands.workflow(); await wait(5); await press('새 흐름')
    const b = find('Codex')[0]!, core = (w.a as unknown as { core: { changed(): void } }).core
    mouse(b, 'mousedown'); core.changed(); await wait(1600)
    expect(b.isConnected).toBe(false)
  })
})

describe('notes', () => {
  const NOTE = '---\nauthor: 설계\n---\n# 계획\n## 바꿀 파일\n1. BoardController: 값\n2. boardList.jsp 추가\n\n- [ ] 첫째\n- [x] **둘째**\n\n```\n- [ ] 코드\n```\n<img src=x onerror=alert(1)>\n'
  it('draws a note, opens what it names and saves a box', async () => {
    const w = world(), path = 'C:\\vault\\shop\\계획.md'; w.disk.put(path, NOTE); w.box.set('prefs', JSON.stringify({ vault: 'C:\\vault' })); await w.a.load()
    vi.mocked(w.need.files.list).mockImplementation(async d => d === 'C:\\vault' ? [{ name: 'shop', path: 'C:\\vault\\shop', dir: true }, { name: '.obsidian', path: 'C:\\vault\\.obsidian', dir: true }] : d === 'C:\\vault\\shop' ? [{ name: '계획.md', path, dir: false }] : [])
    w.a.commands.notes(); await wait(10); expect(w.need.files.list).not.toHaveBeenCalledWith('C:\\vault\\.obsidian', true)
    await press('shop', '.ag-row'); expect(find('계획', '.ag-row').length).toBe(0); await press('shop', '.ag-row'); await press('계획', '.ag-row')
    const a = document.querySelector('.ag-article')!; expect(a.querySelector('h1')!.textContent).toBe('계획'); expect(a.querySelector('.ag-by')!.textContent).toBe('설계 작성'); expect(a.querySelector('img')).toBeNull(); expect(a.querySelectorAll('input').length).toBe(2)
    await press('BoardController', '.ag-file'); expect(w.need.openNamed).toHaveBeenLastCalledWith('BoardController.java', 0); await press('boardList.jsp', '.ag-file'); expect(w.need.openNamed).toHaveBeenLastCalledWith('boardList.jsp', 0)
    a.querySelector<HTMLInputElement>('input')!.click(); await wait(10); expect(w.disk.files.get(path)!.text).toContain('- [x] 첫째'); expect(w.disk.files.get(path)!.text).toContain('author: 설계\nedited: 나\n---\n# 계획'); expect(document.querySelector('.ag-by')!.textContent).toBe('설계 작성, 나 고침')
    await press('고치기'); say('.ag-edit', '# 새 글\n'); await press('저장', '.phead button'); expect(w.disk.files.get(path)!.text).toBe('# 새 글\n')
    await press('이 노트로 세션 시작'); await wait(5); await press('세션 열기'); await wait(10); expect(w.host.prepare.mock.calls[0]![0].context).toContain('노트: 계획'); w.a.commands.notes(); await wait(5); expect(document.querySelector('.ag-w270')!.textContent).toContain('Claude 1')
    say('.ag-find input', '없는'); expect(document.querySelector('.ag-w280')!.textContent).toContain('이름이 맞는 노트가 없습니다')
  })
  it('does not switch a box that has moved', async () => {
    expect(boxed('a\n- [ ] b', 1, true)).toBe('a\n- [x] b'); expect(boxed('- [ ] b\na', 1, true)).toBeNull(); expect(front('no').body).toBe(0)
    const lines: number[] = []; document.body.append(...markdown(NOTE, () => undefined, l => lines.push(l))); for (const i of document.querySelectorAll<HTMLInputElement>('input')) i.click(); expect(lines.map(l => NOTE.split('\n')[l])).toEqual(['- [ ] 첫째', '- [x] **둘째**'])
  })
  it('asks for a folder first', async () => { const w = world(); await w.a.load(); w.a.commands.notes(); await wait(5); expect(document.body.textContent).toContain('노트를 둘 폴더를 고르세요'); expect(w.need.files.list).not.toHaveBeenCalled(); await press('프로젝트의 notes 폴더 쓰기'); expect(w.need.files.create).toHaveBeenCalledWith(ROOT, 'notes', true, '') })
})

/** What a real double click does: the second press lands on whatever stands there by then. */
const twice = async (t: string, then: () => string) => { await wait(450); find(t).at(-1)!.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true })); await wait(5); find(then()).at(-1)?.dispatchEvent(new MouseEvent('click', { detail: 2, bubbles: true })); await wait(5) }
const enter = (el: Element) => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

describe('what is kept', () => {
  const bot = (id: string, name = id) => ({ id, name, agent: 'claude', edit: false, rules: '' }), room = (id: string, said: unknown[] = [], more = {}) => ({ id, name: `방 ${id}`, bots: ['b1'], lead: 'b1', mode: 'call', root: ROOT, sees: { folder: true, links: true, tables: false }, said, going: {}, ...more })
  const flow = (id: string, prompt = '') => ({ id, name: `흐름 ${id}`, steps: [{ id: 's' + id, kind: 'claude', name: '구현', prompt, give: { route: true, problems: true, tables: true, server: false }, back: '' }] })
  const said = (text: string, at: number, who = '') => ({ who, name: '', agent: '', at, text, files: [] })
  const full = () => new Map(Object.entries({ bots: [bot('b1', '고치미')], rooms: [room('r1', [said('안녕', 1), said('답', 2, 'b1')])], flows: [flow('f1', '오래 다듬은 지시문')], runs: [], prefs: { ...usualPrefs(), vault: 'C:\\vault', accounts: [{ id: 'a1', tool: 'claude', name: '회사' }] } }).map(([k, v]) => [k, JSON.stringify(v)]))
  const ids = (box: Map<string, string>, n: string) => (JSON.parse(box.get(n)!) as { id: string }[]).map(x => x.id)
  const newBot = async (n: string) => { await press('새 봇'); await wait(5); say('.ag-dialog input[type=text]', n); await press('만들기') }

  it('comes back by itself in a new window, and something new does not wipe it', async () => {
    const box = full(), w = world({}, box); await wait(5)
    w.a.commands.chat(); await wait(5); expect(document.querySelector('.ag-page')!.textContent).toContain('방 r1')
    await newBot('새봇'); expect(ids(box, 'bots')).toContain('b1'); expect(ids(box, 'bots').length).toBe(2)
    w.a.commands.workflow(); await wait(5); expect(document.querySelector('.ag-page')!.textContent).toContain('흐름 f1'); await press('새 흐름', '.ag-foot button'); expect(ids(box, 'flows').length).toBe(2); expect(box.get('flows')).toContain('오래 다듬은 지시문')
    w.a.commands.accounts(); await wait(5); expect(document.querySelector('.ag-dialog')!.textContent).toContain('회사')
  })
  it('writes nothing before it has read, and then both', async () => {
    const box = full(), slow = later<void>(), w = world({}, box); await wait(5)
    // A window in which reading takes long.
    const load = w.host.load.getMockImplementation()!
    const late = world({ host: { ...w.host, load: async (n: string) => { await slow.promise; return load(n) } } }, box); late.need.show('chat')
    await newBot('빠름'); await wait(10); expect(w.host.keep).not.toHaveBeenCalled(); expect(ids(box, 'bots')).toEqual(['b1'])
    slow.done(); await wait(20); expect(ids(box, 'bots').length).toBe(2); expect(ids(box, 'bots')).toContain('b1')
  })
  it('never writes over what cannot be read', async () => {
    const box = full(), w = world({}, new Map()), bad = vi.fn(async () => { throw '저장한 내용을 읽지 못했습니다.' }), v = world({ host: { ...w.host, load: bad } }, box); w.page.remove(); await wait(5); expect(v.need.tell).toHaveBeenCalledWith(expect.stringContaining('읽지 못했습니다'))
    v.need.show('chat'); await newBot('새봇'); await wait(10); expect(w.host.keep).not.toHaveBeenCalled()
    // Closing says so instead of losing it.
    const p = v.a.mayClose(); await wait(20); expect(document.querySelector('.dialog')!.textContent).toContain('저장하지 못한 내용'); await press('취소', '.dialog button'); expect(await p).toBe(false)
  })
  it.each(['[{"id":"b1","na', '{"a":1}', 'null', '\u0000\u0000'])('puts a broken text aside: %j', async text => {
    const box = full(); box.set('bots', text); const w = world({}, box); await wait(10)
    const copy = [...box.keys()].find(k => k.startsWith('bots-broken-'))!; expect(copy).toMatch(/^[a-z0-9-]{1,60}$/); expect(box.get(copy)).toBe(text); expect(w.need.tell).toHaveBeenCalledWith(expect.stringContaining(copy))
    w.need.show('chat'); await newBot('새봇'); expect(ids(box, 'bots').length).toBe(1); expect(ids(box, 'rooms')).toEqual(['r1'])
    // Only once: the next window finds a good file.
    world({}, box); await wait(10); expect([...box.keys()].filter(k => k.includes('broken')).length).toBe(1)
  })
  it('gives back entries it does not understand', async () => {
    const box = full(); box.set('bots', JSON.stringify([bot('b1'), { id: 'x', name: '미래', agent: 'gemini' }])); const w = world({}, box); await wait(5); w.need.show('chat'); await newBot('새봇'); expect(ids(box, 'bots')).toContain('x')
  })
  it('two windows add to each other', async () => {
    const box = full(), one = world({}, box); await wait(5); const two = world({}, box); await wait(5)
    two.page.remove(); one.need.show('chat'); await wait(5); await newBot('하나'); one.page.remove(); document.body.append(two.page); two.need.show('workflow'); await press('새 흐름', '.ag-foot button'); two.need.show('chat'); await newBot('둘'); expect(ids(box, 'bots').length).toBe(3)
    // Without looking again in between: the first one still knows the old text.
    two.page.remove(); document.body.append(one.page); await newBot('셋'); expect(ids(box, 'bots').length).toBe(4)
    const names = (JSON.parse(box.get('bots')!) as { name: string }[]).map(b => b.name); expect(names).toEqual(expect.arrayContaining(['고치미', '하나', '둘', '셋']))
  })
  it('puts two versions together', () => {
    const base = [flow('1', 'a'), flow('2', 'b'), flow('3', 'c')], copy = () => structuredClone(base)
    const mine = copy(), theirs = copy(); mine[0]!.steps[0]!.prompt = 'mine'; mine.splice(2, 1); theirs[1]!.steps[0]!.prompt = 'theirs'; theirs.push(flow('4')); theirs.unshift(flow('0'))
    const first = mine[0], out = merge(base, mine, theirs) as typeof base; expect(out.map(f => f.id)).toEqual(['0', '1', '2', '4']); expect(out[1]).toBe(first); expect(out.map(f => f.steps[0]!.prompt)).toEqual(['', 'mine', 'theirs', ''])
    // Taken away there, but written on here: stays. Moved there: moved.
    expect((merge(base, mine, copy().slice(1)) as typeof base).map(f => f.id)).toEqual(['1', '2']); expect((merge(base, copy(), copy().reverse()) as typeof base).map(f => f.id)).toEqual(['3', '2', '1'])
    const clash = vi.fn(), other = copy(); other[0]!.steps[0]!.prompt = 'other'; const own = copy(); own[0]!.steps[0]!.prompt = 'own'; expect((merge(base, own, other, clash) as typeof base)[0]!.steps[0]!.prompt).toBe('own'); expect(clash).toHaveBeenCalled()
    const talk = (...s: string[]) => [room('r', s.map((t, i) => said(t, i + t.length * 100)))]; expect((merge(talk('a'), talk('a', 'bb'), talk('a', 'ccc')) as ReturnType<typeof talk>)[0]!.said.length).toBe(3)
  })
  it('shows what had stopped, without changing it for the window it may still run in', async () => {
    const box = full(), run = { id: 'u1', title: '일', about: '', root: ROOT, flow: flow('f1'), at: 0, backs: 0, steps: [{ state: 'working', text: '', session: 's1', problem: '' }] }
    box.set('runs', JSON.stringify([run])); box.set('rooms', JSON.stringify([room('r1', [said('아직 답 없음', 5)])]))
    const w = world({}, box); await wait(5); w.need.show('flows'); await wait(5); expect(document.querySelector('.ag-run')!.textContent).toContain('Lane이 닫혀 멈춤'); expect(find('다시 하기').length).toBe(1)
    w.need.show('chat'); await wait(5); expect(document.querySelector('.ag-talk')!.textContent).toContain('이 말에는 답이 없습니다')
    await newBot('새봇'); await press('새 대화방'); await press('다음'); say('.dialog input', '팀'); await press('만들기', '.dialog button'); await wait(5); const rooms = JSON.parse(box.get('rooms')!); expect(rooms.length).toBe(2); expect(rooms.find((r: { id: string }) => r.id === 'r1').said.length).toBe(1)
    expect(JSON.parse(box.get('runs')!)[0].steps[0].state).toBe('working')
  })
  it('writes down the end of a talk before the window goes', async () => {
    const box = full(), w = world({}, box); await wait(5); w.need.show('chat'); await wait(5); say('.ag-page > .ag-grow textarea', '느린 일'); await press('보내기', '.ag-pad .button.main'); await wait(10); w.bots[0]!.hear({ kind: 'text', text: '반쯤' })
    await w.a.dispose(); const last = JSON.parse(box.get('rooms')!)[0].said.map((m: { text: string }) => m.text); expect(last.slice(-3)).toEqual(['느린 일', '반쯤', '고치미의 답을 멈췄습니다.'])
  })
})

describe('taking back what a session did, never what a person did', () => {
  const editor = (text: string) => new EditorView({ state: makeState({ path: 'a', text, encoding: '', bom: false, eol: '\n', stamp: '', readOnly: '' }), parent: document.body })
  const run = (clean = true) => ({ keep: vi.fn(), clean: vi.fn(() => clean), undone: vi.fn() })
  it('tells the lines of both apart', () => {
    // The editor was not read again, as something in it was unsaved.
    expect(rebase('top\nline2\nend\n', 'top\nAGENT\nend\n', 'top\nline2\nend\nmine\n')).toBe('top\nline2\nend\nmine\n')
    expect(rebase('a\ns\nb', 'a\nS\nb', 'a\nS\nmine\nb')).toBe('a\ns\nmine\nb'); expect(rebase('a\ns\nb', 'a\nS\nb', 'a\nmine\nS\nb')).toBe('a\nmine\ns\nb'); expect(rebase('a\nb', 'a', 'mine\na')).toBe('mine\na\nb'); expect(rebase('x', 'y', 'z')).toBe('z')
  })
  it('leaves my unsaved lines alone', () => {
    const v = editor('top\nline2\nend\nmine\n'); v.dispatch(mark(v.state, { name: '일', base: 'top\nline2\nend\n', now: 'top\nAGENT\nend\n', run: run(false) })!); expect(marked(v.state)).toBe(0)
    const o = editor('top\nAGENT\nend\nmine\n'); o.dispatch(mark(o.state, { name: '일', base: 'top\nline2\nend\n', now: 'top\nAGENT\nend\n', run: run(false) })!); expect(marked(o.state)).toBe(1); find('되돌리기')[0]!.click(); expect(o.state.doc.toString()).toBe('top\nline2\nend\nmine\n')
  })
  it('and those typed later', () => {
    const v = editor('1\nzwei\n3\n4\nfunf\n6'), r = run(); v.dispatch(mark(v.state, { name: '일', base: '1\n2\n3\n4\n5\n6', run: r })!); expect(marked(v.state)).toBe(2)
    const type = (at: number, insert: string) => v.dispatch({ changes: { from: at, insert }, userEvent: 'input.type' })
    type(0, 'mine\n'); type(v.state.doc.length, ' more'); type(v.state.doc.toString().indexOf('4'), 'x'); expect(marked(v.state)).toBe(2)
    find('되돌리기')[0]!.click(); expect(v.state.doc.toString()).toBe('mine\n1\n2\n3\nx4\nfunf\n6 more')
    // Written into a part of the session: that part is the person's now.
    type(v.state.doc.toString().indexOf('funf'), 'ha'); expect(marked(v.state)).toBe(0)
  })
  it('any typing anywhere survives taking everything back', () => {
    let n = 7; const rnd = (m: number) => (n = n * 48271 % 2147483647) % m
    for (let i = 0; i < 150; i++) {
      const base = Array.from({ length: 8 }, (_, k) => 'l' + k), now = base.flatMap(l => rnd(5) === 0 ? [] : rnd(4) === 0 ? ['S' + l, 'S'] : [l]), v = editor(now.join('\n')); v.dispatch(mark(v.state, { name: 'x', base: base.join('\n'), run: run() }) ?? {})
      for (let k = 0; k < 4; k++) v.dispatch({ changes: { from: rnd(v.state.doc.length + 1), insert: ['§', '§\n', '\n§'][rnd(3)]! } })
      for (let k = 0; k < 20 && marked(v.state); k++) v.dom.querySelector<HTMLElement>('.ag-hbar .button')!.click()
      expect(marked(v.state)).toBe(0); expect(v.state.doc.toString().split('§').length, now.join('|')).toBe(5); v.destroy()
    }
  }, 60_000)
  it('saves the second part too, but nothing a person has written meanwhile', () => {
    // The first save is still under way, so the file counts as unsaved.
    for (const typed of [false, true]) {
      const v = editor('1\nzwei\n3\n4\nfunf\n6\n'), r = run(); v.dispatch(mark(v.state, { name: '일', base: '1\n2\n3\n4\n5\n6\n', run: r })!)
      v.dom.querySelector<HTMLElement>('.ag-hbar .button')!.click(); r.clean.mockReturnValue(false); if (typed) v.dispatch({ changes: { from: 0, insert: 'mine\n' } }); v.dom.querySelector<HTMLElement>('.ag-hbar .button')!.click(); expect(r.undone.mock.calls).toEqual([[true], [!typed]]); expect(v.state.doc.toString()).toBe((typed ? 'mine\n' : '') + '1\n2\n3\n4\n5\n6\n')
    }
  })
  it('undo of the editor brings the part back as one of the session', () => {
    const v = editor('1\nzwei\n3\n4\nfunf\n'); v.dispatch(mark(v.state, { name: '일', base: '1\n2\n3\n4\n5\n', run: run() })!); v.dom.querySelector<HTMLElement>('.ag-hbar .button')!.click(); expect(marked(v.state)).toBe(1); undo(v); expect(v.state.doc.toString()).toContain('zwei'); expect(marked(v.state)).toBe(2)
  })
  it('keeping a part leaves what is unsaved out of it', async () => {
    const w = world(); await open(w); const v = editor('new\n2\n3\nmine\n'), doc: OpenDoc = { get state() { return v.state }, dirty: true, apply: s => v.dispatch(s), save: vi.fn(async () => undefined) }; vi.mocked(w.need.doc).mockReturnValue(doc); w.host.changes.mockResolvedValue({ old: 'old\n2\n3\n', new: 'new\n2\n3\n', note: '' })
    w.event('did', { tool: 'Edit', files: [w.here.now!.path] }); await wait(400); expect(marked(v.state)).toBe(1); v.dom.querySelector<HTMLElement>('.ag-hbar .main')!.click(); await wait(5); expect(w.host.settle).toHaveBeenCalledWith(expect.any(String), expect.any(String), 'new\n2\n3\n')
  })
})

describe('pressed twice, typed on', () => {
  it('Enter twice sends once, and what is typed meanwhile stays', async () => {
    const w = world(); await open(w); w.need.show('side'); await wait(); const box = document.querySelector<HTMLTextAreaElement>('.ag-say textarea')!, pasted = () => w.consoles[0]!.typed.filter(t => t.includes('\x1b[200~')).length
    say('.ag-say textarea', '한 번만'); enter(box); enter(box); say('.ag-say textarea', '이어서'); await wait(200); expect(pasted()).toBe(1); expect(w.consoles[0]!.typed.filter(t => t === '\r').length).toBe(1); expect(box.value).toBe('이어서')
    // Two texts, one right after the other: both, in order, each with its own Enter.
    enter(box); say('.ag-say textarea', '셋째'); enter(box); await wait(400); expect(w.consoles[0]!.typed.map(t => t === '\r' ? 'E' : /이어서|셋째/.exec(t)?.[0] ?? '1')).toEqual(['1', 'E', '이어서', 'E', '셋째', 'E'])
  })
  it('gives the text back when it could not be sent', async () => {
    const w = world(); await open(w); w.need.show('side'); await wait(); const box = document.querySelector<HTMLTextAreaElement>('.ag-say textarea')!
    say('.ag-say textarea', '첫 글'); enter(box); await wait(); w.event('ask', { tool: 'Bash', text: 'x' }); say('.ag-say textarea', '더 쓴 글'); await wait(200); expect(box.value).toBe('첫 글\n더 쓴 글'); expect(w.consoles[0]!.typed).not.toContain('\r')
  })
  it('says why Enter does nothing while an agent starts, and loses no text', async () => {
    const w = world(); w.a.commands.newSession(); await wait(5); await press('세션 열기'); await wait(10); w.need.show('side'); await wait(); const box = document.querySelector<HTMLTextAreaElement>('.ag-say textarea')!; say('.ag-say textarea', '이른 글'); enter(box); await wait(200)
    expect(box.value).toBe('이른 글'); expect(w.consoles[0]!.typed).toEqual([]); expect(w.need.tell).toHaveBeenCalledWith(expect.stringContaining('아직 준비되지 않았습니다'))
    await open(w, 'codex'); w.need.show('side'); await wait(); say('.ag-say textarea', '너무 이른 글'); enter(box); await wait(200); expect(w.consoles[1]!.typed).toEqual([]); w.consoles[1]!.out('\x1b[2J› Codex'); await wait(); enter(box); await wait(200); expect(w.consoles[1]!.typed.at(-1)).toBe('\r')
  })
  it('a session whose terminal is still starting takes no text', () => { const s = new Session('s', 'x', 'shell', 'cmd', ROOT, '', () => undefined); expect(s.blocked).toContain('여는 중'); s.open = true; expect(s.blocked).toBe('') })
  it('asks the questions of a bot one after the other', async () => {
    const box = new Map([['bots', '[{"id":"b1","name":"고치미","agent":"claude","edit":true}]'], ['rooms', `[{"id":"r1","name":"방","bots":["b1"],"root":${JSON.stringify(ROOT)},"said":[]}]`]]), w = world({}, box); await wait(5); w.need.show('chat'); await wait(5); say('.ag-page > .ag-grow textarea', '두 물음'); await press('보내기', '.ag-pad .button.main'); await wait(10); const b = w.bots[0]!, ask = (id: string) => b.hear({ kind: 'ask', id, tool: 'Bash', text: 'echo ' + id, files: [] })
    for (const id of ['q1', 'q2', 'q3', 'q4']) ask(id); await wait(); expect(document.querySelector('.ag-ask')!.textContent).toContain('echo q1'); expect(document.querySelectorAll('.ag-ask').length).toBe(1)
    await twice('이번만 허용', () => '이번만 허용'); expect(b.answers).toEqual([['q1', true]]); expect(document.querySelector('.ag-ask')!.textContent).toContain('echo q2')
    b.hear({ kind: 'cancel', id: 'q3' }); await press('거절'); expect(document.querySelector('.ag-ask')!.textContent).toContain('echo q4'); await press('이번만 허용'); expect(b.answers).toEqual([['q1', true], ['q2', false], ['q4', true]]); expect(document.querySelector('.ag-ask')).toBeNull()
  })
  it('a double click on 확인 완료 does not start the next step', async () => {
    const steps = ['a', 'b', 'c'].map(id => ({ id, kind: 'check', name: '확인 ' + id })), w = world({}, new Map([['flows', JSON.stringify([{ id: 'f', name: 'n', steps }])]])); await wait(5); w.need.show('workflow'); await press('이 흐름 시작'); say('.dialog input', '확인만'); await press('시작', '.dialog button'); await wait(5)
    await twice('확인 완료', () => '확인 b 시작'); const li = () => [...document.querySelectorAll('.ag-run li')].map(e => [e.className, e.querySelector('.dim')!.textContent]); expect(li()).toEqual([['done', '확인함'], ['todo', '아직'], ['todo', '아직']])
    await press('확인 b 시작'); expect(li()[1]).toEqual(['waiting', '내 확인을 기다림']); const done = find('확인 완료')[0]!; done.click(); done.click(); await wait(); expect(li().map(l => l[0])).toEqual(['done', 'done', 'todo'])
  })
  it('reads the sums also where the console only moves its cursor', () => expect(testSums('\x1b[?25l\x1b[2J\x1b[H\r\n> node t.js\x1b]0;npm test\x07\x1b[5;1HTests: 2 failed, 3 passed\r\n')).toBe('5개 중 2개 실패'))
})

describe('writing a note', () => {
  const A = 'C:\\vault\\가.md', B = 'C:\\vault\\나.md'
  async function notes() {
    const w = world({}, new Map([['prefs', JSON.stringify({ vault: 'C:\\vault' })]])); w.disk.put(A, '# 가\n- [ ] 하나\n'); w.disk.put(B, '# 나\n')
    vi.mocked(w.need.files.list).mockImplementation(async () => [{ name: '가.md', path: A, dir: false }, { name: '나.md', path: B, dir: false }]); await wait(5); w.need.show('notes'); await wait(10); await press('가', '.ag-row'); return w
  }
  const field = () => document.querySelector<HTMLTextAreaElement>('.ag-edit')
  it('is saved from outside only while it is on screen', async () => {
    const w = await notes(); expect(w.a.editingNote).toBe(false); expect(w.a.saveHere()).toBe(false); await press('고치기'); say('.ag-edit', '# 새\n'); expect(w.a.editingNote).toBe(true); expect(w.a.saveHere()).toBe(true); await wait(5); expect(w.disk.files.get(A)!.text).toBe('# 새\n'); expect(field()).toBeNull()
    await press('고치기'); w.need.show('chat'); expect(w.a.saveHere()).toBe(false)
  })
  it('keeps what is typed while it is saved', async () => {
    const w = await notes(), slow = later<void>(), save = w.disk.save.getMockImplementation()!; w.disk.save.mockImplementationOnce(async f => { await slow.promise; return save(f) }); await press('고치기'); say('.ag-edit', '하나'); w.a.saveHere(); await wait(); say('.ag-edit', '하나 둘'); slow.done(); await wait(10); expect(field()?.value).toBe('하나 둘'); expect(w.disk.files.get(A)!.text).toBe('하나'); w.a.saveHere(); await wait(10); expect(w.disk.files.get(A)!.text).toBe('하나 둘'); expect(w.need.tell).not.toHaveBeenCalled()
  })
  it('a note that is read late does not take the field away', async () => {
    const w = await notes(), slow = later<void>(), read = w.disk.read.getMockImplementation()!; await press('고치기'); w.disk.read.mockImplementationOnce(async p => { await slow.promise; return read(p) })
    await press('나', '.ag-row'); say('.ag-edit', '쓴 글'); slow.done(); await wait(10); expect(field()?.value).toBe('쓴 글')
    // Pressed before the other note is there: that one is meant.
    await press('취소', '.phead button'); await press('버리기', '.dialog button'); const again = later<void>(); w.disk.read.mockImplementationOnce(async p => { await again.promise; return read(p) }); await press('나', '.ag-row'); await press('고치기'); again.done(); await wait(10); expect(field()?.value).toBe('# 나\n')
  })
  it('a box that is saved late never gets into another note', async () => {
    const w = await notes(), slow = later<void>(), save = w.disk.save.getMockImplementation()!; w.disk.save.mockImplementationOnce(async f => { await slow.promise; return save(f) }); document.querySelector<HTMLInputElement>('.ag-article input')!.click(); await wait(5); const row = press('나', '.ag-row'); slow.done(); await row; await wait(10); await press('고치기'); say('.ag-edit', '# 나 고침\n'); w.a.saveHere(); await wait(10)
    expect(w.disk.files.get(A)!.text).toContain('- [x] 하나'); expect(w.disk.files.get(B)!.text).toBe('# 나 고침\n')
  })
  it('stays open and says once why it cannot be saved when the window closes', async () => {
    const w = await notes(); await press('고치기'); say('.ag-edit', '긴 글'); w.disk.put(A, '밖에서'); const p = w.a.mayClose(); await wait(5); find('저장', '.dialog button')[0]!.click(); expect(await p).toBe(false); await wait(5); expect(w.need.tell).toHaveBeenCalledTimes(1); expect(field()?.value).toBe('긴 글'); expect(w.disk.files.get(A)!.text).toBe('밖에서')
  })
})
