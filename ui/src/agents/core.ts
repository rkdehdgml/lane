import { josa } from '../josa'
import { key } from '../paths'
import type { Limit, Agent, AgentEvent, AgentsNeeds, Shell, Terminalish, Tool, Tooling } from './host'
import { errorText, type TermHost } from '../types'
import { Kept, type Prefs, readPrefs } from './prefs'
import { agentNames, Session, type State } from './session'

export interface Usage { five: Limit | null; week: Limit | null }
/** Something else than an agent that a person has to look at. */
export interface Alert { id: string; icon: 'warn' | 'fail' | 'branch'; title: string; text: string; button: string; run(): void }
export interface Start { name: string; agent: Agent; shell: Shell; root: string; context?: string; prompt?: string; account?: string; login?: boolean; note?: string; step?: string; /** runs this instead of an agent or a shell */ command?: { command: string[]; env?: Record<string, string> }; /** brings it on screen before it starts, so that its first lines get the right width */ placed?(s: Session): void }

/** Within one window the use only grows, and sessions at rest repeat old numbers. */
export function newer(old: Limit | null, now: Limit | null): Limit | null {
  if (!now || !old) return now ?? old
  if (Math.abs(now.resets - old.resets) > 60) return now.resets > old.resets ? now : old
  return now.used >= old.used ? now : old
}
/** The same account on Windows and in WSL counts apart: Lane cannot know whether they are one. */
export const usageKey = (tool: Tooling, account: string, wsl: boolean) => `${tool}:${wsl ? 'wsl' : account}`

/** What all screens share: the sessions, the settings, the limits and the alerts. */
export class Core {
  readonly sessions: Session[] = []
  readonly prefs: Kept<Prefs>
  readonly alerts: Alert[] = []
  tools: Tool[] = []
  /** the session shown beside the code */
  picked: Session | null = null
  private limits = new Map<string, Usage>()
  private warned = new Set<string>()
  private ears = new Set<() => void>()
  private last = 0
  private due = false
  private listening: Promise<void> | null = null
  /** hears files a session has written */
  onwrite: (s: Session, files: string[]) => void = () => undefined
  onstate: (s: Session, was: State) => void = () => undefined
  constructor(readonly need: AgentsNeeds) { this.prefs = new Kept<Prefs>('prefs', readPrefs, need.host, need.tell); this.prefs.onread = () => this.changed(); this.watchPresses() }

  /** A click is a press and a release: a button made anew between the two never hears it. Drawing waits for the release. */
  private held = false
  private missed = false
  private watchPresses() {
    let late: ReturnType<typeof setTimeout> | undefined
    const free = () => { clearTimeout(late); this.held = false; if (this.missed) { this.missed = false; this.changed() } }
    document.addEventListener('mousedown', () => { this.held = true; clearTimeout(late); late = setTimeout(free, 1500) }, true)
    // The click itself comes right after the release.
    for (const e of ['mouseup', 'dragend']) document.addEventListener(e, () => { clearTimeout(late); late = setTimeout(free) }, true)
  }
  /** True while a mouse button is down; what was to be drawn is drawn after it. */
  waits() { if (this.held) this.missed = true; return this.held }

  hear(run: () => void) { this.ears.add(run) }
  /** Many things may change at once; they are drawn once. */
  changed() { if (this.due) return; this.due = true; queueMicrotask(() => { this.due = false; if (!this.waits()) for (const run of this.ears) run() }) }
  /** Runs something a person asked for and shows what goes wrong. */
  readonly go = (run: () => unknown) => { void (async () => { try { await run() } catch (e) { this.need.tell(errorText(e)) } })() }
  setPrefs(change: Partial<Prefs>) { Object.assign(this.prefs.now, change); this.prefs.save(); this.changed() }
  async loadTools() { this.tools = await this.need.host.tools(); this.changed(); return this.tools }
  tool(id: string) { return this.tools.find(t => t.id === id) }

