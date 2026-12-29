import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { COMMAND_NAMES, shownAs } from '../src/commandnames'
import type { Command } from '../src/commands'
import { CrudPage, type CrudNeeds, type Made } from '../src/crudpage'
import { DbPage, type DbNeeds, type DbSaved } from '../src/dbpage'
import { compare, readView, sqlView } from '../src/editor'
import { FindText } from '../src/findtext'
import { HttpPage, type HttpSaved, layJson, pretty, savedEnvs } from '../src/httppage'
import { absolute, askOf, moved, requestAt, requestsOf } from '../src/httptext'
import { mapperEdit, mapperId } from '../src/mapperedit'
import { Requests } from '../src/requests'
import { classOf, fits, type Found, SearchAll } from '../src/searchall'
import type { Endpoint, HttpAsk, Query, TextHits } from '../src/types'
import { wait } from './help'

const $ = <E extends HTMLElement = HTMLElement>(s: string) => document.querySelector<E>(s)!
const $$ = (s: string) => [...document.querySelectorAll<HTMLElement>(s)]
const texts = (s: string) => $$(s).map(e => e.textContent)
const until = async (ok: () => unknown) => { for (let i = 0; i < 300; i++) { if (ok()) return; await wait(10) } throw new Error('waited in vain: ' + ok) }
const type = (e: HTMLInputElement, v: string) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })) }
const choose = (e: HTMLSelectElement, v: string) => { e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })) }
const press = (e: HTMLElement, key: string, more = {}) => e.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
const button = (t: string) => $$('button').find(b => b.textContent === t) as HTMLButtonElement
const show = async (el: HTMLElement, n: string, t: string) => readView(el, n, t)
beforeEach(() => { document.body.innerHTML = '<div id="app"></div>'; vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400) })
// jsdom has no layout, which the editor asks for.
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
afterEach(() => vi.restoreAllMocks())

const A = 'C:\\w\\a', B = 'C:\\w\\b'
const point = (url: string, method = 'GET', label = 'ShopController.list', path = `${A}\\src\\main\\java\\x\\ShopController.java`): Endpoint => ({ url, method, label, path, line: 7 })

