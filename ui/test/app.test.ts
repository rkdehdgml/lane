import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { App } from '../src/app'
import { indentOf, makeState } from '../src/editor'
import { byFile, column } from '../src/findtext'
import { host as mock } from '../src/mock'
import { splitLine, urls } from '../src/searchall'
import type { Host, TextHits } from '../src/types'
import { later, wait } from './help'

const lane = (window as unknown as { laneMock: Record<'CONTROLLER' | 'SQL' | 'JSP' | 'IMPL', string> & { edit(p: string, t: string): void; text(p: string): string } }).laneMock
const ROOT = 'C:\\sample\\board-web'
const $ = (s: string) => document.querySelector<HTMLElement>(s)
const until = async (ok: () => unknown) => { for (let i = 0; i < 200; i++) { if (ok()) return; await wait(10) } throw new Error('waited in vain: ' + ok) }
const tick = (code: string, type = 'keydown', more: KeyboardEventInit = {}) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent(type, { code, key: code.replace(/^Key/, '').replace(/^(Shift)(Left|Right)$/, '$1'), bubbles: true, cancelable: true, ...more }))
const input = (el: HTMLElement, value: string) => { (el as HTMLInputElement).value = value; el.dispatchEvent(new Event('input')) }

let app: App, host: Host, mayClose: () => Promise<boolean>
// The program makes one App for its whole life; here each test makes one, so its listeners have to go.
const added: Parameters<typeof window.addEventListener>[] = [], add = window.addEventListener.bind(window)
beforeEach(() => {
  window.addEventListener = ((...a: Parameters<typeof add>) => { added.push(a); add(...a) }) as typeof window.addEventListener
  // jsdom lays nothing out; CodeMirror only needs an answer.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  localStorage.clear()
  // The choice of a workspace would lie over everything at the start; it has its own tests.
  localStorage.setItem('lane-setup', JSON.stringify({ ask: false }))
  document.body.replaceChildren(Object.assign(document.createElement('div'), { id: 'app' }))
  host = { ...mock, onClose: async f => { mayClose = f } }
})
afterEach(async () => { await wait(20); for (const [t, f, o] of added.splice(0)) window.removeEventListener(t, f, o); window.addEventListener = add })
async function begin(open = true) {
  app = new App(host, $('#app')!)
  await app.begin()
  if (open) await app.openFolder(ROOT)
  return app
}

