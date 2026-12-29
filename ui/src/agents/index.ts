import { dots } from '../popup'
import './agents.css'
import { h } from '../dom'
import { failIcon, icon, warnIcon } from '../icons'
import { ask } from '../layers'
import { errorText } from '../types'
import { base, key } from '../paths'
import { accounts, drawUsage } from './accounts'
import { agentPrefs } from './agentprefs'
import { Attention, type Item } from './attention'
import { Chat } from './chat'
import { type Alert, Core } from './core'
import { Flows } from './flows'
import { Grid, Vcs } from './grid'
import type { AgentsNeeds, Screen } from './host'
import { agentIcon, button, sessionRow } from './marks'
import { newSession } from './newsession'
import { Notes } from './notes'
import type { Session } from './session'
import type { Kept } from './prefs'
import { askShort, Side } from './side'
export type { AgentsHost, AgentsNeeds, Here, OpenDoc, Problem, Screen } from './host'
export type { Alert } from './core'

export type AgentCommand = 'newSession' | 'agents' | 'sendFile' | 'workflow' | 'flows' | 'chat' | 'accounts' | 'notes' | 'agentPrefs'
/** Everything about agents behind one door. Nothing runs before a person asks for it. */
export class Agents {
  readonly core: Core
  private vcs: Vcs
  private grid: Grid
  private side: Side
  private attention: Attention
  private flows: Flows
  private chat: Chat
  private notes: Notes
  private list = h('div', { class: 'ag-list' })
  /** the panel at the lower right of the main window */
  readonly panel = h('section', { class: 'panel ag-panel', 'aria-label': '에이전트' }, h('div', { class: 'phead' }, icon('grid', 15), '에이전트', h('span', { class: 'gap' }), dots('에이전트 메뉴', () => [{ text: '새 세션…', side: 'Ctrl+N', value: () => this.newSession() }, { text: '세션 나눠 보기', value: () => this.commands.agents() }, { text: '계정과 사용량', cut: true, value: () => this.commands.accounts() }])), this.list, h('div', { class: 'ag-foot' }, button('새 세션', () => this.newSession(), { icon: 'plus' })))
  /** the use of the limits in the status line; a click opens the accounts */
  readonly usage = h('button', { class: 'ag-usages', onclick: () => this.commands.accounts() })
  /** "확인" at the top, with the number of things that wait */
  readonly button: HTMLButtonElement
  /** What to put on screen for each name that `need.show` is called with. */
  readonly screens: Record<Exclude<Screen, 'agentPrefs'>, HTMLElement>
  readonly commands: Record<AgentCommand, () => void>
  /** Called after every change, for whatever else shows the number of things that wait. */
  onchange: () => void = () => undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private marks: Promise<typeof import('./hunks')> | null = null
  private seen = ''
  constructor(private need: AgentsNeeds) {
    const core = this.core = new Core(need)
    this.vcs = new Vcs(core)
    const side = (s: Session | null) => { if (s) core.picked = s; core.changed(); need.show('side') }
    this.grid = new Grid(core, this.vcs, { newSession: () => this.newSession(), side })
    this.side = new Side(core, () => this.newSession())
    this.flows = new Flows(core)
    this.chat = new Chat(core, a => this.flows.take(a))
    this.notes = new Notes(core, { session: n => this.newSession(n), flow: a => this.flows.take(a), open: s => this.go(s) })
    this.attention = new Attention(() => this.waiting())
    this.button = this.attention.button
    this.screens = { agents: this.grid.el, side: this.side.el, workflow: this.flows.el, flows: this.flows.home, chat: this.chat.el, notes: this.notes.el }
    const show = (s: Screen) => () => need.show(s)
    this.commands = {
      newSession: () => this.newSession(), agents: show('agents'), workflow: show('workflow'), flows: show('flows'), chat: show('chat'), notes: show('notes'),
      accounts: () => this.known(() => accounts(core)), agentPrefs: () => this.known(() => agentPrefs(core, () => accounts(core))),
      sendFile: () => {
        const here = need.here()
        if (!here) { need.tell('편집기에 열린 파일이 없습니다.'); return }
        if (!core.sessions.some(s => s.agent !== 'shell')) { need.tell('보낼 세션이 없습니다. 새 세션을 먼저 여세요.'); this.newSession(); return }
        if (this.side.now?.agent === 'shell') core.picked = core.sessions.filter(s => s.agent !== 'shell').at(-1)!
        need.show('side'); this.side.draw(true); this.side.pin(here)
      },
    }
    core.onwrite = (_, files) => { void need.disk(files).then(() => { this.seen = ''; this.look() }, () => undefined); this.recount() }
    core.onstate = (s, was) => { this.flows.moved(s); if (s.state === 'done' && was !== 'done') this.recount() }
    core.hear(() => this.draw())
    this.draw()
    this.loaded = this.load().catch(e => need.tell(errorText(e))).finally(() => { this.loaded = null })
  }
  /** Reads what was kept, and what other windows of Lane did to it since. Asks no program and starts none. Called by itself at the start and when a screen that shows it opens. */
  async load() { await Promise.all(this.kept.map(k => k.load())); this.core.changed() }
  private loaded: Promise<void> | null = null
  private get kept(): Kept<object>[] { return [this.core.prefs, this.flows.flows, this.flows.runs, this.chat.bots, this.chat.rooms] as unknown as Kept<object>[] }
  /** A window that copies the settings has to wait until there are some. */
  private known(run: () => void) { if (this.loaded) void this.loaded.then(run); else run() }

