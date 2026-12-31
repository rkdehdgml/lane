// A small invented project, only for looking at the page in a browser. The program itself never loads this file.
import { base, folder, inside, key } from './paths'
import type { Endpoint, Entry, FileText, Host, Step, TextHit } from './types'

const ROOT = 'C:\\sample\\board-web', J = ROOT + '\\src\\main\\java\\com\\example\\board', W = ROOT + '\\src\\main\\webapp\\WEB-INF\\views\\board', R = ROOT + '\\src\\main\\resources'
const CONTROLLER = J + '\\web\\BoardController.java', SERVICE = J + '\\service\\BoardService.java', IMPL = J + '\\service\\impl\\BoardServiceImpl.java', MAPPER = J + '\\mapper\\BoardMapper.java', SQL = R + '\\mapper\\BoardMapper.xml', JSP = W + '\\boardList.jsp'

const texts: Record<string, string> = {
  [CONTROLLER]: `package com.example.board.web;

import java.util.List;
import javax.annotation.Resource;
import org.springframework.stereotype.Controller;
import org.springframework.ui.ModelMap;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.RequestMapping;

import com.example.board.service.BoardService;

/**
 * 게시판 화면 요청을 받는다.
 */
@Controller
public class BoardController {

	@Resource(name = "boardService")
	private BoardService boardService;

	@RequestMapping(value = "/boards.do")
	public String findBoards(
			@ModelAttribute("search") BoardSearch search,
			ModelMap model) throws Exception {

		// TODO 페이지 크기 설정값 확인
		PageInfo pageInfo = new PageInfo();
		pageInfo.setCurrentPageNo(search.getPageIndex());
		pageInfo.setRecordCountPerPage(search.getPageUnit());

		List<Board> boards = boardService.findBoards(search);
		model.addAttribute("resultList", boards);

		int totCnt = boardService.countBoards(search);
		pageInfo.setTotalRecordCount(totCnt);
		model.addAttribute("pageInfo", pageInfo);

		return "board/boardList";
	}
}
`,
  [SERVICE]: `package com.example.board.service;

import java.util.List;

public interface BoardService {
	List<Board> findBoards(BoardSearch search) throws Exception;

	int countBoards(BoardSearch search) throws Exception;
}
`,
  [IMPL]: `package com.example.board.service.impl;

@Service("boardService")
public class BoardServiceImpl implements BoardService {

	@Resource(name = "boardMapper")
	private BoardMapper boardMapper;

	@Override
	public List<Board> findBoards(BoardSearch search) throws Exception {
		return boardMapper.findBoards(search);
	}

	@Override
	public int countBoards(BoardSearch search) throws Exception {
		return boardMapper.countBoards(search);
	}
}
`,
  [MAPPER]: 'package com.example.board.mapper;\n\n@Mapper("boardMapper")\npublic interface BoardMapper {\n\tList<Board> findBoards(BoardSearch search);\n\tint countBoards(BoardSearch search);\n}\n',
  [SQL]: `<?xml version="1.0" encoding="UTF-8"?>
<mapper namespace="com.example.board.mapper.BoardMapper">
  <select id="findBoards" resultType="board">
    SELECT ID, NAME, DESCRIPTION, USE_YN
      FROM BOARD
     WHERE 1 = 1
    <if test="searchKeyword != null">
       AND NAME LIKE #{searchKeyword}
    </if>
     ORDER BY ID ASC
  </select>
  <select id="countBoards" resultType="int">
    SELECT COUNT(*) FROM BOARD
  </select>
</mapper>
`,
  [JSP]: `<%@ page contentType="text/html; charset=utf-8" %>
<%@ taglib prefix="c" uri="http://java.sun.com/jsp/jstl/core" %>

<table summary="글 목록">
  <thead><tr><th>No</th><th>제목</th></tr></thead>
  <tbody>
    <c:forEach var="result" items="\${resultList}">
      <tr>
        <td><c:out value="\${result.id}" /></td>
        <td><c:out value="\${result.name}" /></td>
      </tr>
    </c:forEach>
  </tbody>
</table>
`,
  [R + '\\application.properties']: '# 화면 설정\npage.unit=10\npage.size=10\n',
  [R + '\\old-message.txt']: '예전 안내문입니다.\n',
  [ROOT + '\\pom.xml']: '<project>\n  <artifactId>board-web</artifactId>\n</project>\n',
  [ROOT + '\\docs\\<img src=x onerror=alert(1)>.txt']: '<script>alert(1)</script>\n',
  [ROOT + '\\docs\\logo.bin']: '(그림)',
}
for (let i = 0; i < 5000; i++) texts[`${ROOT}\\data\\row-${String(i).padStart(4, '0')}.txt`] = `${i}번째\n`