test('start screen without a folder, then folder and file; both are remembered', async () => {
  await begin(false)
  expect($('.su-welcome h1')!.textContent).toContain('무엇을')
  expect($('.left')!.textContent).toContain('폴더를 열면')
  await app.openFolder(ROOT)
  expect(await app.go({ path: lane.CONTROLLER, line: 21, col: 0 })).toBe(true)
  expect($('.startbox')!.hidden).toBe(true)
  expect(app.store.now).toMatchObject({ folders: [ROOT], files: [{ path: lane.CONTROLLER, root: ROOT }] })
  await until(() => document.querySelectorAll('.step').length === 6)
  expect($('.status')!.textContent).toMatch(/21 : 1.*UTF-8.*Java.*힙 상태/)
})
test('the menu on the left has the names of the mockup, switches and hides the panel', async () => {
  await begin()
  const rb = (t: string) => [...document.querySelectorAll<HTMLElement>('.rb')].find(b => b.textContent === t)!, shown = () => [...document.querySelectorAll<HTMLElement>('.left > .view')].map(v => !v.hidden)
  expect([...document.querySelectorAll('.rb')].map(b => b.textContent).slice(0, 4)).toEqual(['프로젝트', 'Debug', '형상관리', 'Database'])
  expect([...document.querySelectorAll('.rb')].map(b => b.textContent).slice(4, 8)).toEqual(['에이전트', '워크플로', '대화방', '노트'])
  expect(shown()).toEqual([true, false, false])
  rb('Debug').click(); expect(shown()).toEqual([false, true, false]); expect(rb('Debug').getAttribute('aria-pressed')).toBe('true')
  rb('Debug').click(); expect($('.left')!.hidden).toBe(true)
  rb('프로젝트').click(); expect($('.left')!.hidden).toBe(false); expect(shown()).toEqual([true, false, false])
})
test('the URLs of the project stand in the HTTP page', async () => {
  await begin()
  tick('Digit2', 'keydown', { altKey: true })
  await until(() => $('.hurls .req'))
  const sift = $('.hurls .sift input')!
  input(sift, 'nothing like it'); expect($('.hurls .req')).toBeNull(); expect($('.hurls .rinfo')!.textContent).toContain('맞는 요청이 없습니다')
  input(sift, 'boards'); sift.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await until(() => $('.status')!.textContent!.includes('21 : 1'))
})
test('the menus of the mockup: names, order, keys, and each line does something', async () => {
  await begin()
  const menu = (t: string) => [...document.querySelectorAll<HTMLElement>('.menu')].find(b => b.textContent === t)!, open = (t: string) => menu(t).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  expect([...document.querySelectorAll('.menu')].map(m => m.textContent)).toEqual(['File', 'Edit', 'Source', 'Refactor', 'Navigate', 'Search', 'Project', 'Run', 'Agent', 'Window', 'Help'])
  open('Search'); expect($('.menubox')!.textContent).toContain('전체 내용 검색Ctrl+H')
  menu('Navigate').dispatchEvent(new MouseEvent('mouseenter')); expect($('.menubox')!.getAttribute('aria-label')).toBe('Navigate')
  open('Navigate'); expect($('.menubox')!.getAttribute('aria-label')).toBe('Navigate') // sliding over had opened it: the press keeps it
  open('Navigate'); expect($('.menubox')).toBeNull()
  open('Edit'); expect([...$('.menubox')!.children].map(c => c.querySelector('.name')?.textContent ?? '-')).toEqual(['Undo', 'Redo', '-', 'Find/Replace…', 'Content Assist', 'Quick Fix']); expect($('.menubox')!.textContent).toContain('Content AssistCtrl+Space'); open('Edit')
  open('Navigate'); [...document.querySelectorAll<HTMLElement>('.mitem')].find(m => m.textContent!.startsWith('명령 실행'))!.click(); await until(() => $('.palette')); expect($('.menubox')).toBeNull(); app.search.hide()
})
test('version control: its page, a commit, and what the tree and the status line say', async () => {
  await begin()
  const rail = (t: string) => [...document.querySelectorAll<HTMLElement>('.rb')].find(b => b.textContent === t)!
  await until(() => $('.tree .row')!.textContent!.includes('Git')); expect($('.sbranch')!.textContent).toBe('main')
  rail('형상관리').click(); await until(() => document.querySelectorAll('.vc-file').length === 2); expect(rail('형상관리').getAttribute('aria-pressed')).toBe('true'); expect(rail('프로젝트').getAttribute('aria-pressed')).toBe('false')
  expect($('.vc-page')!.textContent).toContain('pom.xml'); expect(app.vcs.mark(app.root + '\\pom.xml')).toBe('M')
  input($('.vc-foot textarea') ?? $('.vc-page textarea')!, '메시지'); const go = [...document.querySelectorAll<HTMLButtonElement>('.vc-page button')].find(b => b.textContent === 'Commit')!; await until(() => !go.disabled); go.click(); await until(() => document.querySelectorAll('.vc-file').length === 1)
  rail('프로젝트').click(); await until(() => $('.tree')!.offsetParent !== null || !$('.fullbox:not([hidden]) .vc-page'))
})
test('HTTP request: from the list, answer, history without secrets, an error', async () => {
  await begin()
  tick('Digit2', 'keydown', { altKey: true }); await until(() => $('.utree .req') && $('.hedit .cm-content')); $('.utree .req')!.click()
  await until(() => $('.hedit')!.textContent!.includes('GET http://localhost:8080/boards.do'))
  const { EditorView } = await import('@codemirror/view'), v = EditorView.findFromDOM($('.hedit .cm-editor')!)!, send = (t: string) => { v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: t } }); $('.hbar .button')!.click() }
  send('GET /boards.do\nAuthorization: abc\nX-A: 1'); await until(() => $('.hans .cm-content')?.textContent!.includes('asked'))
  expect($('.hline')!.textContent).toContain('200 OK')
  expect(app.store.now.http.past[0]).toMatchObject({ method: 'GET', headers: 'X-A: 1' })
  send('GET /x\nno colon'); await until(() => $('.hline')!.textContent!.includes('이름: 값'))
  send('GET http://fail/'); await until(() => $('.hline')!.textContent!.includes('연결하지'))
  tick('KeyW', 'keydown', { ctrlKey: true }); expect($('.pagebox')!.hidden).toBe(true)
})
test('database: connect, tables, a query, a question before changes, nothing secret kept', async () => {
  await begin()
  const button = (t: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === t && b.offsetParent !== undefined)!
  button('Database').click(); await until(() => button('연결 추가')); button('연결 추가').click(); await until(() => ($('[aria-label="드라이버"]') as HTMLSelectElement)?.value)
  const f = (l: string) => $(`[aria-label="${l}"]`) as HTMLInputElement
  f('주소').value = 'x'; button('연결').click(); expect($('.dblogin .wrong')!.textContent).toContain('jdbc:')
  f('주소').value = 'jdbc:hsqldb:mem:a'; f('사용자').value = 'SA'; f('비밀번호').value = 'bad'; button('연결').click(); await until(() => $('.dblogin .wrong')!.textContent!.includes('거절'))
  f('비밀번호').value = 'topsecret'; button('연결').click(); await until(() => $('.dbt'))
  expect(app.store.now.dbs).toEqual([{ url: 'jdbc:hsqldb:mem:a', user: 'SA', jar: 'C:\\m2\\hsqldb-2.7.4.jar' }]); expect(localStorage.getItem('lane')).not.toContain('topsecret')
  $('.dbt')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 })); expect($('.dbsql .cm-content')!.textContent).toContain('SELECT * FROM T_BOARD;')
  $('.dbbar .button')!.click(); await until(() => document.querySelectorAll('.gline').length === 2); expect($('.gline .null')!.textContent).toBe('NULL')
  const { EditorView } = await import('@codemirror/view'), v = EditorView.findFromDOM($('.dbsql .cm-editor')!)!
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'delete from t_board' } }); $('.dbbar .button')!.click(); await until(() => $('.dialog')); [...document.querySelectorAll<HTMLElement>('.dialog button')].find(b => b.textContent === '취소')!.click(); await wait(20); expect(document.querySelectorAll('.gline').length).toBe(2)
  $('.dbbar .button')!.click(); await until(() => $('.dialog')); [...document.querySelectorAll<HTMLElement>('.dialog button')].find(b => b.textContent === '실행')!.click(); await until(() => $('.dbbar')!.textContent!.includes('1행을 바꿨습니다'))
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'select nothing' } }); $('.dbbar .button')!.click(); await until(() => $('.dberr'))
})
test('run view: what can be started, settings, breakpoints that follow the text', async () => {
  await begin()
  const rb = (t: string) => [...document.querySelectorAll<HTMLElement>('.rb')].find(b => b.textContent === t)!
  rb('Debug').click(); await until(() => $('.runs .xrow'))
  // Nothing is offered that is not there; a folder set in an older version keeps its line.
  expect($('.runs')!.textContent).not.toContain('Tomcat'); { const k = Object.keys(app.store.now.runs)[0] ?? 'c:\\sample\\board-web'; app.store.set({ runs: { ...app.store.now.runs, [k]: { home: 'C:\\old', port: 8080, context: '/', vm: '', mvn: '', pick: '', args: {} } } }) }
  rb('프로젝트').click(); rb('Debug').click(); await until(() => $('.runs')!.textContent!.includes('Tomcat')); expect($('.runs')!.textContent).toContain('npm build'); expect($('.runs')!.textContent).toContain('mvn.cmd 고르기')
  ;[...document.querySelectorAll<HTMLElement>('.runs .xrow')].find(r => r.textContent!.includes('Tomcat'))!.querySelector<HTMLElement>('[aria-label="실행 설정"]')!.click(); await until(() => $('[aria-label="Tomcat 폴더"]'))
  const f = (l: string) => $(`[aria-label="${l}"]`) as HTMLInputElement, put = (l: string, v: string) => { f(l).value = v; f(l).dispatchEvent(new Event('change')) }
  put('Tomcat 폴더', 'C:\\tc'); put('포트', '9090'); put('포트', 'x'); expect(Object.values(app.store.now.runs)[0]).toMatchObject({ home: 'C:\\tc', port: 9090 })
  const java = 'C:\\sample\\board-web\\src\\main\\java\\com\\example\\board\\web\\BoardController.java'
  if (await app.go({ path: java, line: 2, col: 0 })) {
    tick('KeyB', 'keydown', { ctrlKey: true, shiftKey: true }); expect($('.dbgpoints')!.textContent).toContain('BoardController [line: 16]'); expect($('.dbgright')!.hidden).toBe(false); expect($('.rightcol')!.hidden).toBe(true); expect([...document.querySelectorAll('.btab')].map(b => b.textContent)).toEqual(['Console', 'Debug Shell']); expect([...document.querySelectorAll('.dbgkey')].map(b => (b as HTMLElement).title)).toEqual(['Resume (F8)', 'Suspend', 'Terminate', 'Step Into (F5)', 'Step Over (F6)', 'Step Return (F7)'])
    const tick1 = $('.dbgpoint input') as HTMLInputElement; tick1.click(); expect(Object.values(app.store.now.breaks)[0]![0]!.off).toBe(true)
    const { EditorView } = await import('@codemirror/view'), v = EditorView.findFromDOM($('.paper .cm-editor')!)!
    v.dispatch({ changes: { from: 0, insert: '\n' } }); expect($('.dbgpoints')!.textContent).toContain('BoardController [line: 17]'); expect(Object.values(app.store.now.breaks)[0]![0]!.off).toBe(true)
    tick('KeyB', 'keydown', { ctrlKey: true, shiftKey: true }); expect(Object.values(app.store.now.breaks)[0]).toEqual([])
  } else throw new Error('no Java file')
})
test('names of a page against its SQL, and code for a table', async () => {
  await begin()
  const run = (id: string) => app.commands.find(c => c.id === id)!.run()
  await app.go({ path: 'C:\\sample\\board-web\\src\\main\\java\\com\\example\\board\\web\\BoardController.java', line: 21, col: 0 })
  await run('links'); await until(() => $('.ltable')); expect($('.ltable tbody tr')!.textContent).toContain('없음r.x'); expect($('.pagebox .phead .side')!.textContent).toBe('맞음 1, 없음 1, 확인 불가 0')
  $('.ltable .link')!.click(); await until(() => $('.pagebox')!.hidden)
  void run('crud'); await until(() => $('.pitem')); $('.pitem')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); await until(() => $('.gcols'))
  const step = (n: number) => document.querySelectorAll<HTMLElement>('.gnav button')[n - 1]!.click(), finish = () => $('.gfoot .finish') as HTMLButtonElement
  await until(() => $('.gfoot .side')!.textContent === '새 파일 1개, 이미 있는 파일 1개 비교'); step(3); await until(() => $('.cright .cm-content')?.textContent === 'class Board {}')
  expect(finish().textContent).toBe('Finish'); step(1)
  const name = $('[aria-label="클래스 이름"]') as HTMLInputElement; input(name, 'bad'); await until(() => $('.csays .red')); expect(finish().disabled).toBe(true)
  input(name, 'Shop'); await until(() => !$('.csays .red')); step(3); await until(() => $('.cright .cm-content')?.textContent === 'class Shop {}'); finish().click()
  await new Promise(r => setTimeout(r, 100)); expect(document.body.textContent).not.toContain('파일 1개를 만들었습니다.'); finish().click(); await until(() => document.body.textContent!.includes('파일 1개를 만들었습니다.'))
})
test('the top line moves the window, a double click fills the screen, the buttons work under a question', async () => {
  const w = { drag: vi.fn(async () => {}), minimize: vi.fn(async () => {}), toggle: vi.fn(async () => {}), close: vi.fn(async () => {}), onSize: vi.fn(async (f: (full: boolean) => void) => f(true)) }
  host = { ...host, window: w }
  await begin()
  const down = (el: Element, detail: number) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail }))
  down($('.top')!, 1); expect(w.drag).toHaveBeenCalledTimes(1)
  down($('.top')!, 2); expect(w.toggle).toHaveBeenCalledTimes(1)
  down($('.top button')!, 1); expect(w.drag).toHaveBeenCalledTimes(1)
  expect($('#app')!.contains($('.winbuttons'))).toBe(false)
  const all = [...document.querySelectorAll<HTMLElement>('.winbuttons button')]
  expect(all.map(b => b.title)).toEqual(['최소화', '이전 크기로', '닫기'])
  all.forEach(b => b.click())
  expect([w.minimize, w.toggle, w.close].map(f => f.mock.calls.length)).toEqual([1, 2, 1])
})
test('a missing recent folder can be taken off the list', async () => {
  localStorage.setItem('lane', JSON.stringify({ folders: ['C:\\gone'] }))
  await begin(false)
  await wait(20); [...document.querySelectorAll<HTMLElement>('.su-line')].find(b => b.textContent!.includes('gone'))!.click()
  await until(() => $('.dialog'))
  const drop = [...document.querySelectorAll<HTMLElement>('.dialog button')].find(b => b.textContent === '목록에서 빼기')!
  drop.click()
  await until(() => !app.store.now.folders.length)
  await until(() => ![...document.querySelectorAll('.su-line')].some(b => b.textContent!.includes('gone')))
})
test('names and contents never become HTML', async () => {
  await begin()
  const bad = ROOT + '\\docs\\<img src=x onerror=alert(1)>.txt'
  await app.go({ path: bad, line: 0, col: 0 })
  await app.tree!.reveal(bad)
  app.finder.open('script')
  await until(() => app.finder.rows.length && $('.pl'))
  expect(document.querySelector('img, .pl script, .cm-content script')).toBeNull()
  app.finder.hide()
})
test('double shift opens the search; Enter waits for the files and opens the first', async () => {
  await begin()
  const tap = (n: string) => tick('ShiftLeft', n)
  tap('keydown'); tap('keyup'); tap('keydown'); tap('keyup')
  expect($('.palette')).not.toBeNull()
  expect($('#app')!.inert).toBe(true)
  input($('.palette input')!, 'boardserviceimpl.java:10')
  tick('Enter')
  await until(() => app.tabs.active)
  expect(app.tabs.active!.path).toBe(lane.IMPL)
  expect($('.palette')).toBeNull()
  expect(app.tabs.active!.state.doc.lineAt(app.tabs.active!.state.selection.main.head).number).toBe(10)
})
test('an answer for the text before does not take the Enter of the text now', async () => {
  const slow = later<void>(), real = host.findFiles
  host.findFiles = async (r, t, m) => { if (t === 'board') await slow.promise; return real(r, t, m) }
  await begin()
  app.search.open()
  input($('.palette input')!, 'board')
  await wait(120)
  input($('.palette input')!, 'BoardMapper.xml:3')
  tick('Enter')
  slow.done()
  await until(() => app.tabs.active)
  expect(app.tabs.active!.path).toBe(lane.SQL)
  expect(app.tabs.active!.state.selection.main.head).toBeGreaterThan(0)
})
test('the search finds URLs and commands', async () => {
  await begin()
  app.search.open()
  await wait(60)
  input($('.palette input')!, 'boards.do')
  await wait(200)
  expect(app.search.rows.some(r => r.kind === 'url' && r.name === '/boards.do')).toBe(true)
  input($('.palette input')!, '모두 저장')
  await wait(200)
  expect(app.search.rows.some(r => r.kind === 'command')).toBe(false) // nothing unsaved, so not offered
  tick('Escape')
  expect($('.palette')).toBeNull()
})
test('content search ignores an answer to an older question', async () => {
  const old = later<TextHits>(), hit = (text: string): TextHits => ({ hits: [{ path: lane.SQL, line: 1, text, from: 0, to: 1 }], files: 1, more: false })
  host.findText = vi.fn(async (_r, q) => q.text === 'old' ? old.promise : hit('new'))
  await begin()
  app.finder.open('old')
  await wait(20)
  input($('.finder input')!, 'new')
  await wait(300)
  old.done(hit('old'))
  await wait(20)
  expect(app.finder.found.hits[0]!.text).toBe('new')
  app.finder.hide()
})
test('a wrong pattern shows the back end\'s text; a hit opens with the word selected', async () => {
  await begin()
  app.finder.query.regex = true
  app.finder.open('(')
  await until(() => $('.info.red'))
  expect($('.info')!.textContent).toBe('정규식이 올바르지 않습니다.')
  input($('.finder input')!, 'ORDER BY')
  tick('Enter')
  await until(() => app.tabs.active)
  const { state } = app.tabs.active!
  expect(state.sliceDoc(state.selection.main.from, state.selection.main.to)).toBe('ORDER BY')
})
test('save with the keys, close with a question, leave with a question', async () => {
  await begin()
  await app.go({ path: lane.IMPL, line: 1, col: 0 })
  const d = app.tabs.active!, before = lane.text(lane.IMPL)
  ;(app as unknown as { editor: { view: { dispatch(x: object): void } } }).editor.view.dispatch({ changes: { from: 0, insert: '// 1\n' } })
  expect($('.tab.dirty')).not.toBeNull()
  tick('KeyS', 'keydown', { ctrlKey: true, key: 'ㄴ' })
  await until(() => !d.dirty)
  expect(lane.text(lane.IMPL)).toBe('// 1\n' + before)
  app.tabs.touched(d)
  ;(app as unknown as { editor: { view: { dispatch(x: object): void } } }).editor.view.dispatch({ changes: { from: 0, insert: 'x' } })
  const leave = mayClose()
  await until(() => $('.dialog'))
  tick('Escape')
  expect(await leave).toBe(false)
  const close = app.tabs.close([d])
  await until(() => $('.dialog'))
  ;[...document.querySelectorAll<HTMLElement>('.dialog button')].find(b => b.textContent === '저장 안 함')!.click()
  expect(await close).toBe(true)
  expect(await mayClose()).toBe(true)
  expect($('.blank')!.hidden).toBe(false)
})
test('back and forward through files; a page and its mapper side by side', async () => {
  await begin()
  await app.go({ path: lane.CONTROLLER, line: 25, col: 0 })
  await app.go({ path: lane.SQL, line: 3, col: 0 })
  tick('ArrowLeft', 'keydown', { ctrlKey: true, altKey: true })
  await until(() => app.tabs.active!.path === lane.CONTROLLER)
  await wait(20)
  expect(app.history.canGo(1)).toBe(true)
  const heads = () => [...document.querySelectorAll('.pane:not([hidden]) > .tabs')].map(t => t.textContent)
  tick('KeyM', 'keydown', { ctrlKey: true, altKey: true })
  await until(() => !$('.linkbox')!.hidden && $('.linkbody tr'))
  expect(document.querySelectorAll('.pane .cm-editor').length).toBe(2); expect(heads()).toEqual(['PboardList.jsp', 'MBoardMapper.xmlCBoardController.java']); expect(app.tabs.active!.path).toBe(lane.SQL)
  expect([...document.querySelectorAll('.route.wide .step.on')].map(e => e.textContent!.slice(-6))).toEqual(['Mapper', 'st.jsp']); expect($('.left')!.hidden).toBe(true); expect($('.rightcol')!.hidden).toBe(true)
  expect([...document.querySelectorAll('.linkbody th')].map(t => t.textContent)).toEqual(['JSP에서 쓰는 이름', '매퍼 결과', 'DB 컬럼', '상태']); expect($('.linkmissing')).toBeTruthy()
  // Both sides can be typed in, each into its own file.
  const { EditorView } = await import('@codemirror/view'), [left, right] = [...document.querySelectorAll<HTMLElement>('.pane .cm-editor')].map(e => EditorView.findFromDOM(e)!)
  const jsp = app.tabs.docs.find(d => d.name === 'boardList.jsp')!, xml = app.tabs.find(lane.SQL)!
  left!.dispatch({ changes: { from: 0, insert: 'L' } }); right!.dispatch({ changes: { from: 0, insert: 'R' } })
  expect([jsp.state.doc.sliceString(0, 1), jsp.dirty, xml.state.doc.sliceString(0, 1), xml.dirty]).toEqual(['L', true, 'R', true])
  $('.pane .paper')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); expect(app.tabs.active).toBe(jsp); expect(document.querySelectorAll('.pane .cm-editor').length).toBe(2)
  await app.go({ path: lane.CONTROLLER, line: 3, col: 0 }); expect(right!.state.doc.toString()).toBe(app.tabs.find(lane.CONTROLLER)!.state.doc.toString()); expect(left!.state.doc.toString()).toBe(jsp.state.doc.toString())
  // Another file ends it.
  await app.go({ path: 'C:\\sample\\board-web\\pom.xml', line: 1, col: 0 }); expect($('.linkbox')!.hidden).toBe(true); expect(document.querySelectorAll('.pane .cm-editor').length).toBe(1); expect($('.pane .tabs')!.parentElement!.hidden).toBe(true); expect(right!.state.doc.toString()).toBe(app.tabs.active!.state.doc.toString())
})
test('a folder with thousands of files draws few rows', async () => {
  await begin()
  await app.tree!.open(app.tree!.rows.find(r => r.entry.name === 'data')!)
  expect(app.tree!.rows.length).toBeGreaterThan(5000)
  expect(document.querySelectorAll('.row').length).toBeLessThan(60)
})
test('small rules', () => {
  expect(splitLine('A.java:12')).toEqual({ text: 'A.java', line: 12 })
  expect(splitLine('/a/b')).toEqual({ text: '/a/b', line: 0 })
  const e = (url: string, method = '') => ({ url, method, label: 'X.y', path: '', line: 1 })
  expect(urls([e('/a/list.do'), e('/list.do', 'POST'), e('/z')], 'list', 9).map(x => x.url)).toEqual(['/a/list.do', '/list.do'])
  expect(urls([e('/a', 'GET'), e('/a', 'POST')], 'post /a', 9)).toHaveLength(1)
  const hit = { path: 'p', line: 1, text: 'SELECT b', from: 7, to: 8 }
  expect(column('   xx SELECT b', hit)).toEqual({ col: 13, endCol: 14 })
  expect(byFile([hit, { ...hit, path: 'q' }, hit])).toHaveLength(5)
  expect([indentOf('a\n    b'), indentOf('a\n  b'), indentOf('/**\n * x\n */\n\tb')]).toEqual(['    ', '  ', '\t'])
  // A lone \r must come back unchanged.
  expect(makeState({ path: 'a', text: 'a\rb\nc', encoding: 'UTF-8', bom: false, eol: '\n', stamp: '', readOnly: '' }).doc.toString()).toBe('a\rb\nc')
})