  /** True while a note is being written on screen: then "저장" is meant for it. */
  get editingNote() { return this.notes.editable }
  /** Saves the note that is being written; false when there is none on screen. */
  saveHere(): boolean { return this.notes.saveHere() }

  /** Everything that waits for a person now. */
  waiting(): Item[] {
    const { core } = this
    return [...core.sessions.filter(s => s.state === 'waiting').map((s): Item => ({ sign: agentIcon(s.agent), title: `${s.name}: ${askShort(s.question?.tool ?? '')}`, text: `${base(s.root)}, ${s.question?.text.split('\n')[0] ?? ''}`, button: '가서 보기', run: () => this.go(s) })),
      ...this.flows.waiting(), ...this.chat.waiting(), ...core.alerts.map((a): Item => ({ sign: a.icon === 'fail' ? failIcon(24) : a.icon === 'warn' ? warnIcon(24) : a.icon, title: a.title, text: a.text, button: a.button, run: a.run, ide: true }))]
  }
  /** Something of the program that a person should look at, for instance a failed test. The same id replaces the one before. */
  alert(a: Alert) { this.core.alert(a) }
  calm(id: string) { this.core.calm(id) }
  testsFailed(title: string, text: string) { this.alert({ id: 'tests', icon: 'fail', title, text, button: '결과 보기', run: () => this.need.showTests() }) }
  testsPassed() { this.calm('tests') }

  open(s: Session) { this.go(s) }
  private go(s: Session) { this.core.picked = s; this.core.changed(); this.need.show(s.state === 'waiting' ? 'side' : 'agents') }
  private newSession(note: { name: string; path: string; text: string } | null = null) { this.known(() => newSession(this.core, this.vcs, note, () => this.need.show('agents'))) }
  /** A screen is on the page now. */
  shown(screen: Screen) {
    if (screen !== 'agents' && screen !== 'side' && !this.loaded) void this.load().catch(() => undefined)
    if (screen === 'agents') this.grid.shown(); else if (screen === 'side') { this.side.draw(true); this.side.context(); this.seen = ''; this.look() } else if (screen === 'workflow') this.flows.draw(true); else if (screen === 'flows') this.flows.drawHome(true); else if (screen === 'chat') this.chat.draw(true); else if (screen === 'notes') this.notes.shown(); else agentPrefs(this.core, () => accounts(this.core))
  }
  private draw() {
    const { core } = this
    this.list.replaceChildren(...core.sessions.map(s => sessionRow(s, false, () => this.go(s))), ...core.sessions.length ? [] : [h('p', { class: 'ag-empty' }, '열린 세션이 없습니다.')])
    drawUsage(core, this.usage)
    this.attention.draw(); this.grid.draw(); this.side.draw(); this.flows.draw(); this.flows.drawHome(); this.chat.draw(); this.notes.follow(); this.notes.drawWork()
    this.onchange()
  }
  private counting: ReturnType<typeof setTimeout> | undefined
  private recount() { clearTimeout(this.counting); this.counting = setTimeout(() => { for (const r of new Set(this.core.sessions.map(s => s.root))) void this.vcs.look(r) }, 800) }

