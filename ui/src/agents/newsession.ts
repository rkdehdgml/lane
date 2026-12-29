import { h } from '../dom'
import { base, key } from '../paths'
import { errorText } from '../types'
import { context } from './context'
import type { Core } from './core'
import { choices, dialog } from './dialog'
import type { Vcs } from './grid'
import type { Agent, Shell, Tooling } from './host'
import { button, check, line, pick, vcsNames } from './marks'
import type { Session } from './session'

export const shellNames: Record<Shell, string> = { powershell: 'PowerShell 7', bash: 'Git Bash', cmd: 'cmd', wsl: 'WSL' }
export const accountName = (core: Core, tool: Tooling, id: string) => core.prefs.now.accounts.find(a => a.tool === tool && a.id === id)?.name ?? `${tool === 'claude' ? 'Claude' : 'Codex'} 기본 계정`
export const accountChoices = (core: Core, tool: Tooling): [string, string][] => ['', ...core.prefs.now.accounts.filter(a => a.tool === tool).map(a => a.id)].map(id => [id, accountName(core, tool, id)])

/** Asks what to start and starts it. `opened` hears the session, or null when it was left. */
export function newSession(core: Core, vcs: Vcs, note: { name: string; path: string; text: string } | null, opened: (s: Session | null) => void) {
  const roots = core.need.projects()
  if (!roots.length) { core.need.tell('세션은 프로젝트 폴더에서 열립니다. 먼저 폴더를 여세요.'); return }
  let root = roots[0]!, agent: Agent = 'claude', shell = core.prefs.now.shell, account = core.prefs.now.used.claude, edited = false, busy = false
  const give = { ide: true, guide: true }
  const name = h('input', { type: 'text', class: 'field', 'aria-label': '세션 이름', spellcheck: 'false', maxlength: '40', oninput: () => { edited = !!name.value.trim() } })
  const form = h('div', { class: 'ag-form' }), wrong = h('div', { class: 'red wrong', role: 'alert' })
  const start = button('세션 열기', () => void go(), { main: true })
  const { close } = dialog('새 세션', 'w720 tall', () => end(null), h('h2', null, '새 세션'), h('p', null, '프로젝트 폴더에서 에이전트나 셸을 바로 띄웁니다.'), form, wrong, h('div', { class: 'buttons' }, button('취소', () => end(null)), start))
  let over = false
  const end = (s: Session | null) => { if (over) return; over = true; close(); opened(s) }
  const draw = () => {
    const off = (id: string) => core.tool(id)?.problem ?? '', alone = agent === 'shell' ? '에이전트가 없어 쓰지 않습니다' : ''
    if (!edited) name.value = core.nextName(agent)
    const tool = agent === 'shell' ? null : agent
    form.replaceChildren(
      line('프로젝트', pick('프로젝트', roots.map(r => [r, [base(r), vcs.of(r) ? vcsNames[vcs.of(r)!.kind] : '', r].filter(Boolean).join(', ')]), root, v => { root = v })),
      line('세션 이름', name),
      h('h3', null, '에이전트'), choices<Agent>('에이전트', [{ value: 'claude', text: 'Claude Code', hint: '코드 수정과 실행', off: off('claude') }, { value: 'codex', text: 'Codex', hint: '검토나 구현', off: off('codex') }, { value: 'shell', text: '셸만', hint: '에이전트 없이', off: '' }], agent, v => { agent = v; account = v === 'shell' ? '' : core.prefs.now.used[v]; draw() }),
      h('h3', null, '셸'), choices<Shell>('셸', (['powershell', 'bash', 'cmd', 'wsl'] as const).map(s => ({ value: s, text: s === 'powershell' ? core.tool(s)?.name ?? shellNames[s] : shellNames[s], hint: '', off: off(s) })), shell, v => { shell = v; draw() }),
      ...tool && core.prefs.now.askAccount && shell !== 'wsl' ? [line('계정', pick('계정', accountChoices(core, tool), account, v => { account = v }))] : [],
      check('지금 열린 파일과 Problems 목록을 함께 알려 주기', give.ide && !alone, v => { give.ide = v }, alone), check('프로젝트의 지침 파일(AGENTS.md, CLAUDE.md) 함께 넣기', give.guide && !alone, v => { give.guide = v }, alone),
      ...note ? [h('p', { class: 'dim' }, `함께 넘길 노트: ${note.name}`)] : [])
  }
  const go = async () => {
    if (busy) return
    const bad = core.tool(agent)?.problem || core.tool(shell)?.problem
    if (bad) { wrong.textContent = `고른 도구를 쓸 수 없습니다: ${bad}`; return }
    busy = true; start.disabled = true; wrong.textContent = ''
    try {
      const mine = key(root) === key(core.need.root())
      const { text } = agent === 'shell' ? { text: '' } : await context(core.need, core.prefs.now, root, { file: give.ide && mine, problems: give.ide && mine, ...give.guide ? { guide: agent } : {}, ...note ? { note } : {} })
      if (over) return
      await core.open({ name: name.value.trim(), agent, shell, root, context: text, account, ...note ? { note: note.path } : {} , placed: end })
    } catch (e) { wrong.textContent = errorText(e) } finally { busy = false; start.disabled = false }
  }
  draw()
  for (const r of roots) if (!vcs.of(r)) void vcs.look(r).then(() => { if (!over) draw() })
  void core.loadTools().then(() => { if (over) return; if (core.tool(agent)?.problem) agent = core.tool('codex')?.problem ? 'shell' : 'codex'; if (core.tool(shell)?.problem) shell = (['powershell', 'cmd'] as const).find(s => !core.tool(s)?.problem) ?? shell; draw() }, e => { if (!over) wrong.textContent = errorText(e) })
}