test('search: all kinds, all projects, the path counts, one search at a time', async () => {
  let running = 0, most = 0
  const slow = async <T>(v: T) => { most = Math.max(most, ++running); await wait(2); running--; return v }
  const all = [{ name: 'ShopController.java', path: `${A}\\src\\main\\java\\com\\shop\\web\\ShopController.java`, folder: 'src\\main\\java\\com\\shop\\web' }, { name: 'list.jsp', path: `${A}\\web\\shop\\list.jsp`, folder: 'web\\shop' }]
  const other = [{ name: 'ShopUtil.java', path: `${B}\\src\\main\\java\\ShopUtil.java`, folder: 'src\\main\\java' }]
  const went = vi.fn(), opened = vi.fn(), ran = vi.fn(), line = '<select id="findShops" resultType="map">'
  const s = new SearchAll({
    host: { findFiles: (r, t) => slow((r === A ? all : other).filter(f => f.name.toLowerCase().includes(t.toLowerCase()))), endpoints: async r => r === A ? [point('/shops')] : [], findText: async r => slow({ hits: r === A ? [{ path: `${A}\\ShopMapper.xml`, line: 3, text: line, from: 0, to: 22 }] : [], files: 1, more: false }) },
    root: () => A, roots: () => [A, B], recent: () => [], commands: [{ id: 'save', name: '저장', keys: 'Ctrl+S', run: ran }], go: went,
    sessions: () => [{ name: 'shop 고치기', side: 'Claude', open: opened }], tables: () => [{ name: 'T_SHOP', side: '가게', open: opened }],
  })
  s.open()
  const input = $<HTMLInputElement>('.spal input')
  expect(document.activeElement).toBe(input); expect(input.placeholder).toBe('이름이나 URL 일부를 입력하세요')
  expect(texts('.part')).toEqual(['전체', '클래스', 'URL', 'SQL', '파일', '테이블', '세션', '명령']); expect(texts('.shint')).toEqual(['↑↓ 이동', 'Enter 열기', 'Tab 분류 바꾸기'])
  type(input, 'shop'); await until(() => s.rows.some(r => r.name === 'list.jsp'))
  expect(new Set(s.rows.map(r => r.kind))).toEqual(new Set(['class', 'url', 'sql', 'file', 'table', 'session'])); expect(most).toBe(1)
  expect(s.rows.find(r => r.name === 'ShopController')?.side).toBe('com.shop.web · a'); expect(s.rows.some(r => r.name === 'ShopUtil')).toBe(true); expect(s.rows.find(r => r.kind === 'sql')?.name).toBe('findShops')
  expect($('.scount').textContent).toBe(`${s.rows.length}개`); expect(s.at).toBe(0)
  press(input, 'Tab'); await until(() => $('.part.on').textContent === '클래스' && s.rows.length === 2)
  press(input, 'ArrowDown'); expect(s.at).toBe(1); press(input, 'ArrowUp')
  type(input, 'com.shop'); await until(() => s.rows.length === 1); press(input, 'Enter'); await until(() => went.mock.calls.length); expect(went.mock.calls[0]![0].path).toBe(all[0]!.path); expect(s.isOpen).toBe(false)
  s.open('sessions'); await wait(5); type($('.spal input'), 'SHOP'); await until(() => s.rows.length === 1); press($('.spal input'), 'Enter'); await until(() => opened.mock.calls.length)
  s.open(); type($('.spal input'), '저장'); await until(() => s.rows[0]?.kind === 'command' && !$('.scount').textContent!.includes('찾는')); press($('.spal input'), 'Enter'); await until(() => ran.mock.calls.length)
  s.open(); type($('.spal input'), 'zzzz'); await until(() => !$('.snone').hidden); expect($('.snone').textContent).toBe('맞는 항목이 없습니다. 검색어를 줄이거나 ‘전체’에서 찾아보세요.'); expect(s.rows).toEqual([] as Found[])
  button('닫기').click(); expect(s.isOpen).toBe(false)
})
test('commands: groups, both languages, what was used', async () => {
  const run = vi.fn(), commands: Command[] = ['format', 'save', 'terminal'].map(id => ({ id, name: id === 'format' ? '코드 정렬' : id, keys: '', run: () => run(id) }))
  const s = new SearchAll({ host: { findFiles: async () => [], endpoints: async () => [] }, root: () => A, recent: () => [], commands, go: vi.fn() })
  s.open('commands')
  expect(texts('.part')).toEqual(['전체', '최근', '프로젝트', '편집', '실행', '형상관리', '설정']); expect($<HTMLInputElement>('.spal input').placeholder).toBe('실행할 명령을 입력하세요'); expect(s.rows.some(r => r.label === '최근')).toBe(false)
  for (const word of ['정렬', 'Format', 'format']) { type($('.spal input'), word); await wait(5); expect(s.rows[0]?.command?.id).toBe('format') }
  press($('.spal input'), 'Enter'); await until(() => run.mock.calls.length); expect(run).toHaveBeenCalledWith('format')
  s.open('commands'); button('최근').click(); expect(s.rows.map(r => r.command!.id)).toEqual(['format']); s.hide()
  for (const [id, [group, name]] of Object.entries(COMMAND_NAMES)) { expect(['프로젝트', '편집', '실행', '형상관리', '설정'], id).toContain(group); expect(name, id).toBeTruthy() }
  expect(shownAs({ id: 'unknown', name: '새 것', keys: '', run }).name).toBe('새 것')
})
test('small rules of the search', () => {
  expect([fits('Abc.java', '', 'abc'), fits('Abcd', '', 'abc'), fits('xAbc', '', 'abc'), fits('x', 'com/abc', 'abc'), fits('x', '', 'abc')]).toEqual([0, 1, 2, 3, -1])
  expect(classOf('A.java', 'web\\src\\main\\java\\com\\x')).toEqual({ name: 'A', side: 'com.x' }); expect(classOf('a.xml', 'src')).toBeNull(); expect(classOf('package-info.java', 'src')).toBeNull()
})

