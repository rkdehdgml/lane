import { checkMapper, columnsOf } from '../src/mappercheck'
import { daoMethod, daoSpace, fixTitle, parameters, wantedIn, withMethod, withSelect } from '../src/makemethod'
import { Text } from '@codemirror/state'
import { heads, lastOf, setters } from '../src/above'
import { barsOf } from '../src/lens'
import { changesOf, editOf, fine, nameKind } from '../src/refactor'
import { holds, readStatement, statementsOf } from '../src/mappersql'
import { stops } from '../src/routeline'
import { valuesIn } from '../src/debugview'
import { badCondition, type Break, Debug } from '../src/debug'
import { codeLine } from '../src/breaks'
import { kindOf, noText, rowsOf, waysOf } from '../src/anyfile'
import { describe, expect, test, vi } from 'vitest'
import { browserKey, matches } from '../src/keys'
import { History } from '../src/history'
import { Calm, Latest, OLD } from '../src/latest'
import { base, below, ext, folder, inside, same } from '../src/paths'
import { DoubleShift } from '../src/shift'
import { Store } from '../src/store'
import { Tree } from '../src/tree'
import type { Entry } from '../src/types'
import { later, wait } from './help'

describe('double shift', () => {
  // 'S' = Shift, any other letter that key; '+' down, '-' up, then the time.
  const play = (s: string) => {
    const d = new DoubleShift()
    return s.split(' ').map(x => {
      const [, k, dir, t] = /^(\w+)([+-])(\d+)$/.exec(x)!
      return d.feed({ type: dir === '+' ? 'keydown' : 'keyup', key: k === 'S' ? 'Shift' : k!, code: k === 'S' ? 'ShiftLeft' : k === 'R' ? 'ShiftRight' : 'Key' + k, repeat: false, timeStamp: Number(t), ctrlKey: k === 'Ctrl', altKey: false, metaKey: false })
    })
  }
  test('two taps fire once, when the second is let go', () => {
    expect(play('S+0 S-80 S+200 S-280')).toEqual([false, false, false, true])
    expect(play('S+0 S-80 S+200 S-280 S+400 S-480').filter(Boolean)).toHaveLength(1)
  })
  test.each([
    ['capitals', 'S+0 A+40 A-80 S-100 S+150 B+180 B-200 S-220'], ['shift, then a capital', 'S+0 S-60 S+150 A+200 S-240 A-260'], ['letter between', 'S+0 S-60 A+90 A-120 S+150 S-200'],
    ['too slow', 'S+0 S-60 S+500 S-560'], ['long press', 'S+0 S-60 S+150 S-900'], ['both keys', 'S+0 R+20 S-60 R-80'], ['left then right', 'S+0 S-60 R+120 R-180'], ['with Ctrl', 'Ctrl+0 S+20 S-60 Ctrl-70 S+100 S-150'],
  ])('%s: nothing', (_n, s) => expect(play(s)).not.toContain(true))
})

test('keys go by place, so they work with Hangul on', () => {
  const e = { code: 'KeyS', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false }
  expect(matches('Ctrl+S', e)).toBe(true)
  expect(matches('Ctrl+Shift+S', e)).toBe(false)
  expect(matches('Ctrl+Alt+Left', { ...e, code: 'ArrowLeft', altKey: true })).toBe(true)
  expect(browserKey({ ...e, code: 'F5', ctrlKey: false })).toBe(true)
})

test('paths', () => {
  expect(same('C:\\A\\b.java', '\\\\?\\c:/a/B.java')).toBe(true)
  expect([base('C:\\a\\b.JSP'), ext('C:\\a.b\\c.JSP'), ext('C:\\a.b\\c'), base('C:\\a\\')]).toEqual(['b.JSP', 'jsp', '', 'a'])
  expect([folder('C:\\a\\b'), folder('C:\\a'), folder('/x'), folder('C:\\a\\b\\')]).toEqual(['C:\\a', 'C:\\', '/', 'C:\\a'])
  expect([inside('C:\\a', 'C:\\ab'), inside('C:\\', 'C:\\ab'), inside('C:\\a', 'c:\\A\\x')]).toEqual([false, true, true])
  expect([below('C:\\a', 'C:\\a\\b\\c'), below('C:\\', 'C:\\b'), below('C:\\a', 'D:\\x')]).toEqual(['b\\c', 'b', 'D:\\x'])
})