const disk = new Map(Object.entries(texts).map(([path, text]) => [key(path), { path, text, stamp: '1' }]))
const later = <T>(value: () => T, ms = 30) => new Promise<T>((done, fail) => setTimeout(() => { try { done(value()) } catch (e) { fail(e) } }, ms))
const point: Endpoint = { url: '/boards.do', method: '', label: 'BoardController.findBoards', path: CONTROLLER, line: 21 }
const flow: Step[] = [
  { kind: 'url', label: '/boards.do', path: CONTROLLER, line: 20 }, { kind: 'controller', label: 'BoardController.findBoards', path: CONTROLLER, line: 21 },
  { kind: 'service', label: 'BoardServiceImpl.findBoards', path: IMPL, line: 10 }, { kind: 'mapper', label: 'BoardMapper.findBoards', path: MAPPER, line: 5 },
  { kind: 'sql', label: 'findBoards', path: SQL, line: 3 }, { kind: 'table', label: 'BOARD', path: '', line: 0 }, { kind: 'view', label: 'boardList.jsp', path: JSP, line: 0 },
]
let stamps = 1
const kept = new Map<string, string>()
const gone = { changes: [{ path: 'pom.xml', old: '', kind: 'modified' }, { path: 'docs/new.txt', old: '', kind: 'untracked' }] }

function list(dir: string, all: boolean): Entry[] {
  if (!inside(ROOT, dir)) throw `폴더를 찾을 수 없습니다: ${dir}`
  const found = new Map<string, Entry>()
  for (const { path } of disk.values()) if (inside(dir, path) && key(path) !== key(dir)) {
    const name = path.slice(dir.length + 1).split('\\')[0]!, child = dir + '\\' + name
    found.set(name, { name, path: child, dir: child !== path })
  }
  if (all && key(dir) === key(ROOT)) found.set('.git', { name: '.git', path: ROOT + '\\.git', dir: true })
  return [...found.values()].sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
}
function read(path: string): FileText {
  const f = disk.get(key(path))
  if (!f) throw `파일을 찾을 수 없습니다: ${path}`
  return { ...f, encoding: path.endsWith('.jsp') ? 'EUC-KR' : 'UTF-8', bom: false, eol: '\r\n', readOnly: path.endsWith('.bin') ? '글자가 아닌 파일이라 볼 수만 있습니다.' : '' }
}

