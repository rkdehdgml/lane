import { h } from '../dom'
import { badge, databaseIcon, icon, placeIcon, resumeIcon, serverIcon } from '../icons'
import type { Page } from '../pages'
import { errorText } from '../types'
import { button, row, select, table, tick } from './frame'
import type { ProcessPart, Report } from './host'
import type { Setup } from './index'
import { folder, same } from '../paths'
import { heapFor, keepWorkspace, type Part, type Parts, type PerfSaved, type When, workspaceOf } from './saved'

const PARTS: [id: Part, name: string, where: string, sign: () => Element, from: ProcessPart[]][] = [
  ['java', 'Java 개발 도구', 'Java 편집과 빌드', () => badge('J', '#667085'), ['java']], ['server', '서버와 JSP 도구', 'Tomcat, JSP 편집', () => serverIcon(15), ['server']], ['maven', 'Maven', 'pom.xml, 라이브러리', () => placeIcon('package'), []],
  ['git', 'Git', '커밋, 비교, 병합', () => icon('branch', 15), ['git']], ['db', 'DB 도구', 'SQL과 테이블', () => databaseIcon(15), ['db']], ['lang', '다른 언어 분석', 'Python, TypeScript 등 찾은 분석 서버', () => icon('code', 15), ['lang']],
]
const WHENS: Record<When, string> = { start: '시작할 때', first: '처음 쓸 때', off: '끄기' }
export const size = (n: number) => n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GB' : Math.round(n / 2 ** 20) + ' MB'
export const span = (ms: number) => ms >= 10_000 ? Math.round(ms / 1000) + '초' : (ms / 1000).toFixed(1) + '초'
const now = (setup: Setup): PerfSaved => { const s = setup.saved, g = setup.need.store.now.settings; return { parts: { ...s.parts }, heap: g.heap, auto: g.auto, heapAuto: s.heapAuto, skipBig: s.skipBig } }