describe('answers out of order', () => {
  test('only the newest counts, for errors too', async () => {
    const l = new Latest(), a = later<number>(), b = later<number>()
    const one = l.run(() => a.promise), two = l.run(() => b.promise)
    b.done(2); a.fail('old')
    expect(await two).toBe(2)
    expect(await one).toBe(OLD)
  })
  test('calm never runs twice at once and does the last call', async () => {
    const gate = later<void>(), job = vi.fn(() => gate.promise), c = new Calm(0, job)
    c.poke(); await wait(5); c.poke(); await wait(5); c.poke(); await wait(5)
    expect(job).toHaveBeenCalledTimes(1)
    gate.done(); await wait(10)
    expect(job).toHaveBeenCalledTimes(2)
  })
})

test('history: back, forward, near places, dropped files', () => {
  const h = new History(), p = (path: string, line: number) => ({ path, line, col: 0 })
  h.visit(p('a', 1)); h.visit(p('a', 5)); h.visit(p('b', 1)); h.follow(p('b', 40)); h.visit(p('c', 1))
  expect(h.go(-1)).toMatchObject({ path: 'b', line: 40 })
  expect(h.go(-1)).toMatchObject({ path: 'a', line: 5 })
  expect(h.canGo(-1)).toBe(false)
  expect(h.go(-1)).toBeUndefined()
  expect(h.go(1)).toMatchObject({ path: 'b' })
  h.drop('b')
  expect(h.go(1)).toMatchObject({ path: 'c' })
  expect(h.go(-1)).toMatchObject({ path: 'a' })
  h.visit(p('d', 1))
  expect(h.canGo(1)).toBe(false)
})

test('store: broken content starts fresh, recent lists stay short', () => {
  const box = (v: string | null) => ({ v, getItem() { return this.v }, setItem(_: string, x: string) { this.v = x } })
  expect(new Store(box('{oops')).now.theme).toBe('system')
  expect(new Store(box('null')).now.folders).toEqual([])
  expect(new Store(box('{"folders":[1,"C:\\\\a"],"files":[{"path":1}],"left":"x"}')).now).toMatchObject({ folders: ['C:\\a'], files: [], left: 300 })
  const b = box(null), s = new Store(b)
  for (let i = 0; i < 15; i++) s.addFolder('C:\\' + i)
  s.addFolder('c:\\7')
  expect(s.now.folders).toHaveLength(10)
  expect(new Store(b).now.folders[0]).toBe('c:\\7')
  expect(s.now.folders.filter(f => same(f, 'C:\\7'))).toHaveLength(1)
  const full = new Store({ getItem: () => null, setItem: () => { throw new Error('full') } })
  expect(() => full.addFolder('x')).not.toThrow()
})