test('search in files: whole words at first, scopes, colours, places kept', async () => {
  const path = `${A}\\Shop.java`, text = 'class Shop {\n  // findShops\n  int findShops = 1;\n}', asked: [string, Query][] = [], kept = vi.fn(), went = vi.fn()
  const find = async (r: string, q: Query): Promise<TextHits> => { asked.push([r, { ...q }]); return r === A && q.text === 'findShops' ? { hits: [{ path, line: 3, text: '  int findShops = 1;', from: 6, to: 15 }, { path, line: 2, text: '  // findShops', from: 5, to: 14 }], files: 1, more: false } : { hits: [], files: 0, more: false } }
  const f = new FindText({ host: { findText: find, read: async p => ({ path: p, text, encoding: 'UTF-8', bom: false, eol: '\n', readOnly: '', stamp: '1' }) as never }, root: () => A, roots: () => [A, B], unsaved: () => 0, go: went, openFiles: () => [{ path, text: 'findShops here\nfindShops2' }], keep: kept })
  f.open('findShops'); await until(() => f.rows.length === 2)
  expect(asked.map(a => a[0])).toEqual([A, B]); expect(asked[0]![1]).toMatchObject({ word: true, case: false, regex: false }); expect($('.info').textContent).toBe('1개 파일에서 2곳'); expect(texts('.fhead span')).toEqual(['일치한 내용', '파일', '줄'])
  await until(() => $('.preview .p-key')); expect($('.preview .pl.on').textContent).toBe('3  int findShops = 1;'); expect($('.preview mark').textContent).toBe('findShops'); expect($('.fline.on')).toBeTruthy()
  asked.length = 0; choose($('.fscope'), 'project'); await until(() => asked.length && !button('선택한 줄 열기').disabled); expect(asked.map(a => a[0])).toEqual([A])
  choose($('.fscope'), 'open'); await until(() => f.rows.length === 1); expect(asked.length).toBe(1)
  $$('.fbox .check input').at(1)!.click(); await until(() => f.rows.length === 2)
  choose($('.ftype'), '*.xml'); await until(() => !f.rows.length); expect($('.info').textContent).toContain('찾은 것이 없습니다'); choose($('.ftype'), ''); await until(() => f.rows.length === 2)
  button('Search 뷰에 남기기').click(); expect(kept.mock.calls[0]![0].length).toBe(2); expect(f.isOpen).toBe(false)
  f.open(); await until(() => f.rows.length === 2 && !button('선택한 줄 열기').disabled); button('선택한 줄 열기').click(); await until(() => went.mock.calls.length); expect(went.mock.calls[0]![0]).toMatchObject({ path, line: 1 })
  f.open(); type($('.fbox input'), 'other'); choose($('.fscope'), 'workspace'); await until(() => $('.info').textContent!.includes('찾은 것이')); expect(f.rows).toEqual([]); f.hide()
})