  usage(tool: Tooling, account = this.prefs.now.used[tool], wsl = false): Usage {
    const u = this.limits.get(usageKey(tool, account, wsl)), live = (l: Limit | null | undefined) => l && l.resets * 1000 > Date.now() ? l : null
    return { five: live(u?.five), week: live(u?.week) }
  }
  measured(tool: Tooling, account: string, wsl: boolean, u: Usage) {
    const id = usageKey(tool, account, wsl), old = this.usage(tool, account, wsl), now = { five: newer(old.five, u.five), week: newer(old.week, u.week) }
    this.limits.set(id, now)
    if (this.prefs.now.warn) for (const [name, l] of [['5시간', now.five], ['주간', now.week]] as const) {
      const mark = `${id} ${name} ${l && Math.round(l.resets / 600)}`
      if (l && l.used > 80 && !this.warned.has(mark)) { this.warned.add(mark); this.need.tell(`${agentNames[tool]} ${name} 사용량이 ${Math.round(l.used)}%입니다.`) }
    }
    this.changed()
  }
  /** Asks Codex itself; Claude Code only tells the limits to its sessions. */
  async measureCodex(account = this.prefs.now.used.codex) { const a = await this.need.host.account('codex', account); this.measured('codex', account, false, a); return a }

  private listen() {
    return this.listening ??= this.need.host.listen(e => this.heard(e)).catch(e => { this.listening = null; throw e })
  }
  private heard(e: AgentEvent) {
    const s = this.sessions.find(s => s.id === e.session)
    if (!s) return
    if (e.kind === 'limits') { this.measured('claude', s.account, s.shell === 'wsl', e); return }
    s.heard(e)
    if (e.kind === 'did' && e.files.length) {
      this.onwrite(s, e.files)
      const mine = new Set(this.need.unsaved().map(key))
      if (this.prefs.now.notify.same) for (const f of e.files) {
        const other = this.sessions.find(o => o !== s && [...o.files].some(x => key(x) === key(f)))
        if (mine.has(key(f)) || other) this.sameFile(s, f, mine.has(key(f)) ? '나' : `${other!.name} 세션`)
      }
      this.changed()
    }
  }
  private sameFile(s: Session, path: string, who: string) {
    const name = path.split(/[\\/]/).pop()!, id = `same ${key(path)}`, fresh = !this.alerts.some(a => a.id === id)
    this.alert({ id, icon: 'warn', title: `${josa(name, '을')} 함께 고침`, text: `${josa(who, '과')} ${s.name} 세션이 같은 파일을 고쳤습니다`, button: '비교', run: () => { this.calm(id); this.need.showChanges(path) } })
    if (fresh) this.need.tell(`${josa(who, '과')} ${s.name} 세션이 ${josa(name, '을')} 함께 고쳤습니다.`)
  }
  alert(a: Alert) { this.calm(a.id); this.alerts.push(a); this.changed() }
  calm(id: string) { const i = this.alerts.findIndex(a => a.id === id); if (i >= 0) { this.alerts.splice(i, 1); this.changed() } }