describe('tree', () => {
  const make = () => {
    const dirs: Record<string, string[]> = { 'C:\\p': ['src/', 'docs/', 'pom.xml'], 'C:\\p\\src': ['main/'], 'C:\\p\\src\\main': ['A.java', 'B.java'], 'C:\\p\\docs': [] }
    const list = vi.fn(async (dir: string): Promise<Entry[]> => { const d = dirs[dir]; if (!d) throw '폴더가 없습니다'; return d.map(n => ({ name: n.replace('/', ''), path: dir + '\\' + n.replace('/', ''), dir: n.endsWith('/') })) })
    const t = new Tree([{ name: 'p', path: 'C:\\p', dir: true }], list, () => undefined)
    return { dirs, list, t, names: () => t.rows.map(r => r.entry.name) }
  }
  test('reads folder by folder; a lone folder opens as well', async () => {
    const { t, list, names } = make()
    await t.open(t.roots[0]!)
    expect(names()).toEqual(['p', 'src', 'docs', 'pom.xml'])
    expect(list).toHaveBeenCalledTimes(1)
    await t.open(t.rows[1]!)
    expect(names()).toEqual(['p', 'src', 'main', 'A.java', 'B.java', 'docs', 'pom.xml'])
  })
  test('keys', async () => {
    const { t } = make()
    await t.open(t.roots[0]!)
    t.move(1); await t.right(); t.right(); expect(t.picked!.entry.name).toBe('main')
    t.left(); t.left(); expect(t.picked!.entry.name).toBe('src')
    t.move(-99); expect(t.picked).toBe(t.roots[0])
    t.move(99); expect(t.picked!.entry.name).toBe('pom.xml')
    expect(t.type('do')).toBe(true); expect(t.picked!.entry.name).toBe('docs')
  })
  test('reveal opens the way down', async () => {
    const { t } = make()
    expect(await t.reveal('c:\\p\\src\\main\\b.java')).toBe(true)
    expect(t.picked!.entry.name).toBe('B.java')
    expect(await t.reveal('C:\\p\\src\\none')).toBe(false)
    expect(await t.reveal('D:\\x')).toBe(false)
  })
  test('several projects stand below each other; closing one leaves the rest', async () => {
    const { t, dirs, names } = make()
    dirs['D:\\q'] = ['x.py']; dirs['C:\\p\\docs'] = ['a.md']
    await t.open(t.roots[0]!); await t.add({ name: 'q', path: 'D:\\q', dir: true })
    expect(names()).toEqual(['p', 'src', 'docs', 'pom.xml', 'q', 'x.py']); expect(t.picked!.entry.name).toBe('q')
    await t.add({ name: 'q', path: 'd:\\Q', dir: true }); expect(t.roots.length).toBe(2)
    // A project inside another one: its own row is the one shown.
    await t.add({ name: 'docs', path: 'C:\\p\\docs', dir: true })
    expect(await t.reveal('C:\\p\\docs\\a.md')).toBe(true); expect(t.picked!.depth).toBe(1); expect(t.picked!.parent).toBe(t.roots[2])
    t.drop('C:\\p\\docs'); t.drop('C:\\p'); expect(names()).toEqual(['q', 'x.py']); expect(t.picked).toBe(t.roots[0])
    t.drop('D:\\q'); expect(t.picked).toBeNull(); expect(t.rows).toEqual([])
  })
  test('refresh keeps what is open and moves the selection off a deleted row', async () => {
    const { t, dirs, names } = make()
    await t.reveal('C:\\p\\src\\main\\B.java')
    dirs['C:\\p\\src\\main'] = ['A.java', 'C.java']
    await t.refresh()
    expect(names()).toContain('C.java')
    expect(t.picked!.entry.name).toBe('main')
  })
  test('an unreadable folder says so and can be tried again', async () => {
    const { t, dirs } = make()
    await t.open(t.roots[0]!)
    const docs = t.rows[2]!, was = dirs['C:\\p\\docs']!
    delete dirs['C:\\p\\docs']
    await t.open(docs)
    expect(docs).toMatchObject({ open: false, error: '폴더가 없습니다' })
    dirs['C:\\p\\docs'] = was
    await t.open(docs)
    expect(docs).toMatchObject({ open: true, error: '' })
  })
})

describe('any file', () => {
  test('a table in text, with quotes, line breaks and other separators', () => {
    expect(rowsOf('부서,건수\r\n"총무, 1과",3\r\n"말 ""인용"" 끝","두\n줄"\r\n')).toEqual([['부서', '건수'], ['총무, 1과', '3'], ['말 "인용" 끝', '두\n줄']])
    expect(rowsOf('a;b;c,d\n1;2;3')).toEqual([['a', 'b', 'c,d'], ['1', '2', '3']])
    expect(rowsOf('a\tb\n\n1\t')).toEqual([['a', 'b'], ['1', '']])
    expect(rowsOf('')).toEqual([])
  })
  test('the ways to open a file, the usual first', () => {
    expect(waysOf('a.csv')).toEqual(['table', 'plain']); expect(waysOf('순서.md')).toEqual(['preview', 'plain']); expect(waysOf('x.PNG')).toEqual(['image', 'other']); expect(waysOf('a.ts')).toEqual(['code', 'plain', 'other'])
    expect(waysOf('공문.hwp')[0]).toBe('outside'); expect(waysOf('data.bin', true)[0]).toBe('outside'); expect(waysOf('.env')[0]).toBe('code')
    expect([noText('a.hwp'), noText('a.png'), noText('a.svg'), noText('a.csv')]).toEqual([true, true, false, false]); expect(kindOf('a.jpg')).toBe('JPEG 이미지')
  })
})