  /** Call when the cursor, the file in the editor, its problems or the project changed. Cheap: it waits for a pause. */
  look() { clearTimeout(this.timer); this.timer = setTimeout(() => { if (this.side.el.isConnected) this.side.context(); void this.markHere().catch(() => undefined) }, 250) }
  private async markHere() {
    const { core, need } = this, path = need.here()?.path ?? '', doc = path ? need.doc(path) : null
    if (!doc) { this.seen = ''; return }
    const wrote = core.sessions.filter(s => [...s.files].some(f => key(f) === key(path))), s = wrote.find(s => s === core.picked) ?? wrote.at(-1), id = `${key(path)} ${s?.id ?? ''}`
    if (id === this.seen || !s && !this.marks) return
    this.seen = id
    const file = s ? [...s.files].find(f => key(f) === key(path))! : '', hunks = await (this.marks ??= import('./hunks')), sides = s ? await need.host.changes(s.id, file) : null, now = need.doc(path)
    if (!now) return
    const spec = hunks.mark(now.state, s && sides ? { name: s.name, base: sides.old, now: sides.new, run: {
      agent: s.agent,
      // What counts for the session is the file on the disk, without what is unsaved here.
      keep: b => { const text = need.doc(path)?.state.doc.toString() ?? b; core.go(async () => { const now = await need.host.changes(s.id, file); if (now) await need.host.settle(s.id, file, hunks.rebase(b, text, now.new)) }) }, clean: () => !need.doc(path)?.dirty,
      // A file that had nothing unsaved is saved again, so that the change is gone on the disk too.
      undone: clean => core.go(() => clean ? need.doc(path)?.save() : undefined),
    } } : null)
    if (spec) now.apply(spec)
  }

  /** Asked before the window closes; false keeps it open. */
  async mayClose() {
    const n = this.core.sessions.filter(s => s.agent !== 'shell' && s.code === null && !s.gone && (s.state === 'working' || s.state === 'waiting')).length + this.chat.running
    if (n && !await ask('일하는 에이전트가 있습니다', `세션과 봇 ${n}개가 아직 일하고 있습니다. 닫으면 그 일이 멈춥니다.`, [{ text: '닫기', value: true }, { text: '취소', value: false, main: true }], false)) return false
    if (!await this.notes.mayClose()) return false
    for (const k of this.kept) if (k.trouble) k.save()
    await this.written()
    const lost = this.kept.find(k => k.trouble)
    return !lost || ask('저장하지 못한 내용이 있습니다', `대화방, 워크플로, 에이전트 설정에서 바꾼 내용이 아직 저장되지 않았습니다. 닫으면 사라집니다.\n\n${lost.trouble}`, [{ text: '닫기', value: true }, { text: '취소', value: false, main: true }], false)
  }
  /** Waits for the disk, but a disk that hangs does not keep the window open. */
  private written() { return Promise.race([Promise.all(this.kept.map(k => k.flush())), new Promise(done => setTimeout(done, 3000))]) }
  async dispose() {
    clearTimeout(this.timer); clearTimeout(this.counting)
    this.chat.stopAll()
    await Promise.all([...this.core.sessions].map(s => this.core.close(s)))
    await Promise.race([this.chat.settled(), new Promise(done => setTimeout(done, 1000))])
    await this.written()
  }
}