/** What Lane takes, and when its parts are loaded. */
export function performancePage(setup: Setup): Page {
  const { need } = setup, el = h('div', { class: 'page scroll su-page' }), why = h('p', { class: 'red su-why', role: 'alert' })
  let draft = now(setup), report: Report | null = null, busy = false
  /** What a number means is said below it once it was measured, and by the pointer before. */
  const cell = (name: string, value: string, note = '') => h('div', { class: 'su-cell', title: note || null }, h('span', null, name), h('b', null, value), report && note ? h('small', null, note) : null)
  const memory = (p: Part, from: ProcessPart[]) => {
    if (!report) return '측정 전'
    if (p === 'maven') return 'Java에 포함'
    const all = report.processes.filter(x => from.includes(x.part))
    return all.length ? size(all.reduce((n, x) => n + x.memory, 0)) : '실행 안 함'
  }
  const measure = async () => { if (busy) return; busy = true; why.textContent = ''; draw(); try { report = await need.setup.measure() } catch (e) { why.textContent = errorText(e) } finally { busy = false; draw() } }
  const take = async (p: PerfSaved, before: PerfSaved | null) => {
    if (p.heapAuto) p.heap = heapFor((report ?? await need.setup.measure()).ram)
    need.store.set({ settings: { ...need.store.now.settings, heap: p.heap, auto: p.auto } })
    setup.keep({ parts: { ...p.parts }, heapAuto: p.heapAuto, skipBig: p.skipBig, before })
  }
  const apply = async () => {
    try {
      // First everything that may still say no, so that nothing is half done.
      if (!await need.mayRestart()) return
      await take(draft, now(setup))
      // Projects that were opened one by one belong to no workspace; without one nothing would lead back to them.
      const open = need.projects()
      if (!setup.active && open.length) { const at = folder(open[0]!), old = workspaceOf(setup.saved, at)?.folders ?? []; setup.keep(keepWorkspace(setup.saved, at, [...open, ...old.filter(p => !open.some(q => same(p, q)))])) }
      setup.keep({ askNext: true, reopen: need.openFiles?.().slice(0, 50) ?? [] })
      await need.setup.restart()
    } catch (e) { why.textContent = errorText(e) }
  }
  const undo = async () => { const b = setup.saved.before; if (!b) return; try { await take({ ...b, parts: { ...b.parts } }, null); draft = now(setup); need.tell('이전 설정으로 되돌렸습니다. Java 메모리는 Java 분석을 다시 켤 때 바뀝니다.'); draw() } catch (e) { why.textContent = errorText(e) } }
  const draw = () => {
    const { built, startMs } = setup, focus = (document.activeElement as HTMLElement | null)?.getAttribute('aria-label')
    const heap = !report ? ['측정 전'] : report.heap ? [size(report.heap.used), `${size(report.heap.size)} 확보, 최대 ${need.store.now.settings.heap} MB`] : ['Java 꺼짐', report.heapNote || 'Java 분석이 실행 중이 아닙니다.']
    if (report && !report.heap && report.heapNote) heap[0] = '측정 못 함'
    el.replaceChildren(h('div', { class: 'su-wide' },
      h('header', null, h('div', null, h('h1', null, '무엇이 Lane을 무겁게 하는지 확인'), h('p', null, '자주 쓰지 않는 구성요소는 처음 쓸 때 불러오거나 끌 수 있습니다.')), button(busy ? '측정 중…' : '측정 시작', () => void measure(), { main: true, off: busy, icon: resumeIcon(14) })),
      h('div', { class: 'su-cells' }, cell('시작 시간', startMs ? span(startMs) : '측정 전', startMs ? '이번 시작' : ''), cell('전체 메모리', report ? size(report.total) : '측정 전', report ? `프로세스 ${report.processes.length}개, 화면 ${size(report.processes.filter(p => p.part === 'screen').reduce((n, p) => n + p.memory, 0))}` : ''), cell('힙 메모리', heap[0]!, heap[1]), cell('마지막 빌드', built ? span(built) : '측정 전', built ? '실행 전 컴파일' : '프로젝트를 실행하면 잽니다')),
      h('h2', null, '구성요소별 시작 방식'),
      table(['구성요소', '쓰이는 곳', '불러오는 때', '메모리'], PARTS.map(([id, name, where, sign, from]) => ({ cells: [h('span', { class: 'su-tool' }, sign(), name), where, select(name + ' 불러오는 때', (id === 'java' ? ['start', 'first'] as When[] : ['first', 'start', 'off'] as When[]).map(w => [w, WHENS[w]]), draft.parts[id], v => { (draft.parts as Parts)[id] = v as When }), memory(id, from)] })), '구성요소별 시작 방식', [30, 30, 22, 18]),
      h('div', { class: 'su-three two' },
        h('section', null, h('h2', null, '작업할 때'), tick('닫힌 프로젝트는 검사하지 않기', true, () => undefined, { off: true, note: 'Lane은 열어 둔 프로젝트만 읽으므로 항상 켜져 있습니다.' }), tick('target과 node_modules 폴더 제외', draft.skipBig, v => { draft.skipBig = v }), tick('저장할 때 바뀐 파일만 검사', draft.auto, v => { draft.auto = v }, { title: '끄면 저장할 때 검사하지 않고 실행하기 전에 컴파일합니다.' })),
        h('section', null, h('h2', null, '최대 힙 메모리'), row('크기', select('최대 힙 메모리', [['auto', '이 PC에 맞게 자동'], ['384', '384 MB'], ['512', '512 MB'], ['1024', '1 GB'], ['2048', '2 GB'], ['4096', '4 GB']], draft.heapAuto ? 'auto' : String(draft.heap), v => { draft.heapAuto = v === 'auto'; if (v !== 'auto') draft.heap = Number(v) })), h('p', { class: 'su-note' }, 'Java 분석에만 적용됩니다. 바꾼 값은 Lane 설정에 저장하고 다시 시작하면 적용됩니다.'), h('div', { class: 'su-buttons start' }, button('적용하고 다시 시작', () => void apply()), button('이전 설정으로 되돌리기', () => void undo(), { off: !setup.saved.before, title: setup.saved.before ? '' : '바꾼 적이 없습니다.' })))),
      why))
    if (focus) [...el.querySelectorAll<HTMLElement>('[aria-label]')].find(x => x.getAttribute('aria-label') === focus)?.focus({ preventScroll: true })
  }
  const watch = () => draw()
  draw()
  return { id: 'performance', title: '성능 관리', icon: () => icon('gear'), el, shown: () => { draft = now(setup); setup.watch.add(watch); draw() }, closed: () => { setup.watch.delete(watch); report = null } }
}