test('the values of the names in a line', () => {
  const v = (name: string, value: string) => ({ name, value, variablesReference: 0 }), all = [v('this', 'A'), v('search', 'B@1'), v('n', '3'), v('findBoards', 'x'), v('page', '1')]
  expect(valuesIn('  return boardMapper.findBoards(search, "page"); // n', all)).toBe('search: B@1')
  expect(valuesIn('int m = n + o.page;', all)).toBe('n: 3')
})

describe('SQL of a mapper', () => {
  const xml = `<mapper namespace="a.BoardMapper">
  <sql id="cols">ID, NAME</sql>
  <!-- <select id="old">x</select> -->
  <select id="find" resultType="x">
    SELECT <include refid="cols"/> FROM BOARD
    <where>
      <if test="name != null and name != ''">AND NAME = #{name}</if>
      <if test="ids != null and ids.size() > 0">AND ID IN <foreach collection="ids" item="i" open="(" separator="," close=")">#{i}</foreach></if>
      <choose><when test="kind == 'A'">AND K = 1</when><otherwise>AND K &lt; 2</otherwise></choose>
    </where>
    ORDER BY \${sort}
  </select>
  <update id="put">UPDATE BOARD <set><if test="name != null">NAME = #{name, jdbcType=VARCHAR},</if></set> WHERE ID = #{id}</update>
</mapper>`
  test('its statements, without those in comments', () => expect(statementsOf(xml).map(s => [s.name, s.line, s.kind])).toEqual([['a.BoardMapper.find', 4, 'select'], ['a.BoardMapper.put', 13, 'update']]))
  test('the values asked for and the SQL made of them', () => {
    const [f, p] = statementsOf(xml), r = readStatement(xml, f!), flat = (s: string) => s.replace(/\s+/g, ' ')
    expect(r.names).toEqual(['name', 'ids', 'kind', 'sort'])
    expect(flat(r.sql({ name: "o'x", ids: '1, 2', kind: 'A', sort: 'ID' }))).toBe("SELECT ID, NAME FROM BOARD WHERE NAME = 'o''x' AND ID IN (1,2) AND K = 1 ORDER BY ID")
    expect(flat(r.sql({ sort: 'ID' }))).toBe('SELECT ID, NAME FROM BOARD WHERE K < 2 ORDER BY ID')
    expect(flat(readStatement(xml, p!).sql({ name: '007', id: '3' }))).toBe("UPDATE BOARD SET NAME = '007' WHERE ID = 3")
  })
  test('conditions', () => {
    const v = { a: '1', b: '', c: 'Y' }
    expect(['a == 1', 'b == null', "c == 'Y'.toString()", '!(a > 2)', 'a gte 1 and (b != null or c eq "Y")', 'odd@call(x)'].map(t => holds(t, v))).toEqual([true, true, true, true, true, true])
    expect(['a != null and b != null', 'a > 1', 'b', 'not (a == 1)'].map(t => holds(t, v))).toEqual([false, false, false, false])
  })
  test('the line of a request joins a mapper with its statement', () => {
    const s = (kind: string, label: string) => ({ kind, label, path: 'p', line: 1 })
    expect(stops([s('url', '/a'), s('controller', 'C.x'), s('service', 'S.x'), s('mapper', 'M.x'), s('sql', 'M.x'), s('table', 'A, B'), s('view', 'a.jsp')]).map(x => x.label)).toEqual(['/a', 'Controller', 'Service', 'Mapper', 'A', 'a.jsp'])
  })
})

