import { h } from '../dom'
import { folderIcon, icon } from '../icons'
import { ask } from '../layers'
import { base, key } from '../paths'
import { errorText } from '../types'
import type { Core } from './core'
import { agentIcon, button, cellsIcon, sessionRow, stateOf, vcsNames } from './marks'
import { agentNames, type Session } from './session'

/** Ends a session; an agent that may still be needed is asked about first. */
export async function endSession(core: Core, s: Session) {
  if (s.agent !== 'shell' && !s.gone && s.code === null && !await ask('세션을 끝낼까요?', `${s.name} 세션의 대화가 끝납니다. 고친 파일은 그대로 남습니다.`, [{ text: '끝내기', value: true, main: true }, { text: '취소', value: false }], false)) return
  await core.close(s)
}

/** What kind of version control a folder has, and how many files are changed; asked anew by `look`. */
export class Vcs {
  private all = new Map<string, { kind: keyof typeof vcsNames; changes: number | null; why: string }>()
  constructor(private core: Core) {}
  of(root: string) { return this.all.get(key(root)) }
  async look(root: string) {
    const { files } = this.core.need
    let now: { kind: keyof typeof vcsNames; changes: number | null; why: string }
    const has = await files.list(root, true).then(l => (n: string) => l.some(x => x.name === n), () => () => false), svn = has('.svn') && !has('.git')
    // A folder of SVN may lie inside of a repository of Git.
    try { if (svn) throw 0; const s = await files.git.status(root); now = s.top ? { kind: 'git', changes: s.changes.length, why: '' } : { kind: 'none', changes: null, why: '형상관리에 연결하지 않은 폴더입니다.' } } catch (e) {
      now = { kind: svn ? 'svn' : 'none', changes: null, why: svn ? 'SVN에서 바뀐 파일 수는 변경 화면에서 봅니다.' : errorText(e) }
    }
    this.all.set(key(root), now)
    this.core.changed()
  }
}

/** One terminal with its name above it. The frame stays, so that the terminal keeps the focus. */
class Cell {
  private head = h('header', { class: 'ag-head' })
  private body = h('div', { class: 'ag-term' })
  readonly el = h('section', { class: 'ag-cell' }, this.head, this.body)
  constructor(private core: Core, readonly s: Session) {
    this.el.addEventListener('pointerdown', () => { if (core.picked !== s) { core.picked = s; core.changed() } }, true)
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => s.console?.resize()).observe(this.body)
  }
  draw(on: boolean) {
    const { s, core } = this
    this.el.classList.toggle('on', on)
    this.el.setAttribute('aria-label', s.name)
    this.head.replaceChildren(agentIcon(s.agent), h('b', null, s.name), h('span', { class: 'dim' }, s.agent === 'shell' ? base(s.root) : agentNames[s.agent]), stateOf(s),
      h('button', { class: 'tool small ag-quiet', title: '세션 끝내기', 'aria-label': `${s.name} 세션 끝내기`, onclick: () => core.go(() => endSession(core, s)) }, icon('close', 12)))
    if (s.console && s.console.el.parentElement !== this.body) { this.body.replaceChildren(s.console.el); s.console.resize() }
  }
}