test('screens of the agents fill the window, and a file or the project leads back', async () => {
  await begin()
  await app.go({ path: lane.CONTROLLER, line: 21, col: 0 })
  const rb = (t: string) => [...document.querySelectorAll<HTMLElement>('.rb')].find(b => b.textContent === t)!
  for (const t of ['에이전트', '워크플로', '대화방', '노트']) {
    rb(t).click(); await wait(20)
    expect($('.fullbox')!.hidden, t).toBe(false); expect($('.middle')!.hidden).toBe(true); expect($('.left')!.hidden).toBe(true); expect($('.rightcol')!.hidden).toBe(true)
    expect([...document.querySelectorAll('.rb[aria-pressed=true]')].map(b => b.textContent)).toEqual([t])
    expect($('.fullbox')!.textContent!.length).toBeGreaterThan(10)
  }
  rb('프로젝트').click()
  expect($('.fullbox')!.hidden).toBe(true); expect($('.middle')!.hidden).toBe(false); expect($('.left')!.hidden).toBe(false); expect($('.rightcol')!.hidden).toBe(false)
  rb('대화방').click(); await app.go({ path: lane.CONTROLLER, line: 5, col: 0 }); expect($('.fullbox')!.hidden).toBe(true)
  expect($('.ag-panel')!.textContent).toContain('열린 세션이 없습니다'); expect($('.status')!.textContent).toContain('에이전트 사용량')
  tick('KeyN', 'keydown', { ctrlKey: true }); await until(() => $('.ag-dialog'))
})