describe('what a new name changes', () => {
  const r = (line: number, a: number, b: number) => ({ start: { line, character: a }, end: { line, character: b } }), uri = (n: string) => `file:///c%3A/p/${n}`, P = (n: string) => `C:\\p\\${n}`
  const texts = new Map([['Board.java', ['String name;', 'String getName() {']], ['C.java', ['b.getName();']], ['m.xml', ['<result property="name"/>']], ['README.md', ['the name here']]].map(([n, t]) => [P(n as string).toLowerCase(), t as string[]]))
  const java = { documentChanges: [{ textDocument: { uri: uri('Board.java'), version: null }, edits: [{ range: r(0, 7, 11), newText: 'title' }, { range: r(1, 7, 14), newText: 'getTitle' }] }, { textDocument: { uri: uri('C.java'), version: null }, edits: [{ range: r(0, 2, 9), newText: 'getTitle' }] }] }
  const spot = (n: string, line: number, col: number) => ({ path: P(n), line, col }), found = { java, plan: { edits: [{ from: spot('m.xml', 1, 18), to: spot('m.xml', 1, 22), text: 'title', what: 'resultMap property' }], doubts: [] }, words: [spot('README.md', 1, 4)] }
  const of = (together: boolean) => changesOf(found as never, 'name', 'title', P('Board.java'), together, texts)
  test('each file says what changes; words in documents need a look', () => {
    expect(of(true).map(c => [c.path.split('\\').at(-1), c.kind, c.what])).toEqual([['Board.java', 'java', '선언, getter'], ['C.java', 'java', '참조 1곳'], ['m.xml', 'more', 'resultMap property 1곳'], ['README.md', 'doubt', '문서의 단어 1곳, 확인 필요']])
    expect(of(false).map(c => [c.path.split('\\').at(-1), c.edits.length])).toEqual([['Board.java', 1], ['README.md', 1]])
  })
  test('one edit over the whole file is told apart word by word', () => {
    const t = ['class Notice {\r', '  Notice a = new Notice();\r', '}'], e = { range: { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } }, newText: 'class Memo {\n  Memo a = new Memo();\n}' }
    expect(fine([e], t).map(x => [x.range.start.line, x.range.start.character, x.range.end.character, x.newText])).toEqual([[0, 6, 12, 'Memo'], [1, 2, 8, 'Memo'], [1, 17, 23, 'Memo']])
    const more = { ...e, newText: 'import x;\n' + e.newText }; expect(fine([more], t)).toEqual([more])
  })
  test('only the files taken are in the edit', () => {
    const e = editOf(java as never, of(true).filter(c => c.kind !== 'java' || c.path.endsWith('Board.java')))
    expect(e.documentChanges!.map(s => 'edits' in s ? [decodeURIComponent(s.textDocument.uri).split('/').at(-1), s.edits.length] : [])).toEqual([['m.xml', 1], ['README.md', 1], ['Board.java', 2]])
  })
  test('what kind of thing has a name', () => { const s = (name: string, kind: number, l: number, children: never[] = []) => ({ name, kind, range: r(l, 0, 9), selectionRange: r(l, 2, 6), children }); expect([nameKind([s('A', 5, 0, [s('f', 8, 1) as never])], 1, 3), nameKind([s('A', 5, 0)], 0, 2), nameKind([], 1, 1)]).toEqual(['필드', '클래스', '']) })
})

