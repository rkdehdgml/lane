import { h } from '../dom'
import { icon, testIcon, warnIcon } from '../icons'
import { errorText } from '../types'
import type { Core } from './core'
import { dialog } from './dialog'
import type { Shell } from './host'
import { agentIcon, button, check, line, pick } from './marks'
import { shellNames } from './newsession'

const uses: [string, string][] = [['claude', '세션, 대화방, 워크플로'], ['codex', '세션, 교차 검토'], ['git', '변경 비교와 커밋'], ['svn', 'SVN 프로젝트']]
export function agentPrefs(core: Core, accounts: () => void) {
  const now = structuredClone(core.prefs.now), shut = new Set<string>(['Java'])
  const tree = h('nav', { class: 'ag-ptree', 'aria-label': '설정' }), pane = h('div', { class: 'ag-form scroll' }), tools = h('tbody')
  const shell = line('기본 셸', pick('기본 셸', (Object.keys(shellNames) as Shell[]).map(s => [s, shellNames[s]]), now.shell, v => { now.shell = v as Shell }))
  let over = false
  const end = () => { over = true; close() }
  const { close } = dialog('Preferences', 'w980', end, h('h2', null, 'Preferences'), h('div', { class: 'ag-prefs' }, tree, pane), h('div', { class: 'buttons' },
    button('Apply and Close', () => { const { shell, sees, notify } = now; core.setPrefs({ shell, sees, notify }); end() }, { main: true }), button('Cancel', end)))
  const away = (name: string) => { end(); core.need.preferences(name) }
  const drawTree = () => {
    const leaf = (name: string, run: (() => void) | null, deep: number) => h('button', { class: run ? 'ag-row' : 'ag-row on', style: `padding-left:${28 + deep * 16}px`, onclick: () => run?.() }, h('span', { class: 'name' }, name))
    const group = (name: string, kids: HTMLElement[]) => { const open = !shut.has(name); return [h('button', { class: 'ag-row', 'aria-expanded': String(open), onclick: () => { if (open) shut.add(name); else shut.delete(name); drawTree() } }, h('span', { class: open ? 'twist open' : 'twist' }, icon('chevron', 12)), h('span', { class: 'name' }, name)), ...open ? kids : []] }
    tree.replaceChildren(...group('General', [leaf('Appearance', () => away('Appearance'), 1), leaf('Keys', () => away('Keys'), 1)]), ...group('Java', [leaf('Java 분석과 JDK', () => away('Java'), 1)]), ...['JavaScript, TypeScript', 'Python', 'Server', 'Team'].map(n => leaf(n, () => away(n), 0)),
      ...group('에이전트', [leaf('연결과 셸', null, 1), leaf('계정과 사용량', () => { end(); accounts() }, 1)]))
  }
  const drawTools = (wrong = '') => {
    if (over) return
    tools.replaceChildren(...uses.map(([id, use]) => { const t = core.tool(id), bad = wrong || t?.problem; return h('tr', null, h('td', null, id === 'claude' || id === 'codex' ? agentIcon(id) : icon(id === 'git' ? 'branch' : 'refresh'), ' ', t?.name ?? { claude: 'Claude Code', codex: 'Codex CLI', git: 'Git', svn: 'SVN 명령줄 도구' }[id]!), h('td', null, use), h('td', { title: [t?.path, !bad && t?.version].filter(Boolean).join('\n') || null }, ...t || wrong ? [bad ? warnIcon(15) : testIcon(15), ' ', bad || '연결됨'] : ['확인하는 중'])) }))
  }
  pane.append(h('h3', { class: 'big' }, '연결과 셸'), h('table', { class: 'ag-table' }, h('thead', null, h('tr', null, h('th', null, '도구'), h('th', null, '쓰이는 곳'), h('th', null, '상태'))), tools), shell,
    h('div', { class: 'ag-line ag-h' }, h('h3', null, '에이전트가 볼 수 있는 것'), h('small', { class: 'dim' }, 'Lane이 넘기는 내용입니다. 에이전트가 폴더의 파일을 직접 읽는 것까지 막지는 않습니다.')), check('열린 파일과 선택한 줄', now.sees.file, v => { now.sees.file = v }), check('Problems, 테스트 결과', now.sees.problems, v => { now.sees.problems = v }), check('테이블 정의 (데이터 제외)', now.sees.tables, v => { now.sees.tables = v }), check('서버 콘솔', now.sees.server, v => { now.sees.server = v }),
    h('h3', null, '알림'), check('세션이 허용을 기다릴 때', now.notify.wait, v => { now.notify.wait = v }), check('세션이 작업을 마쳤을 때', now.notify.done, v => { now.notify.done = v }), check('나와 세션이 같은 파일을 고칠 때', now.notify.same, v => { now.notify.same = v }))
  drawTree(); drawTools()
  void core.loadTools().then(() => drawTools(), e => drawTools(errorText(e)))
}