  nextName(agent: Agent) { const base = agent === 'claude' ? 'Claude' : agent === 'codex' ? 'Codex' : '셸'; for (let n = 1; ; n++) if (!this.sessions.some(s => s.name === `${base} ${n}`)) return `${base} ${n}` }
  /** Starts a session. It is in the list at once, so its terminal is on screen when the first text comes. */
  async open(o: Start): Promise<Session> {
    if (o.agent === 'claude') await this.listen()
    const wsl = o.shell === 'wsl', tool = o.agent === 'shell' ? null : o.agent, account = tool && !wsl ? o.account ?? this.prefs.now.used[tool] : ''
    const s = new Session(`s${Date.now().toString(36)}${++this.last}`, o.name || this.nextName(o.agent), o.agent, o.shell, o.root, account, (s, was) => this.moved(s, was))
    s.note = o.note ?? ''; s.step = o.step ?? ''
    if (o.login) { s.ready = false; s.login = true }
    const ready = o.command ? { env: {}, ...o.command } : await this.need.host.prepare({ session: s.id, agent: o.agent, shell: o.shell, dir: o.root, context: o.context ?? '', prompt: o.prompt ?? '', account, login: !!o.login })
    const { term } = this.need.files, seen = new TextDecoder()
    s.console = await this.make({ shell: () => term.shell(), start: async (command, dir, env, cols, rows, hear, end) => {
      const t = await term.start(command, dir, env, cols, rows, b => { s.shown(seen.decode(b, { stream: true })); hear(b) }, code => { s.ended(code); end(code) })
      return { id: t.id, pid: t.pid, drawn: n => t.drawn(n), resize: (c, r) => t.resize(c, r), stop: () => t.stop(), write: x => { s.typed(x); return t.write(x).catch(e => { s.unsent = errorText(e); throw e }) } }
    } })
    // Also when the terminal could not start at all.
    s.console.onend = code => { if (s.code === null) s.ended(code) }
    this.sessions.push(s)
    this.picked = s
    this.changed()
    o.placed?.(s)
    await new Promise<void>(done => setTimeout(done))
    await s.console.run({ command: ready.command, dir: o.root, env: ready.env ?? {} })
    s.open = true
    this.changed()
    return s
  }
  private async make(term: TermHost): Promise<Terminalish> {
    if (this.need.makeConsole) return this.need.makeConsole(term)
    const { Pane } = await import('./pane')
    return new Pane({ term, open: (n, l) => this.need.openNamed(n, l) })
  }
  private moved(s: Session, was: State) {
    const n = this.prefs.now.notify
    if (s.state !== was) {
      if (s.state === 'waiting' && n.wait) this.need.tell(`${s.name} 세션이 허용을 기다립니다.`)
      if (s.state === 'done' && n.done) this.need.tell(`${s.name} 세션이 작업을 마쳤습니다.`)
      if (s.state === 'done' && s.agent === 'codex' && s.shell !== 'wsl') void this.measureCodex(s.account).catch(() => undefined)
    }
    this.onstate(s, was)
    this.changed()
  }
  async close(s: Session) {
    const i = this.sessions.indexOf(s)
    if (i < 0) return
    this.sessions.splice(i, 1)
    if (this.picked === s) this.picked = null
    if (s.code === null) s.ended(-1)
    s.stop()
    s.console?.dispose()
    this.changed()
    await this.need.host.forget(s.id).catch(() => undefined)
  }
  /** Answers the question that is on screen, once. Yes is the first line of the question, which counts for this one time; Escape always refuses. */
  answer(s: Session, q: NonNullable<Session['question']>, allow: boolean) {
    if (s.question !== q || !q.here) throw new Error('이미 답했거나 지나간 물음입니다.')
    s.console!.type(allow ? '1' : '\x1b')
  }
  /** Types a text and Enter, as one paste, so that lines in it send nothing by themselves. One text after the other: two at once would run into each other. */
  send(s: Session, text: string): Promise<void> {
    const mine = (this.sending.get(s) ?? Promise.resolve()).catch(() => undefined).then(() => this.paste(s, text))
    this.sending.set(s, mine)
    return mine
  }
  private sending = new WeakMap<Session, Promise<void>>()
  private async paste(s: Session, text: string) {
    if (s.blocked) throw new Error(s.blocked)
    s.unsent = ''
    const clean = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    if (s.agent === 'shell') { s.console!.type(clean.trimEnd().replace(/\n/g, '\r') + '\r'); return }
    s.console!.type(`\x1b[200~${clean}\x1b[201~`)
    await new Promise(done => setTimeout(done, 150))
    // A question may have come up meanwhile; Enter would answer it.
    if (s.blocked) throw new Error(`${s.blocked}\n글은 세션의 입력 줄에 붙여 넣었지만 보내지는 않았습니다.`)
    if (s.unsent) throw new Error(`세션에 글을 넘기지 못했습니다. ${s.unsent}`)
    s.console!.type('\r')
  }
}