describe('beside the code', () => {
  test('setters whose parameter is to be named', () => {
    const t = Text.of(['p.setPageSize(vo.getPageSize());', '// p.setA(b)', 'this.x = 1; q.setName( "a" ); r.setNone(); settle(1)'])
    expect(setters(t, 1, 3).map(s => [s.call, t.sliceString(s.i, s.i + 3)])).toEqual([['p.setPageSize', 'vo.'], ['q.setName', '"a"']])
  })
  const T = (s: string) => Text.of(s.split('\n'))
  test('lines changed, added and taken out since the last commit', () => {
    expect(barsOf(T('a\nb\nc\nd'), T('a\nB\nc\nd\ne'))).toEqual([{ line: 2, kind: 'mod' }, { line: 5, kind: 'add' }])
    expect(barsOf(T('a\nb\nc'), T('a\nc'))).toEqual([{ line: 1, kind: 'del' }]); expect(barsOf(T('a\nc'), T('a\nb\nc'))).toEqual([{ line: 2, kind: 'add' }]); expect(barsOf(T('a'), T('a'))).toEqual([])
  })
  test('words stand below the comment and above the annotations', () => {
    const r = (a: number, b: number) => ({ start: { line: a, character: 0 }, end: { line: b, character: 1 } }), doc = T('/** x\n * y */\n// z\n@A\nclass C {\n  @B void m() {}\n}')
    const all = [{ name: 'C', kind: 5, range: r(0, 6), selectionRange: r(4, 4), children: [{ name: 'm()', kind: 6, range: r(5, 5), selectionRange: r(5, 5) }, { name: 'f', kind: 8, range: r(5, 5), selectionRange: r(5, 5) }] }]
    expect(heads(all as never, doc).map(h => [h.s.name, h.line, h.method])).toEqual([['C', 4, false], ['m()', 6, true]])
  })
  test('who changed it last; what is not committed is newest', () => {
    const p = (line: number, count: number, author: string, time: number) => ({ line, count, author, time, mine: false }), all = [p(1, 3, 'A', 5), p(4, 1, 'B', 9), p(5, 2, '', 0)]
    expect([lastOf(all, 1, 4)?.author, lastOf(all, 1, 3)?.author, lastOf(all, 3, 6)?.author, lastOf(all, 9, 9)]).toEqual(['B', 'A', '', null])
  })
})

describe('a method through all the layers', () => {
  const said = 'The method findTop(BoardSearch, int) is undefined for the type BoardService'
  test('what is wanted, from the message and the line', () => {
    const w = wantedIn(said, '    List<Board> all = boardService.findTop(search, 10);')!
    expect(w).toEqual({ name: 'findTop', types: ['BoardSearch', 'int'], owner: 'BoardService', args: ['search', '10'], returns: 'List<Board>' }); expect(parameters(w).map(p => p.name)).toEqual(['search', 'value'])
    expect(wantedIn(said, '  boardService.findTop(a, b);')!.returns).toBe('void'); expect(wantedIn(said, '  return x.findTop(a, f(b, c));')).toMatchObject({ returns: 'Object', args: ['a', 'f(b, c)'] }); expect(wantedIn('else', 'x')).toBeNull()
  })
  test('a method goes to the end, with the imports it needs', () => {
    const from = 'package a.web;\nimport java.util.List;\nimport a.Board;\nclass C {}', t = withMethod('package a;\n\npublic interface S {\n\tint n();\n}\n', '\tList<Board> f(Board b);', ['List<Board>', 'Board'], from)
    expect(t).toBe('package a;\n\nimport java.util.List;\n\npublic interface S {\n\tint n();\n\n\tList<Board> f(Board b);\n}\n')
  })
  test('a select with the types and the table the file already uses', () => {
    const xml = '<mapper namespace="a.M">\n  <resultMap id="bm" type="a.Board"/>\n  <select id="x" parameterType="a.Search" resultMap="bm">SELECT 1 FROM TB_B</select>\n</mapper>\n', t = withSelect(xml, 'top', 'Search', 'List<Board>')
    expect(t).toContain('\n\n  <select id="top" parameterType="a.Search" resultMap="bm">\n'); expect(t).toContain('FROM TB_B\n  </select>\n</mapper>'); expect(withSelect(xml, 'n', '', 'int')).toContain('<select id="n" resultType="int">')
  })
  test('a DAO that is a class calls its statement by name', () => {
    const dao = 'public class BoardDAO extends EgovAbstractMapper {\n  X a() { return selectOne("BoardDAO.a"); }\n}'
    expect(daoSpace(dao)).toBe('BoardDAO'); expect(daoSpace('class A extends B { x("q.w") }')).toBe(''); const p = [{ type: 'BoardVO', name: 'vo' }]
    expect(daoMethod(dao, 'BoardDAO', 'top', p, 'List<BoardVO>', ' throws Exception', '\t')).toBe('\t@SuppressWarnings("unchecked")\n\tpublic List<BoardVO> top(BoardVO vo) throws Exception {\n\t\treturn (List<BoardVO>) (List<?>) selectList("BoardDAO.top", vo);\n\t}')
    expect(daoMethod(dao, 'BoardDAO', 'count', [], 'int', '', '\t')).toContain('return (Integer) selectOne("BoardDAO.count");'); expect(daoMethod(dao, 'BoardDAO', 'insertIt', p, 'void', '', '\t')).toContain('\t\tinsert("BoardDAO.insertIt", vo);'); expect(daoMethod(dao, 'D', 'x', p, 'java.util.List<BoardVO>', '', '')).toContain('selectList("D.x"')
  })
  test('titles in Korean', () => expect([fixTitle("Change to 'find(..)'"), fixTitle("Create method 'a(int)' in type 'S'"), fixTitle('Other')]).toEqual(['‘find(..)’로 바꾸기', '‘S’에 메서드 ‘a(int)’ 만들기', 'Other']))
})

