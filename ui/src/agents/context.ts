import { below, key } from '../paths'
import type { AgentsNeeds, Problem, Tooling } from './host'
import type { Prefs } from './prefs'

/** What of the project goes along with a session. */
export interface Give { file?: boolean; problems?: boolean; route?: boolean; tables?: boolean; server?: boolean; guide?: Tooling; note?: { name: string; text: string } }
export const problemLine = (root: string, p: Problem) => `${below(root, p.path)}:${p.line} ${p.error ? '오류' : '경고'}: ${p.text.replace(/\s+/g, ' ').trim()}`

/** Writes it down for the agent. What the settings keep from agents never gets in; what is asked for but not there is named in `lack`. */
/** The same program, but only what belongs to this project. */
export function within(need: AgentsNeeds, root: string): AgentsNeeds {
  const mine = (path: string) => key(path).startsWith(key(root) + '\\')
  return { ...need, here: () => { const h = need.here(); return h && mine(h.path) ? h : null }, route: async () => (await need.route()).filter(mine), problems: () => need.problems().filter(p => mine(p.path)) }
}
export async function context(need: AgentsNeeds, prefs: Prefs, root: string, give: Give): Promise<{ text: string; lack: string[] }> {
  const parts: string[] = [], lack: string[] = [], sees = prefs.sees
  const add = (title: string, text: string) => parts.push(`## ${title}\n${text}`)
  const here = need.here()
  if (give.file && sees.file && here) add('열린 파일', `${below(root, here.path)}:${here.line}${here.text ? `\n고른 부분 (${here.line}~${here.to}줄):\n${here.text.slice(0, 4000)}` : ''}`)
  if (give.route) { const all = await need.route().catch(() => []); if (all.length) add('요청 경로에 있는 파일', all.map(p => '- ' + below(root, p)).join('\n')); else lack.push('요청 경로에 있는 파일') }
  if (give.problems && sees.problems) { const all = need.problems(); add('Problems 목록', all.length ? all.slice(0, 100).map(p => '- ' + problemLine(root, p)).join('\n') + (all.length > 100 ? `\n- 그 밖에 ${all.length - 100}개` : '') : '없음') }
  if (give.tables && sees.tables) { const t = await need.tables().catch(() => ''); if (t) add('테이블 정의 (데이터는 없음)', t.slice(0, 30_000)); else lack.push('테이블 정의') }
  if (give.server && sees.server) { const t = need.serverError(); if (t) add('서버 콘솔의 마지막 오류', t.slice(-8000)); else lack.push('서버 콘솔 마지막 오류') }
  if (give.guide) {
    // Each tool reads its own file by itself; the other one is what it would miss.
    const name = give.guide === 'claude' ? 'AGENTS.md' : 'CLAUDE.md', f = await need.files.read(`${root}\\${name}`).catch(() => null)
    if (f) add(`프로젝트의 지침 파일 ${name}`, f.text.slice(0, 40_000))
  }
  if (give.note) add(`노트: ${give.note.name}`, give.note.text.slice(0, 40_000))
  return { text: parts.length ? `# 사용자의 IDE(Lane)가 알려 주는 내용\n프로젝트 폴더: ${root}\n\n${parts.join('\n\n')}` : '', lack }
}