test('two projects are open together; the file on screen says which one is present', async () => {
  await begin()
  const docs = ROOT + '\\docs', other = docs + '\\logo.bin'
  await app.go({ path: lane.CONTROLLER, line: 21, col: 0 })
  expect(await app.openFolder(docs)).toBe(true)
  expect(app.projects).toEqual([ROOT, docs]); expect(app.root).toBe(ROOT); expect(app.tabs.docs.length).toBe(1)
  await app.go({ path: other, line: 0, col: 0 }); expect(app.root).toBe(docs)
  await app.go({ path: lane.CONTROLLER, line: 5, col: 0 }); expect(app.root).toBe(ROOT)
  expect(app.store.now.files.map(f => f.root)).toEqual([ROOT, docs])
  // Closing one takes its own files only.
  expect(await app.closeProject(docs)).toBe(true)
  expect(app.projects).toEqual([ROOT]); expect(app.tabs.docs.map(d => d.path)).toEqual([lane.CONTROLLER]); expect(app.root).toBe(ROOT)
  expect(await app.closeProject(ROOT)).toBe(true); expect(app.root).toBe(''); expect($('.startbox')!.hidden).toBe(false)
  await app.openFolder(ROOT); expect(app.projects).toEqual([ROOT]); await until(() => document.querySelectorAll('.tree .row').length > 2)
})