describe('mapper files', () => {
  const head = '<mapper namespace="a.M">\n<resultMap id="bm" type="B"><id column="ID" property="id"/><result column="NM" property="nm"/></resultMap>\n<sql id="cols">ID</sql>\n'
  const say = (body: string, known: Set<string> | null = null) => checkMapper('m.xml', head + body + '\n</mapper>', known).map(s => [s.line, s.text, s.level])
  test('columns the resultMap does not have', () => {
    expect(say('<select id="a" resultMap="bm">\nSELECT B.ID, NM, (SELECT 1 FROM X) AS REG_USER\nFROM T</select>')).toEqual([[5, 'resultMap에 REG_USER가 없습니다', 2]])
    expect(say('<select id="a" resultMap="bm">SELECT <include refid="cols"/>, X FROM T</select><select id="b" resultMap="bm">SELECT * FROM T</select>')).toEqual([])
  })
  test('names that are nowhere, and one that is there twice', () => {
    expect(say('<select id="a" resultMap="zz">SELECT 1</select>\n<update id="a"><include refid="no"/></update>\n<!-- <include refid="old"/> -->').map(s => s[1])).toEqual(['resultMap zz가 없습니다', 'a가 이 파일에 두 번 있습니다', 'sql 조각 no가 없습니다'])
    expect(say('<select id="a" databaseId="o" resultMap="b.N.x">S</select><select id="a" databaseId="m" resultMap="a.M.bm">S</select>')).toEqual([]); expect(say('<select id="a" resultMap="b.N.x">S</select>', new Set(['b.N.y'])).length).toBe(1)
  })
  test('a list of columns', () => { expect(columnsOf("SELECT a.x, NVL(b, 'q, FROM') y, CASE WHEN 1=1 THEN 2 END AS z FROM t")!.map(c => c.name)).toEqual(['x', 'y', 'z']); expect(columnsOf('SELECT COUNT(*) FROM t')).toBeNull(); expect(columnsOf('INSERT')).toBeNull() })
})