const TWO = '### one\nGET http://h/a?x=1 HTTP/1.1\nX-A: 1\n# note\n\n### two\nPOST /b\nContent-Type: text/plain\n\nline 1\n\nline 2\n'
test('requests in one text', () => {
  const [a, b] = requestsOf(TWO)
  expect(a).toMatchObject({ title: 'one', method: 'GET', url: 'http://h/a?x=1', headers: 'X-A: 1', body: '' }); expect(b).toMatchObject({ method: 'POST', url: '/b', headers: 'Content-Type: text/plain', body: 'line 1\n\nline 2' })
  expect(requestAt(TWO, 3)?.title).toBe('one'); expect(requestAt(TWO, TWO.indexOf('line 2'))?.title).toBe('two'); expect(requestAt('', 0)).toBeNull(); expect(requestAt(TWO, TWO.length)?.title).toBe('two')
  expect(askOf(b!, 'http://s:1/', false)).toMatchObject({ url: 'http://s:1/b', headers: [['Content-Type', 'text/plain']], follow: false }); expect(absolute('http://x/', 'http://s')).toBe('http://x/')
  expect(() => askOf({ ...a!, url: '/a/{id}' }, 'http://s', false)).toThrow('{id}'); expect(() => askOf({ ...a!, headers: 'no colon' }, '', false)).toThrow('이름: 값'); expect(() => askOf({ ...a!, method: 'GETT' }, '', false)).toThrow('GETT')
  expect(moved('GET http://h/a\n\nhttp://h/body\n###\nGET http://hh/a', 'http://h', 'http://dev/x')).toEqual([{ from: 4, to: 12, insert: 'http://dev/x' }])
  expect(savedEnvs({ a: { on: 'dev', all: [{ name: 'dev', url: 'http://d', more: 1 }, 3] }, b: 4 })).toEqual({ a: { on: 'dev', all: [{ name: 'dev', url: 'http://d' }] } }); expect(savedEnvs(null)).toEqual({})
})
test('HTTP: list, request at the cursor, environments, answer, history', async () => {
  let saved: HttpSaved = { base: 'http://localhost:8080', past: [] }
  const asked: HttpAsk[] = [], go = vi.fn()
  let page!: HttpPage
  const list = new Requests({ host: { endpoints: async r => r === A ? [point('/shops'), point('/shops', 'POST', 'ShopController.save')] : [] }, root: () => A, roots: () => [A, B], go, send: (e, r) => page.fill(e, r) })
  page = new HttpPage({ host: { http: async a => { asked.push(a); if (a.url.includes('bad')) throw new Error('연결하지 못했습니다'); return { status: 302, reason: 'Found', headers: [['Location', '/login'], ['Content-Type', 'application/json']], body: '{"a":1}', size: 7, ms: 3, note: '' } } }, show, root: () => A, saved: () => saved, keep: s => { saved = s }, list: list.parts })
  document.body.append(page.el); await list.load(); await until(() => $('.hedit .cm-content'))
  expect($('.hout').textContent).toBe('요청을 보내면 여기에 응답이 나옵니다.'); expect(texts('.utree .name')).toEqual(['a', 'ShopController']); expect(texts('.utree .verb')).toEqual(['GET', 'POST'])
  const { EditorView } = await import('@codemirror/view'), v = EditorView.findFromDOM($('.hedit .cm-editor'))!, doc = () => v.state.doc.toString()
  $$('.req')[1]!.click(); await until(() => doc().includes('POST')); expect(doc()).toBe('### ShopController.save\nPOST http://localhost:8080/shops\nContent-Type: application/x-www-form-urlencoded; charset=UTF-8\n')
  $$('.req')[0]!.click(); await until(() => doc().includes('GET')); $$('.req')[0]!.click(); await wait(5); expect(requestsOf(doc()).length).toBe(2)
  await page.pick('/shops', 'post'); expect(requestAt(doc(), v.state.selection.main.head)?.method).toBe('POST'); await page.pick('/new'); expect(doc()).toContain('GET http://localhost:8080/new'); await page.pick('/shops')
  $('.hbar .button').click(); await until(() => $('.hout .cm-content')); expect(asked[0]).toMatchObject({ method: 'GET', url: 'http://localhost:8080/shops', follow: false }); expect($('.hline').textContent).toContain('302 Found'); expect($('.hline').textContent).toContain('Location: /login'); expect($('.hout .cm-content').textContent).toContain('"a": 1')
  expect(texts('[role=tab]')).toEqual(['응답 본문', '헤더', '이전 요청']); button('헤더').click(); expect(texts('.gtable th')).toEqual(['이름', '값']); expect(texts('.gtable td').slice(0, 2)).toEqual(['Location', '/login']); button('이전 요청').click(); expect($('.hpast2').textContent).toBe('GEThttp://localhost:8080/shops')
  const env = $<HTMLSelectElement>('[aria-label="환경"]'); expect([...env.options].map(o => o.text)).toEqual(['local', '환경 추가·고치기…'])
  choose(env, 'more'); button('환경 추가').click(); const names = $$('.ename') as HTMLInputElement[], urls = $$('[aria-label="환경 주소"]') as HTMLInputElement[]
  names[1]!.value = 'dev'; urls[1]!.value = 'http://me:pw@dev'; button('저장').click(); expect($('.dialog .wrong').textContent).toContain('비밀번호'); urls[1]!.value = 'http://dev:90/'; button('저장').click(); expect(Object.values(saved.envs!)[0]!.all[1]).toEqual({ name: 'dev', url: 'http://dev:90' })
  choose(env, 'e:dev'); expect(doc()).toContain('GET http://dev:90/shops'); expect(doc()).not.toContain('localhost'); await page.send(); expect(asked[1]!.url).toBe('http://dev:90/shops'); expect(saved.envs).toBeTruthy()
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'POST /bad\nAuthorization: abc\nX-A: 1\n\nq=1' } }); await page.send(); expect($('.hline').className).toContain('red'); expect($('.hline').textContent).toContain('연결하지')
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'POST /ok\nAuthorization: abc\nX-A: 1\n\npassword=q' } }); await page.send(); expect(asked.at(-1)).toMatchObject({ body: 'password=q' }); expect(saved.past[0]).toEqual({ method: 'POST', url: 'http://dev:90/ok', headers: 'X-A: 1', body: '' })
  page.dispose()
})