export const host: Host = {
  list: (dir, all) => later(() => list(dir, all)),
  read: path => later(() => read(path)),
  bytes: async () => new Uint8Array([137, 80, 78, 71]), openOutside: async () => undefined, showInFolder: async () => undefined,
  save: file => later(() => {
    const old = disk.get(key(file.path))
    if (!old || old.stamp !== file.stamp) throw `다른 프로그램이 파일을 바꿨습니다: ${file.path}`
    old.text = file.text
    return old.stamp = String(++stamps)
  }),
  findFiles: (_root, text, max) => later(() => [...disk.values()].filter(f => base(f.path).toLowerCase().includes(text.toLowerCase())).slice(0, max).map(f => ({ name: base(f.path), path: f.path, folder: folder(f.path).slice(ROOT.length + 1) }))),
  findText: (_root, q, max) => later(() => {
    const esc = q.regex ? q.text : q.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    let re: RegExp
    try { re = new RegExp(q.word ? `\\b(?:${esc})\\b` : esc, q.case ? 'g' : 'gi') } catch { throw '정규식이 올바르지 않습니다.' }
    const masks = q.files.split(',').map(s => s.trim().replace('*', '').toLowerCase()).filter(Boolean)
    const hits: TextHit[] = []
    for (const f of disk.values()) {
      if (masks.length && !masks.some(m => f.path.toLowerCase().endsWith(m))) continue
      f.text.split('\n').forEach((text, i) => { for (const m of text.matchAll(re)) if (m[0]) hits.push({ path: f.path, line: i + 1, text, from: m.index, to: m.index + m[0].length }) })
    }
    const some = hits.slice(0, max)
    return { hits: some, files: new Set(some.map(h => h.path)).size, more: hits.length > max }
  }, 60),
  endpoints: () => later(() => [point]),
  setup: {
    look: async p => p.map(path => ({ name: path.split('\\').at(-1)!, path, problem: '', kinds: ['Java'], vcs: 'Git', run: '', project: true })), survey: async dir => ({ here: { name: dir, path: dir, problem: '', kinds: [], vcs: '', run: '', project: false }, inside: [] }), facts: async () => ({ jdks: [], python: '', node: '', npm: '', pnpm: '', yarn: '', maven: '', gradle: '', svn: '', git: '', home: 'C:\\' }),
    create: async () => { throw new Error('예제에서는 만들 수 없습니다.') }, tools: async () => [], register: async p => [p, p], backup: async () => '', backups: async () => [], changed: async () => [], times: async p => p.map(() => 0), encoding: async () => 'UTF-8', findText: async () => ({ hits: [], files: 0, more: false }), findFiles: async () => [], lombok: async () => undefined,
    measure: async () => ({ processes: [], total: 0, heap: null, heapNote: '', ram: 0, free: 0 }), sinceStart: async () => 0, restart: async () => undefined,
  },
  server: { modules: async () => [], module: async () => { throw new Error('예제에는 서버가 없습니다.') }, look: async () => { throw new Error('예제에는 서버가 없습니다.') }, config: async () => { throw new Error('예제에는 서버가 없습니다.') }, duplicate: async () => { throw new Error('예제에는 서버가 없습니다.') }, port: async () => { throw new Error('예제에는 서버가 없습니다.') }, publish: async () => { throw new Error('예제에는 서버가 없습니다.') }, cleanWork: async () => undefined, forget: async () => undefined, listener: async () => 0 },
  vcs: {
    tools: async () => [{ id: 'git', path: 'C:\\git.exe', version: '2.50', problem: '' }], run: async (_r, line) => ({ shown: line, code: 0, out: '' }), merged: async () => [], take: async () => undefined, past: async () => [], pastDiff: async () => ({ old: '', new: '', note: '' }), pastRestore: async () => undefined,
    svn: { working: async () => false, status: async () => ({ url: '', path: '', revision: 0, changes: [] }), incoming: async () => [], incomingDiff: async () => ({ old: '', new: '', note: '' }), diff: async () => ({ old: '', new: '', note: '' }), update: async () => false, switch: async () => false, connect: async () => undefined, commit: async () => '1', revert: async () => undefined, lock: async () => undefined, log: async () => [], fileDiff: async () => ({ old: '', new: '', note: '' }), conflict: async () => { throw new Error('없습니다.') }, resolve: async () => undefined, take: async () => undefined },
  },
  mappers: async () => [{ ns: 'com.example.board.mapper.BoardMapper', path: SQL, ids: [['findBoards', 3]] }],
  steps: (_root, path, line) => later(() => key(path) === key(CONTROLLER) ? line >= 20 && line <= 38 ? flow : [] : flow.some(s => key(s.path) === key(path)) ? flow : []),
  git: {
    status: async () => ({ top: ROOT, branch: 'main', busy: '', changes: gone.changes }),
    past: async () => ({ base: null, pieces: [{ line: 1, count: 500, author: '시험', time: 1782000000, mine: true }] }), diff: async () => ({ old: 'one\ntwo\n', new: 'one\n2\n', note: '' }), log: async (_r, skip) => skip ? [] : [{ id: 'a'.repeat(40), short: 'aaaaaaa', author: '시험', date: '2026-12-26T09:05:00+09:00', title: '첫 커밋' }],
    files: async () => [{ path: 'pom.xml', old: '', kind: 'added' }], fileDiff: async () => ({ old: '', new: '<project/>\n', note: '' }),
    commit: async (_r, paths) => { gone.changes = gone.changes.filter(c => !paths.includes(c.path)); return 'bbbbbbb' }, restore: async (_r, paths) => { gone.changes = gone.changes.filter(c => !paths.includes(c.path)) },
    branches: async () => [{ name: 'main', remote: false, current: true }, { name: 'topic', remote: false, current: false }], switch: async () => undefined, createBranch: async () => undefined, merge: async () => false, pull: async () => false, push: async () => undefined, init: async () => undefined,
    conflict: async () => ({ base: '', ours: '', theirs: '', disk: '', ourName: 'main', theirName: 'topic', note: '' }), resolve: async () => undefined, finishMerge: async () => undefined, abortMerge: async () => undefined,
  },
  agents: {
    listen: async () => undefined, prepare: async () => { throw '예제에는 에이전트가 없습니다.' }, forget: async () => undefined, changes: async () => null, settle: async () => undefined, tools: async () => [], account: async () => ({ loggedIn: null, plan: '', five: null, week: null, note: '예제' }),
    accountAdd: async () => 'a', bot: async () => { throw '예제에는 에이전트가 없습니다.' }, load: async n => kept.get(n) ?? '', keep: async (n, t) => { kept.set(n, t) },
  },
  create: async (dir, name, folder, text) => { const path = `${dir}\\${name.replace(/\//g, '\\')}`; if (disk.has(key(path))) throw '이미 있는 이름입니다'; if (!folder) disk.set(key(path), { path, text, stamp: String(++stamps) }); return path },
  rename: async (from, to) => { for (const [k, f] of [...disk]) if (inside(from, f.path)) { disk.delete(k); const path = to + f.path.slice(from.length); disk.set(key(path), { ...f, path }) } },
  remove: async path => { for (const [k, f] of [...disk]) if (inside(path, f.path)) disk.delete(k) },
  http: async ask => { if (ask.url.includes('fail')) throw '연결하지 못했습니다.'; return { status: 200, reason: 'OK', headers: [['content-type', 'application/json']], body: `{"asked":"${ask.method} ${ask.url}"}`, size: 9, ms: 3, note: '' } },
  db: { drivers: async () => ['C:\\m2\\hsqldb-2.7.4.jar'], start: async hear => ({ pid: 1, stop: async () => undefined, send: async text => {
    const { id, method, params: p } = JSON.parse(text) as { id: number; method: string; params: Record<string, string> }
    const cols = [{ name: 'BOARD_ID', type: 'INTEGER', jdbc: 4, size: 10, scale: 0, must: true, key: true, note: '번호' }, { name: 'TITLE', type: 'VARCHAR', jdbc: 12, size: 100, scale: 0, must: true, key: false, note: '제목' }]
    const result = method === 'connect' ? p.password === 'bad' ? null : { product: 'HSQL 2.7' } : method === 'tables' ? [{ schema: 'PUBLIC', name: 'T_BOARD', view: false, note: '게시판' }] : method === 'columns' ? cols : method === 'run' ? /nothing/.test(p.sql!) ? null : /^select/i.test(p.sql!) ? { table: true, columns: [{ name: 'BOARD_ID', type: 'INTEGER', number: true }, { name: 'TITLE', type: 'VARCHAR', number: false }], rows: [['1', '첫 글'], ['2', null]], more: false, updated: -1, ms: 2 } : { table: false, columns: [], rows: [], more: false, updated: 1, ms: 1 } : method === 'check' ? { title: '/a.do', message: '', rows: [{ state: 'OK', name: 'r.no', result: 'no', column: 'NO', note: '', jsp: { path: p.file, line: 1, col: 0 }, mapper: null }, { state: 'MISSING', name: 'r.x', result: '', column: '', note: '없습니다', jsp: null, mapper: null }] }
      : method === 'crudTables' ? [{ name: 'T_BOARD', note: '', origin: 'a.sql' }] : method === 'crudPlan' ? { table: 'T_BOARD', note: '게시판', pack: 'com.a', entity: 'Board', style: 'MYBATIS', styles: [{ id: 'MYBATIS', label: 'MyBatis' }], inputs: [{ id: 'TEXT', label: '텍스트' }], fields: [{ column: 'BOARD_ID', type: 'INT', key: true, java: 'boardId', label: '번호', input: 'TEXT', required: true }], encoding: 'UTF-8' }
      : method === 'crudMake' ? p.entity === 'bad' ? { problems: ['클래스 이름'], notes: [], files: [] } : { problems: [], notes: ['참고'], files: [{ path: 'src/Board.java', note: '클래스', text: `class ${p.entity} {}`, exists: false }, { path: 'pom.xml', note: '', text: '', exists: true }] } : false
    setTimeout(() => hear(JSON.stringify(result === null ? { id, error: { message: '거절했습니다' } } : { id, result })), 3)
  } }) },
  project: async () => ({ module: 'C:\\p', webapp: 'C:\\p\\src\\main\\webapp', maven: true, gradle: false, scripts: ['build'], mavenCommand: '' }),
  tomcat: async (_root, p) => ({ base: 'C:\\t', classPath: ['a.jar'], main: 'Boot', vmArgs: [], url: `http://localhost:${p.port}/`, major: 10 }),
  browse: async () => undefined,
  lang: { find: async () => '', start: async () => { throw 'none' } },
  java: { info: async () => ({ runtime: '', problem: '예제에는 Java 분석이 없습니다.', index: '', jdks: [] }), start: async () => { throw '없음' }, connect: async () => { throw '없음' } },
  term: { shell: async () => ['shell'], start: async (_c, _d, _e, _cols, _rows, hear) => { setTimeout(() => hear(new TextEncoder().encode('PS> ')), 5); return { id: 1, pid: 1, write: async text => hear(new TextEncoder().encode(text)), drawn: () => undefined, resize: async () => undefined, stop: async () => undefined } } },
  startFolder: async () => new URLSearchParams(location.search).has('open') ? ROOT : '',
  pickFolder: async () => ROOT,
  pickFile: async () => '',
  setTitle: async () => undefined,
  window: { drag: async () => undefined, minimize: async () => undefined, toggle: async () => undefined, close: async () => undefined, onSize: async () => undefined },
  onFocus: async () => undefined,
  onClose: async () => undefined,
}
/** To play another program that changes or deletes a file. */
Object.assign(window, { laneMock: { edit: (path: string, text: string) => { disk.set(key(path), { path, text, stamp: String(++stamps) }) }, remove: (path: string) => disk.delete(key(path)), text: (path: string) => disk.get(key(path))?.text, CONTROLLER, SQL, JSP, IMPL } })