describe('the debugger', () => {
  /** A debugger that answers with what `say` gives; an Error is a refusal. */
  async function start(say: (command: string, args: Record<string, unknown>) => unknown, breaks: Break[] = []) {
    const asked: [string, Record<string, unknown>][] = [], told: string[] = []; let hear: (m: string) => void = () => undefined
    const event = (event: string, body: object = {}) => hear(JSON.stringify({ type: 'event', event, body }))
    const d = new Debug({ breaks: () => breaks, path: s => s, changed: () => undefined, tell: t => void told.push(t) })
    await d.attach(async h => { hear = h; return { pid: 0, stop: async () => undefined, send: async t => {
      const m = JSON.parse(t) as { seq: number; command: string; arguments: Record<string, unknown> }; asked.push([m.command, m.arguments])
      const got = say(m.command, m.arguments), body = got ?? (m.command === 'threads' ? { threads: [{ id: 1, name: 'Thread [main]' }] } : {})
      setTimeout(() => { hear(JSON.stringify({ type: 'response', request_seq: m.seq, success: !(body instanceof Error), ...body instanceof Error ? { message: body.message } : { body } })); if (m.command === 'initialize') event('initialized') }, 2)
    } } }, 1)
    return { d, asked, told, event, sent: (c: string) => asked.filter(a => a[0] === c).length }
  }
  const frames = (line: number) => ({ stackFrames: [{ id: 5, name: 'sleep', line, source: line > 0 ? { path: 'C:\\A.java' } : undefined }, { id: 6, name: 'main', line: 9, source: { path: 'C:\\A.java' } }], totalFrames: 2 })
  test('steps over from inside a method without Java code by leaving it', async () => {
    let line = -1; const x = await start(c => c === 'stackTrace' ? frames(line) : undefined); x.event('stopped', { threadId: 1, reason: 'pause' }); await vi.waitFor(() => expect(x.d.frames.length).toBe(2))
    await x.d.next(); expect([x.sent('stepOut'), x.sent('next')]).toEqual([1, 0])
    line = 7; x.event('stopped', { threadId: 1, reason: 'step' }); await vi.waitFor(() => expect(x.d.frames[0]?.line).toBe(7)); await x.d.next(); expect([x.sent('stepOut'), x.sent('next')]).toEqual([1, 1])
  })
  test('drops a second press, and a refusal that only says it runs already', async () => {
    let no = false; const x = await start(c => c === 'stackTrace' ? frames(3) : c === 'next' && no ? new Error("Failed to step because the thread 'main' is not suspended in the target VM.") : undefined)
    const stop = async () => { x.event('stopped', { threadId: 1, reason: 'step' }); await vi.waitFor(() => expect(x.d.frames.length).toBe(2)) }
    await stop(); await Promise.all([x.d.next(), x.d.next(), x.d.next()]); expect(x.sent('next')).toBe(1); no = true; await stop(); await x.d.next(); expect(x.d.stopped).toBeNull()
  })
  test('names the exception it stands at', async () => {
    for (const [info, says] of [[{ exceptionId: 'java.lang.IllegalStateException', description: '"java.lang.IllegalStateException: 펑"' }, '예외: IllegalStateException: 펑'], [{ exceptionId: 'a.B' }, '예외: B'], [new Error('no'), '예외']] as const) {
      const x = await start(c => c === 'stackTrace' ? frames(3) : c === 'exceptionInfo' ? info : undefined); x.event('stopped', { threadId: 1, reason: 'exception' }); await vi.waitFor(() => expect(x.d.stopped?.why).toBe(says))
    }
  })
  test('says why a condition does not count', async () => {
    const at = (condition: string, line: number): Break => ({ path: 'C:\\A.java', line, condition }), x = await start(() => undefined, [at('i ==', 3), at('i > 1', 4)])
    expect(x.asked.find(a => a[0] === 'setBreakpoints')![1].breakpoints).toEqual([{ line: 3 }, { line: 4, condition: 'i > 1' }]); expect(x.told.length).toBe(1); expect(x.told[0]).toContain('i ==')
    for (let i = 0; i < 3; i++) x.event('usernotification', { notificationType: 'ERROR', message: "Breakpoint condition 'nope > 1' error: Cannot evaluate because of compilation error(s): nope cannot be resolved to a variable." }); x.event('usernotification', { message: "Result of breakpoint condition 'i' is not a boolean, please correct your expression." })
    expect(x.told.length).toBe(3); expect(x.told[1]).toContain('nope cannot be resolved'); expect(x.told[2]).toContain('참이나 거짓이 아니어서')
    for (const ok of ['i == 3', 'a.equals("(")', "c == ')'", 'i++ > 2', '!done', '-1 < i', 'list.get(0)[1] == 2', 'x -> true', 'i++']) expect(badCondition(ok), ok).toBe(false)
    for (const bad of ['i ==', '== 3', '(i', 'i)', '"a', 'i &&', 'a.', 'i +', '!']) expect(badCondition(bad), bad).toBe(true)
  })
  test('puts a point only where a program can stop', () => {
    const doc = Text.of(['package a;', '', 'import b.C;', '/* one', ' two */', '@Service', 'class A { // x', '  // note', '  String s = "/*";', '  @GetMapping("/a//b")', '  int a() { return 1; }', '}', '', '// end'])
    expect([1, 2, 5, 6, 7, 8, 9, 10, 11, 13, 14].map(n => codeLine(doc, n))).toEqual([7, 7, 7, 7, 7, 9, 9, 11, 11, 0, 0])
    expect(codeLine(Text.of(['String s = """', '  // text', '""";', 'int a;']), 3)).toBe(3)
  })
})