/** The program that talks to a database, as far as the page needs it. */
function db(said: string[]) {
  const tables = [{ schema: 'PUBLIC', name: 'T_SHOP', view: false, note: '가게' }, { schema: 'PUBLIC', name: 'T_USER', view: false, note: '' }, { schema: 'PUBLIC', name: 'V_SHOP', view: true, note: '' }]
  return {
    drivers: async () => ['C:\\m2\\hsqldb.jar'],
    start: async (hear: (s: string) => void) => ({
      send: async (raw: string) => {
        const q = JSON.parse(raw) as { id: number; method: string; params: { sql?: string; table?: string; password?: string } }
        said.push(q.method + (q.params.sql ? ' ' + q.params.sql : ''))
        const made: Record<string, unknown> = { connect: { product: 'HSQLDB' }, tables, columns: [{ name: 'SHOP_ID', type: 'VARCHAR', jdbc: 12, size: 16, scale: 0, must: true, key: true, note: '' }], ddl: { text: `CREATE TABLE ${q.params.table} (\n);`, note: '만든 문장' }, explain: { table: true, columns: [{ name: 'PLAN', type: '', number: false }], rows: [['scan']], more: false, updated: -1, ms: 1 }, run: { table: true, columns: [{ name: 'SHOP_ID', type: '', number: false }], rows: [['1'], [null]], more: false, updated: -1, ms: 1 } }
        setTimeout(() => hear(JSON.stringify(q.params.password === 'bad' ? { jsonrpc: '2.0', id: q.id, error: { code: 1, message: '거절' } } : { jsonrpc: '2.0', id: q.id, result: made[q.method] ?? null })))
      }, stop: async () => { said.push('stop') },
    }),
  } as unknown as DbNeeds['host']['db']
}
test('database: connect, tree, run, plan, definition, mapper, code', async () => {
  let saved: DbSaved[] = [], xml = '<mapper namespace="a">\n  <select id="old">select 1</select>\n</mapper>\n'
  const said: string[] = [], crud = vi.fn(), ask = vi.fn(async () => false), insert = vi.fn(async (_p: string, at: number, t: string) => { xml = xml.slice(0, at) + t + xml.slice(at) })
  const page = new DbPage({ host: { db: db(said) }, root: () => A, maven: () => '', saved: () => saved, keep: a => { saved = a }, hints: async () => [], sql: async (el, t, n, r) => sqlView(el, t, n, r), show, pickFile: async () => '', ask, tell: vi.fn(), crud, mapper: { files: async () => [`${A}\\ShopMapper.xml`], read: async () => xml, insert } })
  document.body.append(page.el); await until(() => $('.dbsql .cm-content'))
  expect($('.dbleft').textContent).toContain('연결 추가'); expect(texts('.dbbar .button')).toEqual(['실행', '실행 계획', '매퍼 XML로 보내기']); expect(texts('[role=tab]')).toEqual(['조회 결과', '테이블 정의']); expect($$('.dbt').length).toBe(0)
  await page.put('select * from t_shop', 'run'); expect(said).toEqual([]); expect($('.dbinfo').textContent).toContain('연결'); await page.pick('t_shop')
  const f = (l: string) => $<HTMLInputElement>(`[aria-label="${l}"]`)
  button('연결 추가').click(); await until(() => f('드라이버').value); f('이름').value = '개발'; f('주소').value = 'jdbc:x://h/d?password=zz'; button('저장만').click(); expect(saved).toEqual([]); f('주소').value = 'jdbc:hsqldb:mem:a'; f('사용자').value = 'SA'; button('저장만').click()
  expect(saved).toEqual([{ url: 'jdbc:hsqldb:mem:a', user: 'SA', jar: 'C:\\m2\\hsqldb.jar', name: '개발' }]); expect($('.dbc .name').textContent).toBe('개발')
  $('.dbc').click(); f('비밀번호').value = 'bad'; button('연결').click(); await until(() => $('.dblogin .wrong').textContent!.includes('거절')); f('비밀번호').value = 'topsecret'; button('연결').click(); await until(() => $('.dbt.on')); expect($('.dbt.on .name').textContent).toBe('T_SHOP')
  expect(JSON.stringify(saved)).not.toContain('topsecret'); expect(texts('.crow.d1 .name')).toEqual(['Tables', 'Views']); await until(() => $('.ctype')); expect($('.ctype').textContent).toBe('VARCHAR(16), 기본 키')
  $$('.crow.d1')[0]!.click(); expect(texts('.dbt .name')).toEqual(['V_SHOP']); await page.pick('PUBLIC.T_USER'); expect($('.dbt.on .name').textContent).toBe('T_USER'); await page.pick('nope'); expect($('.dbinfo').className).toContain('red'); await page.pick('T_SHOP')
  await page.put('select 2 from t_shop', 'plan'); expect(said.at(-1)).toBe('explain select 2 from t_shop'); expect($('.dbinfo').textContent).toContain('실행하지 않았습니다'); await page.put('select 3', ''); expect(said.at(-1)).toContain('explain')
  await page.run(); expect(said.at(-1)).toBe('run select 3'); expect($('.gline.first')).toBeTruthy(); expect($('.gline .null').textContent).toBe('NULL')
  for (const s of ['delete from t_shop', 'explain analyze delete from t_shop']) { await page.put(s, 'run'); expect(said.at(-1)).toBe('run select 3') } expect(ask).toHaveBeenCalledTimes(2)
  button('테이블 정의').click(); await until(() => $('.dbddl .cm-content')); expect($('.dbddl').textContent).toContain('CREATE TABLE T_SHOP')
  await page.put('select * from t_shop where a < 1', ''); button('매퍼 XML로 보내기').click(); await until(() => $('.dialog input')); expect($<HTMLInputElement>('.dialog input').value).toBe('selectTShopList'); button('넣기').click(); await until(() => insert.mock.calls.length); expect(xml).toContain('<select id="selectTShopList" resultType="map">\n    <![CDATA[\n')
  button('이 테이블로 코드 만들기').click(); expect(crud.mock.calls[0]![0].name).toBe('T_SHOP'); expect(crud.mock.calls[0]![2].length).toBe(2); expect(page.names().map(n => n.name)).toEqual(['T_SHOP', 'T_USER', 'V_SHOP'])
  const n = said.filter(s => s === 'tables').length; button('새로 고침').click(); await until(() => said.filter(s => s === 'tables').length === n + 1); page.dispose(); expect(said.at(-1)).toBe('stop')
})
test('a statement for a mapper', () => {
  const x = '<mapper>\n  <select id="a.b"/>\n</mapper>\n', e = mapperEdit(x, 'update t set a = 1;', 'edit'), now = x.slice(0, e.at) + e.insert + x.slice(e.at)
  expect(now).toBe('<mapper>\n  <select id="a.b"/>\n\n  <update id="edit">\n    update t set a = 1\n  </update>\n</mapper>\n'); expect(now.split('\n')[e.line - 1]).toContain('id="edit"')
  const one = mapperEdit('<sqlMap></sqlMap>', 'select 1', 'q'); expect(one.at).toBe(8); expect(('<sqlMap>' + one.insert).split('\n')[one.line - 1]).toContain('id="q" resultClass')
  expect(() => mapperEdit(x, 'select 1', 'a.b')).toThrow('이미'); expect(() => mapperEdit(x, 'select 1', 'a-b')).not.toThrow(); expect(() => mapperEdit('<x/>', 'select 1', 'q')).toThrow('매퍼'); expect(mapperId('insert into S.T_BOARD_MASTER (a) values (1)')).toBe('insertTBoardMaster')
})