test('a table, a text to read and a file for another program each show in their own way', async () => {
  await begin()
  const put = (n: string, t: string) => { lane.edit(`${ROOT}\\docs\\${n}`, t); return `${ROOT}\\docs\\${n}` }, go = (p: string) => app.go({ path: p, line: 0, col: 0 })
  await go(put('현황.csv', '시스템,담당\nboard,김\nportal,이\n'))
  expect($('.anybar')!.hidden).toBe(false); expect($('.anybar')!.textContent).toContain('CSV, UTF-8'); expect($('.route')!.hidden).toBe(true); expect($('.editrow')!.hidden).toBe(true)
  expect([...document.querySelectorAll('.anyview .gline')].map(e => e.textContent)).toEqual(['1board김', '2portal이'])
  const pick = $('.anybar select') as HTMLSelectElement
  pick.value = 'plain'; pick.dispatchEvent(new Event('change')); expect($('.editrow')!.hidden).toBe(false); expect($('.anyview')!.hidden).toBe(true)
  await go(put('배포 순서.md', '# 순서\n\n- [ ] 백업\n')); expect($('.anyview h1')!.textContent).toBe('순서')
  ;($('.anyview input[type=checkbox]') as HTMLInputElement).click(); expect(app.tabs.active!.state.doc.toString()).toContain('- [x] 백업'); expect(app.tabs.active!.dirty).toBe(true)
  await go(put('공문.hwp', 'x')); expect($('.anyview')!.textContent).toContain('한글에서 열립니다'); expect([...document.querySelectorAll('.anyview button')].map(b => b.textContent)).toEqual(['연결된 프로그램으로 열기', '폴더에서 보기']); expect($('.status')!.textContent).not.toContain('UTF-8')
  for (let i = 0; i < 7; i++) await go(put(`f${i}.txt`, 'x'))
  expect($('.tabmore')!.textContent).toBe('»3'); expect(document.querySelectorAll('.tabs .tab').length).toBe(7)
  await go(lane.CONTROLLER); expect($('.anybar')!.hidden).toBe(true); expect($('.route')!.hidden).toBe(false); expect($('.rightcol')!.hidden).toBe(false)
})

