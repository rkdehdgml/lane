import { h } from '../dom'
import { fileIcon, icon, warnIcon } from '../icons'
import { base, below, key } from '../paths'
import { popup } from '../popup'
import { problemLine } from './context'
import type { Core } from './core'
import { endSession } from './grid'
import type { Here } from './host'
import { agentIcon, button, once, stateOf } from './marks'
import { agentNames, type Question, type Session } from './session'

const asks: Record<string, string> = { Bash: '명령 실행을 허용할까요?', PowerShell: '명령 실행을 허용할까요?', Edit: '파일 수정을 허용할까요?', Write: '파일 쓰기를 허용할까요?', MultiEdit: '파일 수정을 허용할까요?', NotebookEdit: '노트북 수정을 허용할까요?', WebFetch: '웹 주소 읽기를 허용할까요?', WebSearch: '웹 검색을 허용할까요?' }
export const askTitle = (tool: string) => asks[tool] ?? (tool ? `${tool} 사용을 허용할까요?` : '세션이 묻고 있습니다')
/** The same as the name of a thing to do. */
export const askShort = (tool: string) => askTitle(tool).replace(/[을를] 허용할까요\?$/, ' 허용')
/** The question in full, and what a person may answer to it. */
export const askCard = (title: string, text: string, answer: ((allow: boolean) => void) | null, elsewhere: () => void) => h('div', { class: text.length <= 60 && !text.includes('\n') ? 'ag-ask short' : 'ag-ask', role: 'group', 'aria-label': title }, h('div', { class: 'ag-what' }, h('b', null, title), h('pre', { tabindex: '0' }, text)),
  h('div', { class: 'buttons' }, ...answer ? [button('거절', once(() => answer(false))), button('이번만 허용', once(() => answer(true)), { main: true })] : [button('터미널에서 답하기', elsewhere, { main: true })]))