function crud(more: Partial<CrudNeeds> = {}) {
  const calls: Record<string, unknown>[] = [], write = vi.fn(async (f: Made[]) => f.length), close = vi.fn()
  const need: CrudNeeds = {
    ask: (async (m: string, p: { table: string; entity: string }) => {
      calls.push({ m, ...structuredClone(p) })
      if (m === 'crudPlan') return { table: p.table, note: '', pack: 'com.x', entity: p.table === 'T_USER' ? 'User' : 'Shop', style: 'MYBATIS', encoding: 'UTF-8', styles: [{ id: 'MYBATIS', label: 'Spring, MyBatis, JSP' }, { id: 'JPA', label: 'Spring, JPA, REST' }, { id: 'EGOV', label: '전자정부프레임워크', why: '없음' }], inputs: [{ id: 'text', label: '한 줄 입력' }], fields: [{ column: p.table + '_ID', type: 'VARCHAR(16)', key: true, java: 'id', label: '번호', input: 'text', required: true }] }
      return p.entity === 'bad' ? { problems: ['클래스 이름이 틀렸습니다'], notes: [], files: [] } : { problems: [], notes: [], files: [{ path: `src/${p.entity}.java`, note: 'SQL 6개', text: `class ${p.entity} {}`, exists: false }, { path: 'src/Old.java', note: '', text: 'new', exists: true }] }
    }) as CrudNeeds['ask'], root: () => A, show, write, tell: vi.fn(), tables: [{ name: 'T_SHOP', schema: '', origin: '' }, { name: 'T_USER', schema: '', origin: '' }], close, ...more,
  }
  const page = new CrudPage(need, { name: 'T_SHOP', schema: '', origin: '' })
  document.body.append(page.el)
  return { page, calls, write, close }
}
const box = (l: string) => $<HTMLInputElement>(`[aria-label="${l}"]`)
test('code for a table: steps, choices, what is written', async () => {
  const { page, calls, write, close } = crud()
  await until(() => $('.gcols')); await until(() => calls.length === 2)
  expect($('.cgen h1').textContent).toBe('T_SHOP 테이블로 코드 만들기'); expect($('.cgen header p').textContent).toBe('파일을 쓰기 전에 만들어질 코드를 모두 확인할 수 있습니다.'); expect(texts('.gcols th')).toEqual(['컬럼', 'Java 필드', '화면 이름', '입력 방식', '필수'])
  const shown = () => $$('.gfoot button').filter(b => !b.hidden).map(b => b.textContent); expect(shown()).toEqual(['< Back', 'Next >', 'Cancel']); expect(button('< Back').disabled).toBe(true)
  expect(calls[1]).toMatchObject({ paging: true, search: true }); expect($<HTMLOptionElement>('[aria-label="코드 형식"] option:last-child').disabled).toBe(true)
  type(box('패키지'), 'com.y'); box('페이지 이동 포함').click(); await until(() => calls.at(-1)!.pack === 'com.y'); expect(calls.at(-1)!.paging).toBe(false)
  choose($('[aria-label="테이블"]'), '1'); await until(() => $('.cgen h1').textContent!.startsWith('T_USER')); expect($('.gcols').textContent).toContain('T_USER_ID'); await until(() => calls.at(-1)!.entity === 'User')
  type(box('클래스 이름'), 'bad'); await until(() => $('.csays .red')); button('3. 코드 미리 보기').click(); expect(button('Finish').disabled).toBe(true); button('1. 테이블과 컬럼').click(); type(box('클래스 이름'), 'Shop'); await until(() => !$('.csays .red'))
  button('Next >').click(); expect(texts('.gfile .name')).toEqual(['Shop.java', 'Old.java']); expect($('.gfile .side').textContent).toBe('SQL 6개'); expect([...$<HTMLSelectElement>('[aria-label="같은 파일이 있으면"]').options].map(o => o.text)).toEqual(['건너뛰기']); expect(box('Old.java 만들기').checked).toBe(false)
  button('Next >').click(); expect(shown()).toEqual(['< Back', 'Finish', 'Cancel']); await until(() => $('.cright .cm-content')?.textContent === 'class Shop {}'); expect($('.gform').textContent).toContain('새 파일이며 기존 코드는 바꾸지 않습니다.')
  button('Cancel').click(); expect(write).not.toHaveBeenCalled(); expect(close).toHaveBeenCalledTimes(1)
  button('Finish').click(); await until(() => close.mock.calls.length === 2); expect(write.mock.calls[0]![0].map(f => f.path)).toEqual(['src/Shop.java']); page.dispose()
})
test('files that are there already: compared first, replaced only when wanted', async () => {
  const replace = vi.fn(async (f: unknown[]) => f.length), { page, write, close } = crud({ read: async () => 'old', compare: async (el, p, a, b) => compare(el, p, a, b), replace })
  await until(() => $('.gcols')); await until(() => button('Next >') && $('.gfoot .side').textContent); button('2. 만들 파일').click()
  expect([...$<HTMLSelectElement>('[aria-label="같은 파일이 있으면"]').options].map(o => o.text)).toEqual(['비교 화면 열기', '건너뛰기', '덮어쓰기'])
  box('Shop.java 만들기').click(); button('Next >').click(); button('Finish').click(); await until(() => $('.golds')); expect(write).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled(); expect(box('Old.java 바꾸기').checked).toBe(false); expect(button('Finish').disabled).toBe(true)
  box('Old.java 바꾸기').click(); button('Finish').click(); await until(() => close.mock.calls.length); expect(replace.mock.calls[0]![0]).toEqual([{ path: `${A}\\src\\Old.java`, text: 'new' }]); expect(write).not.toHaveBeenCalled(); page.dispose()
})