test('the lower tabs change with the view of servers in front', async () => {
  await begin()
  const tabs = () => [...document.querySelectorAll('.btab')].map(t => t.textContent), press = (t: string) => [...document.querySelectorAll('.btab')].find(b => b.textContent === t)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  if ($('.bottom')!.hidden) app.bottom.show()
  expect(tabs()).toEqual(['Problems', 'Console', 'Servers', 'Terminal'])
  press('Servers'); expect(tabs()).toEqual(['Problems', 'Properties', 'Servers', 'Data Source Explorer', 'Console']); expect($('.svtools')!.hidden).toBe(false)
  press('Properties'); expect($('.btab.on')!.textContent).toBe('Properties'); expect($('.svtools')!.hidden).toBe(true)
  press('Console'); expect(tabs()).toEqual(['Problems', 'Properties', 'Servers', 'Data Source Explorer', 'Console']); expect($('.btab.on')!.textContent).toBe('Console')
  await app.go({ path: lane.CONTROLLER, line: 1, col: 0 }); await until(() => tabs().includes('Terminal')); expect(tabs()).toEqual(['Problems', 'Console', 'Servers', 'Terminal']); expect($('.btab.on')!.textContent).toBe('Console')
})

test('a click in the tree opens a file and leaves the keys there; a double click goes into the text', async () => {
  await begin(); const tree = $('.tree')!; await app.tree!.reveal(lane.CONTROLLER)
  const at = app.tree!.rows.findIndex(r => r.entry.path === lane.CONTROLLER), click = (detail: number) => tree.dispatchEvent(new MouseEvent('click', { bubbles: true, detail, clientY: at * 26 + 5 }))
  click(1); await until(() => app.tabs.active); await wait(30); expect(document.activeElement).toBe(tree)
  click(2); await until(() => document.activeElement?.classList.contains('cm-content'))
})