type Filter = 'all' | 'waiting' | 'done'
/** All sessions beside each other. */
export class Grid {
  private side = h('div', { class: 'ag-list' })
  private chips = h('div', { class: 'ag-chips' })
  private bar = h('div', { class: 'ag-bar' })
  private cells = h('div', { class: 'ag-cells' })
  readonly el = h('div', { class: 'ag-page' },
    h('section', { class: 'panel ag-left', 'aria-label': '에이전트' }, h('h1', null, '에이전트'), this.chips, this.side,
      h('div', { class: 'ag-foot' }, button('진행 중인 흐름 보기', () => this.core.need.show('flows'), { icon: 'flow' }), button('새 세션', () => this.open.newSession(), { main: true, icon: 'plus' }))),
    h('div', { class: 'ag-col' }, this.bar, this.cells))
  private filter: Filter = 'all'
  private count: 1 | 2 | 4 = 4
  private made = new Map<Session, Cell>()
  constructor(private core: Core, readonly vcs: Vcs, private open: { newSession(): void; side(s: Session | null): void }) {}
  shown() { for (const r of this.roots()) void this.vcs.look(r); this.draw(true) }
  private roots() { const seen = new Set<string>(); return [...this.core.sessions.map(s => s.root), this.core.need.root()].filter(r => r && !seen.has(key(r)) && seen.add(key(r))) }
  /** The session in use and those that wait for a person are always in sight; the rest fill up, the newest first. */
  visible(): Session[] {
    const all = this.core.sessions, on = this.core.picked
    const first = [...all].reverse().sort((a, b) => rank(b) - rank(a)).slice(0, this.count)
    function rank(s: Session) { return s === on ? 2 : s.state === 'waiting' ? 1 : 0 }
    return all.filter(s => first.includes(s))
  }
  draw(force = false) {
    if (!force && !this.el.isConnected) return
    const { core } = this, n = (f: Filter) => core.sessions.filter(s => s.state === f).length
    const tab = (text: string, on: boolean, run: () => void, sign: Element | null = null) => h('button', { class: on ? 'ag-tab on' : 'ag-tab', 'aria-pressed': String(on), onclick: run }, sign, text)
    this.chips.replaceChildren(...([['all', '전체'], ['waiting', `대기 ${n('waiting')}`], ['done', `완료 ${n('done')}`]] as const).map(([f, t]) => tab(t, this.filter === f, () => { this.filter = f; this.draw() })))
    const list = core.sessions.filter(s => this.filter === 'all' || s.state === this.filter), groups = this.roots().map(r => ({ r, all: list.filter(s => key(s.root) === key(r)) })).filter(g => g.all.length)
    this.side.replaceChildren(...groups.flatMap(({ r, all }) => [
      h('div', { class: 'ag-project', title: r }, folderIcon(), h('b', null, base(r)), h('span', { class: 'dim' }, this.vcs.of(r) ? vcsNames[this.vcs.of(r)!.kind] : '')),
      ...all.map(s => sessionRow(s, s === core.picked, () => { core.picked = s; if (s.state === 'waiting') this.open.side(s); else { core.changed(); s.console?.focus() } })),
    ]), ...groups.length ? [] : [h('p', { class: 'ag-empty' }, core.sessions.length ? '이 상태의 세션이 없습니다.' : '열린 세션이 없습니다. 아래 새 세션을 누르세요.')])
    const root = core.picked?.root ?? core.need.root(), v = this.vcs.of(root)
    this.bar.replaceChildren(...([4, 2, 1] as const).map(c => tab(`${c}칸`, this.count === c, () => { this.count = c; this.draw() }, cellsIcon(c))), h('span', { class: 'gap' }),
      button('코드와 함께 보기', () => this.open.side(null), { icon: 'code' }),
      button(v?.changes != null ? `바뀐 파일 ${v.changes}개` : '바뀐 파일', () => core.need.showChanges(undefined, root), { icon: 'branch', title: v?.why }))
    this.cells.className = `ag-cells n${this.count}`
    for (const s of this.made.keys()) if (!core.sessions.includes(s)) this.made.delete(s)
    const show = this.visible().map(s => { let c = this.made.get(s); if (!c) this.made.set(s, c = new Cell(core, s)); return c })
    if (!show.length) { this.cells.replaceChildren(h('p', { class: 'ag-empty' }, '새 세션을 열면 터미널이 여기에 나옵니다.')); return }
    // Only a real change touches the frames: a terminal taken out and put back would lose the focus.
    if (show.length !== this.cells.children.length || show.some((c, i) => this.cells.children[i] !== c.el)) { const at = document.activeElement; this.cells.replaceChildren(...show.map(c => c.el)); if (at instanceof HTMLElement && this.cells.contains(at)) at.focus({ preventScroll: true }) }
    for (const c of show) c.draw(c.s === core.picked)
  }
}