test('JSON keeps every value as it came', () => {
  const raw = '{"id":12345678901234567890,"price":1.10,"big":1e400,"a":1,"a":2,"s":"x, \\"y\\": [1]\\u0041","e":{},"l":[ ],"n":[1,{"b":null}]}'
  expect(layJson(raw)).toBe('{\n  "id": 12345678901234567890,\n  "price": 1.10,\n  "big": 1e400,\n  "a": 1,\n  "a": 2,\n  "s": "x, \\"y\\": [1]\\u0041",\n  "e": {},\n  "l": [],\n  "n": [\n    1,\n    {\n      "b": null\n    }\n  ]\n}')
  expect(pretty('{"a":', 'application/json').text).toBe('{"a":'); expect(pretty('-1.50', 'application/json').text).toBe('-1.50')
  const long = `{"a":"${'x'.repeat(4_000_000)}\\n"}`; expect(pretty(long, 'application/json').text.length).toBe(long.length + 5)
})
test('the body of a GET is sent, not dropped', () => { expect(askOf(requestsOf('GET /a\n\n{"q":1}')[0]!, 'http://s', false)).toMatchObject({ method: 'GET', body: '{"q":1}' }) })
test('an address of the list has the context path of its server', async () => {
  let served = 'http://localhost:8081/shop'
  const page = new HttpPage({ host: { http: async () => { throw new Error('x') } }, show, root: () => A, saved: () => ({ base: 'http://localhost:8080', past: [] }), keep: () => undefined, served: p => p.startsWith(A) ? served : '', list: [] })
  document.body.append(page.el); await until(() => $('.hedit .cm-content')); const { EditorView } = await import('@codemirror/view'), doc = () => EditorView.findFromDOM($('.hedit .cm-editor'))!.state.doc.toString()
  await page.fill({ ...point('/shops'), path: A + '\\S.java' }, A); expect(doc()).toContain('GET http://localhost:8081/shop/shops'); served = ''; await page.fill({ ...point('/more'), path: A + '\\S.java' }, A); expect(doc()).toContain('GET http://localhost:8080/more'); page.dispose()
})
test('database: a change behind a query is asked for, and the list of names goes', async () => {
  const said: string[] = [], ask = vi.fn(async () => false), saved: DbSaved[] = [{ url: 'jdbc:hsqldb:mem:a', user: 'SA', jar: 'C:\\m2\\hsqldb.jar' }]
  const page = new DbPage({ host: { db: db(said) }, root: () => A, maven: () => '', saved: () => saved, keep: () => undefined, hints: async () => [], sql: async (el, t, n, r) => sqlView(el, t, n, r), show, pickFile: async () => '', ask, tell: vi.fn() })
  document.body.append(page.el); await until(() => $('.dbsql .cm-content')); $('.dbc').click(); button('연결').click(); await until(() => $('.dbt'))
  const { EditorView } = await import('@codemirror/view'), { startCompletion, completionStatus } = await import('@codemirror/autocomplete'), v = EditorView.findFromDOM($('.dbsql .cm-editor'))!, all = 'select * from t_shop; delete from t_shop'
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: all }, selection: { anchor: 0, head: all.length } }); await page.run(); expect(ask).toHaveBeenCalledTimes(1); expect(said.some(s => s.startsWith('run'))).toBe(false)
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'sel' }, selection: { anchor: 3 } }); startCompletion(v); await until(() => completionStatus(v.state) === 'active'); void page.run(); expect(completionStatus(v.state)).toBe(null); page.dispose()
})
test('no two style sheets give one name to different things', async () => {
  const fs = await import(/* @vite-ignore */ 'node:' + 'fs'), css = Object.fromEntries((fs.readdirSync('src', { recursive: true }) as string[]).filter(f => f.endsWith('.css')).map(f => [f, fs.readFileSync('src/' + f, 'utf8') as string])), of = new Map<string, Map<string, string>>()
  for (const [file, text] of Object.entries(css)) for (const m of text.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const s of m[1]!.split(',').map(s => s.trim())) if (/^\.[\w-]+$/.test(s)) for (const p of m[2]!.split(';').map(p => p.split(':')[0]!.trim()).filter(Boolean)) {
    const at = of.get(s) ?? of.set(s, new Map()).get(s)!, was = at.get(p)
    expect(!was || was === file, `${s} { ${p} } in ${was} and ${file}`).toBe(true); at.set(p, file)
  }
  expect(of.size).toBeGreaterThan(100)
})
