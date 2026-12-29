import { h } from '../dom'
import { ask, askText } from '../layers'
import { popup } from '../popup'
import { errorText } from '../types'
import type { Core, Usage } from './core'
import { dialog } from './dialog'
import type { AccountState, Limit, Tooling } from './host'
import { agentIcon, button, check } from './marks'
import { accountName } from './newsession'
import { agentNames } from './session'

export function resetText(l: Limit, now = Date.now()) {
  const at = new Date(l.resets * 1000), day = (d: Date) => new Date(d).setHours(0, 0, 0, 0), days = Math.round((day(at) - day(new Date(now))) / 86_400_000), time = at.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })
  return days <= 0 ? `${time}에 초기화` : days === 1 ? `내일 ${time}에 초기화` : days < 7 ? `${at.toLocaleDateString('ko-KR', { weekday: 'long' })}에 초기화` : `${at.getMonth() + 1}월 ${at.getDate()}일에 초기화`
}
export const bar = (l: Limit) => h('span', { class: l.used > 60 ? 'ag-use much' : 'ag-use', role: 'meter', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': Math.round(l.used), 'aria-label': '사용량' }, h('i', { style: `width:${Math.round(l.used)}%` }))
const limit = (name: string, l: Limit | null) => h('div', null, h('div', { class: 'ag-line' }, h('span', null, name), h('b', { class: 'end' }, l ? `${Math.round(l.used)}%` : '모름')), l ? bar(l) : h('span', { class: 'ag-use' }), h('small', { class: 'dim' }, l ? resetText(l) : ' '))

/** Logs in with the tool itself, in a terminal where the person sees all of it. */
async function login(core: Core, tool: Tooling, id: string) { await core.open({ name: `${accountName(core, tool, id)} 로그인`, agent: tool, shell: core.prefs.now.shell === 'wsl' ? 'powershell' : core.prefs.now.shell, root: core.need.root() || core.need.projects()[0] || '', account: id, login: true }) }

export function accounts(core: Core) {
  const states = new Map<string, AccountState | string>(), list = h('div')
  let over = false
  const end = () => { over = true; close() }
  const leaveTo = (run: () => Promise<unknown>) => { end(); core.need.show('agents'); core.go(run) }
  const canLogin = () => { if (core.need.projects().length) return true; core.need.tell('로그인은 터미널에서 합니다. 먼저 프로젝트 폴더를 여세요.'); return false }
  const more = button('계정 추가', () => core.go(add), { icon: 'plus' })
  const add = async () => {
    const r = more.getBoundingClientRect()
    if (!canLogin()) return
    const tool = await popup<Tooling>('도구', [{ text: 'Claude Code', value: 'claude', icon: agentIcon('claude') }, { text: 'Codex', value: 'codex', icon: agentIcon('codex') }], { x: r.left, y: r.bottom + 4 })
    if (!tool) return
    const name = await askText('이 계정을 부를 이름', '', '로그인하기', t => t.length > 30 ? '30자까지 쓸 수 있습니다.' : core.prefs.now.accounts.some(a => a.name === t) ? '이미 있는 이름입니다.' : '')
    if (!name) return
    const id = await core.need.host.accountAdd()
    core.setPrefs({ accounts: [...core.prefs.now.accounts, { id, tool, name }] })
    leaveTo(() => login(core, tool, id))
  }
  const { close } = dialog('계정과 사용량', 'w900', end, h('h2', null, '계정과 사용량'), h('p', null, '아래 상태 줄과 같은 값입니다. 바꾼 계정은 새로 여는 세션부터 씁니다.'), list,
    h('div', { class: 'ag-form' }, check('사용량이 80%를 넘으면 알리기', core.prefs.now.warn, warn => core.setPrefs({ warn })), check('새 세션마다 계정 고르기', core.prefs.now.askAccount, askAccount => core.setPrefs({ askAccount }))),
    h('div', { class: 'buttons' }, more, button('닫기', end, { main: true })))
  const row = (tool: Tooling, id: string, wsl: boolean) => {
    const state = states.get(`${tool}:${id}`), u: Usage = core.usage(tool, id, wsl), used = !wsl && core.prefs.now.used[tool] === id, own = !wsl && id !== ''
    const s = typeof state === 'object' ? state : null
    const text = wsl ? 'WSL, WSL 안의 로그인을 씁니다' : `Windows, ${typeof state === 'string' ? state : !s ? '확인하는 중' : s.loggedIn === false ? '로그인하지 않음' : s.loggedIn ? `로그인됨${s.plan ? `, ${s.plan}` : ''}` : '로그인 상태를 모름'}`
    return h('section', { class: 'ag-account' }, h('div', { class: 'ag-line' }, agentIcon(tool), h('span', { class: 'texts' }, h('b', null, wsl ? `${agentNames[tool]} (WSL)` : accountName(core, tool, id)), h('span', { class: 'dim' }, `${agentNames[tool]}, ${text}`)), h('span', { class: 'gap' }),
      s?.loggedIn === false ? button('로그인', () => { if (canLogin()) leaveTo(() => login(core, tool, id)) }) : null,
      own && !used ? button('목록에서 빼기', () => core.go(async () => { if (await ask('계정을 목록에서 뺄까요?', `로그인 정보가 든 폴더는 지우지 않습니다.\n%LOCALAPPDATA%\\LaneData\\agents\\accounts\\${id}`, [{ text: '빼기', value: true, main: true }, { text: '취소', value: false }], false)) { core.setPrefs({ accounts: core.prefs.now.accounts.filter(a => a.id !== id) }); draw() } })) : null,
      wsl ? null : used ? h('span', { class: 'ag-used' }, '사용 중') : button('이 계정으로 전환', () => { core.setPrefs({ used: { ...core.prefs.now.used, [tool]: id } }); draw() })),
    h('div', { class: 'ag-limits' }, limit('5시간', u.five), limit('주간', u.week)), !u.five && !u.week ? h('small', { class: 'dim' }, wsl ? '사용량은 WSL의 Claude 세션이 첫 답을 한 뒤에 나옵니다.' : s?.note || '') : null)
  }
  const all = (): [Tooling, string][] => (['claude', 'codex'] as const).flatMap(t => ['', ...core.prefs.now.accounts.filter(a => a.tool === t).map(a => a.id)].map((id): [Tooling, string] => [t, id]))
  const draw = () => { if (!over) list.replaceChildren(...all().map(([t, id]) => row(t, id, false)), ...core.sessions.some(s => s.agent === 'claude' && s.shell === 'wsl') ? [row('claude', '', true)] : []) }
  draw()
  for (const [t, id] of all()) void (t === 'codex' ? core.measureCodex(id) : core.need.host.account(t, id)).then(s => states.set(`${t}:${id}`, s), e => states.set(`${t}:${id}`, errorText(e).split('\n')[0]!)).then(draw)
}
/** The part of the status line. Before anything is known it says so instead of showing a number. */
export function drawUsage(core: Core, el: HTMLElement) {
  const parts = (['claude', 'codex'] as const).flatMap(t => {
    const { five, week } = core.usage(t), l = five ?? week
    return l ? [h('span', { class: 'ag-usage', title: `${agentNames[t]} ${five ? '5시간' : '주간'} 사용량, ${resetText(l)}` }, `${t === 'claude' ? 'Claude' : 'Codex'} ${five ? '5시간' : '주간'}`, bar(l), `${Math.round(l.used)}%`)] : []
  })
  el.replaceChildren(...parts.length ? parts : ['에이전트 사용량'])
  el.title = parts.length ? '계정과 사용량 열기' : '아직 읽은 사용량이 없습니다. 눌러서 읽습니다.'
}