/** The session beside the code: its terminal, its question and a field to write to it. */
export class Side {
  private head = h('header', { class: 'ag-head' })
  private term = h('div', { class: 'ag-term' })
  private question = h('div')
  private chips = h('div', { class: 'ag-with' })
  private input = h('textarea', { rows: '1', spellcheck: 'false' })
  private button = button('보내기', () => this.send(), { main: true, icon: 'send' })
  private why = h('small', { class: 'dim', hidden: true })
  private box = h('div', { class: 'ag-say' }, this.chips, h('div', { class: 'ag-line' }, this.input, this.button), this.why)
  private empty = h('div', { class: 'ag-empty' }, h('p', null, '열린 세션이 없습니다. 새 세션을 열면 코드 옆에 나옵니다.'), button('새 세션', () => this.newSession(), { main: true, icon: 'plus' }))
  readonly el = h('section', { class: 'ag-side', 'aria-label': '에이전트 세션' })
  private asked: Question | null = null
  private pinned: Here | null = null
  private without = new Set<'file' | 'problems'>()
  private drafts = new Map<Session, string>()
  private last: Session | null = null
  constructor(private core: Core, private newSession: () => void) {
    this.input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send() } })
    this.input.addEventListener('input', () => this.enable())
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { if (this.last?.console?.el.parentElement === this.term) this.last.console.resize() }).observe(this.term)
  }
  /** The session shown: the one in use, or the one that needs a person most. */
  get now() { const c = this.core; return c.picked ??= c.sessions.find(s => s.state === 'waiting') ?? c.sessions.at(-1) ?? null }
  pin(here: Here) { this.pinned = here; this.without.delete('file'); this.context() }
  private enable() { const s = this.last, why = s?.blocked ?? ''; this.why.textContent = why; this.why.hidden = !why; this.button.disabled = !!why || !this.input.value.trim() }

  draw(force = false) {
    if (!force && !this.el.isConnected) return
    const { core } = this, s = this.now
    if (this.last !== s) { if (this.last) this.drafts.set(this.last, this.input.value); this.input.value = s ? this.drafts.get(s) ?? '' : ''; if (s) this.drafts.delete(s); this.last = s; this.asked = null; this.question.replaceChildren(); this.context() }
    if (!s) { this.el.replaceChildren(this.empty); return }
    if (this.box.parentElement !== this.el) this.el.replaceChildren(this.head, this.term, this.question, this.box)
    this.head.replaceChildren(agentIcon(s.agent), h('button', { class: 'ag-name', title: '다른 세션 보기', onclick: (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); core.go(async () => { const o = await popup('세션', core.sessions.map(s => ({ text: s.name, side: base(s.root), icon: agentIcon(s.agent), value: s })), { x: r.left, y: r.bottom + 4 }); if (o) { core.picked = o; core.changed() } }) } }, h('b', null, s.name), core.sessions.length > 1 ? icon('down', 12) : null),
      h('span', { class: 'dim' }, s.agent === 'shell' ? base(s.root) : agentNames[s.agent]), stateOf(s), h('button', { class: 'tool small ag-quiet', title: '세션 끝내기', 'aria-label': `${s.name} 세션 끝내기`, onclick: () => core.go(() => endSession(core, s)) }, icon('close', 12)))
    if (s.console && s.console.el.parentElement !== this.term) { this.term.replaceChildren(s.console.el); s.console.resize() }
    if (this.asked !== s.question) {
      const q = this.asked = s.question
      this.question.replaceChildren(...q ? [askCard(askTitle(q.tool), q.text, q.here ? allow => core.go(() => core.answer(s, q, allow)) : null, () => s.console?.focus())] : [])
    }
    this.input.placeholder = `${s.name} 세션에 보낼 말`
    this.input.setAttribute('aria-label', this.input.placeholder)
    this.enable()
  }
  /** What goes along with the next text: only what the settings let agents see and what was not taken out. */
  private along() {
    const { need, prefs } = this.core, s = this.last
    if (!s || s.agent === 'shell') return { file: null, problems: [] }
    const here = this.pinned ?? need.here(), mine = here && key(here.path).startsWith(key(s.root))
    return { file: prefs.now.sees.file && mine && !this.without.has('file') ? here : null, problems: prefs.now.sees.problems && key(need.root()) === key(s.root) && !this.without.has('problems') ? need.problems() : [] }
  }
  context() {
    const { file, problems } = this.along()
    const chip = (what: 'file' | 'problems', sign: Element, text: string) => h('span', { class: 'ag-chip' }, sign, text, h('button', { title: '함께 보내지 않기', 'aria-label': `${text} 빼기`, onclick: () => { this.without.add(what); if (what === 'file') this.pinned = null; this.context() } }, icon('close', 10)))
    this.chips.replaceChildren(...file ? [chip('file', fileIcon(file.path), `${base(file.path).replace(/\.java$/, '')} ${file.text && file.to > file.line ? `${file.line}~${file.to}` : file.line}줄`)] : [], ...problems.length ? [chip('problems', warnIcon(14), `Problems ${problems.length}개`)] : [])
  }
  /** The text with what goes along below it. */
  message(text: string) {
    const { file, problems } = this.along(), root = this.last?.root ?? '', more: string[] = []
    if (file) more.push(`열린 파일: ${below(root, file.path)}:${file.line}${file.text ? `\n고른 부분:\n${file.text.slice(0, 4000)}` : ''}`)
    if (problems.length) more.push(`Problems ${problems.length}개:\n${problems.slice(0, 50).map(p => '- ' + problemLine(root, p)).join('\n')}`)
    return more.length ? `${text}\n\n[IDE에서 함께 보냄]\n${more.join('\n')}` : text
  }
  private send() {
    const s = this.last, text = this.input.value.trim()
    if (!s || !text) return
    // Enter did nothing: say why, as the text looks sent otherwise.
    if (s.blocked) { this.core.need.tell(`보내지 않았습니다. ${s.blocked}`); return }
    const all = this.message(text), { pinned } = this
    // Empty at once: a second Enter finds nothing to send, and what is typed from now on is the next text.
    this.input.value = ''
    this.pinned = null; this.without.clear()
    this.context(); this.enable()
    this.core.go(async () => {
      try { await this.core.send(s, all) } catch (e) {
        // Nothing a person wrote gets lost.
        const both = (later: string) => later.trim() ? `${text}\n${later}` : text
        if (this.last === s) { this.input.value = both(this.input.value); this.pinned ??= pinned; this.context(); this.enable() } else this.drafts.set(s, both(this.drafts.get(s) ?? ''))
        throw e
      }
    })
  }
}
