import { Dap } from './dap'
import { base, inside, key } from './paths'
import type { Connect } from './rpc'
import { errorText } from './types'

export interface Break { path: string; line: number; /** stops only when this is true */ condition: string; /** kept, but nothing stops there */ off?: boolean }
export interface Thread { id: number; name: string }
export interface Frame { id: number; name: string; path: string; line: number }
export interface Variable { name: string; value: string; type?: string; variablesReference: number }
export interface DebugNeeds {
  breaks(): Break[]
  /** A path to open for what the debugger calls a source. */
  path(source: string): string
  /** Its state changed; `frame` is to be shown in the editor. */
  changed(frame?: Frame | null): void
  tell(text: string): void
  /** Exceptions to stop at, by full name. */
  traps?(): string[]
  /** Gives the debugger its settings, as text. */
  settings?(json: string): Promise<unknown>
  /** The projects that run together in one Tomcat, each at its path: "/shop", or nothing for the root. */
  modules?: readonly { context: string; dir: string }[]
  exists?(path: string): Promise<boolean>
}
const quiet = ['java.*', 'javax.*', 'jakarta.*', 'jdk.*', 'sun.*', 'com.sun.*', 'org.springframework.*', 'org.apache.*', 'org.mybatis.*']

/** Conditions that can be no expression at all. The debugger would not say so: it either stops every time or never. */
export function badCondition(text: string) {
  const bare = text.trim().replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '0'), open: string[] = []
  if (/["']/.test(bare)) return true
  for (const c of bare) if ('([{'.includes(c)) open.push(c); else if (')]}'.includes(c) && open.pop() !== '([{'[')]}'.indexOf(c)]) return true
  return open.length > 0 || /(?:^|[^+])\+$|(?:^|[^-])-$|[*/%<>=!&|^~?:.,]$/.test(bare) || /^[*/%<>=&|^?:.,]/.test(bare)
}
/** The debugger calls a thread "Thread [main]". */
const plainName = (t: Thread): Thread => ({ id: t.id, name: /^Thread \[(.*)\]$/.exec(t.name)?.[1] ?? t.name })
/** Threads of Java itself; they are shown only when they stand still. */
export const ownOfJava = (name: string) => /^(Reference Handler|Finalizer|Signal Dispatcher|Attach Listener|Notification Thread|Common-Cleaner)$/.test(name)
/** One program under the debugger. */
export class Debug {
  private dap = new Dap()
  /** Threads that stand still, the one looked at last. */
  private halted: { id: number; why: string }[] = []
  frames: Frame[] = []
  threads: Thread[] = []
  at = 0
  /** Grows with every stop, also at the same line. */
  steps = 0
  /** Everything was stopped at once, so everything has to go on. */
  private whole = false
  ready = false
  /** A file was saved since it runs. Before that a build only repeats what is running, and its trouble is nobody's change. */
  edited = false
  over = false
  /** A step was asked for and not answered yet. */
  private moving = false
  /** What was said once is not said at every stop. */
  private said = new Set<string>()
  constructor(private need: DebugNeeds) {}
  private once(text: string) { if (!this.said.has(text)) { this.said.add(text); this.need.tell(text) } }
  get stopped() { return this.halted.at(-1) ?? null }
  get waiting(): readonly { id: number; why: string }[] { return this.halted }
  get frame() { return this.stopped ? this.frames[this.at] ?? null : null }

  async attach(connect: Connect, port: number) {
    const d = this.dap
    d.ended = () => { this.over = true; this.halted = []; this.frames = []; this.need.changed(null) }
    const set = new Promise<void>(done => d.on('initialized', () => done()))
    d.on('stopped', (b: { threadId: number; reason: string; text?: string }) => void this.halt(b.threadId, b.reason === 'exception', b.reason === 'exception' ? '예외' : b.reason === 'breakpoint' ? '중단점' : b.reason === 'step' ? '한 단계 실행' : '멈춤'))
    d.on('continued', (b: { threadId: number; allThreadsContinued?: boolean }) => this.gone(b.threadId, b.allThreadsContinued))
    d.on('thread', (b: { threadId: number; reason: string }) => { if (b.reason === 'exited') this.gone(b.threadId); this.list() })
    d.on('hotcodereplace', (b: { changeType?: string; message?: string }) => {
      if (b.changeType === 'BUILD_COMPLETE') this.dap.ask<{ changedClasses?: string[]; errorMessage?: string }>('redefineClasses').then(r => { if (r?.errorMessage) this.refused(); else if (r?.changedClasses?.length) this.need.tell(`바뀐 클래스를 실행 중인 프로그램에 넣었습니다: ${r.changedClasses.map(c => c.split('.').at(-1)).slice(0, 3).join(', ')}`) }, () => this.refused())
    })
    d.on('usernotification', (b: { message?: string }) => {
      const t = b.message ?? '', m = /^Breakpoint condition '([^]*)' error: ([^]*)$/.exec(t), n = /^Result of breakpoint condition '([^]*)' is not a boolean/.exec(t)
      if (t) this.once(m ? `중단점 조건을 계산하지 못해 멈췄습니다: ${m[1]}\n${m[2]!.replace(/^Cannot evaluate because of (?:compilation error\(s\): )?/, '')}` : n ? `중단점 조건의 결과가 참이나 거짓이 아니어서 멈췄습니다: ${n[1]}` : t)
    })
    d.on('terminated', () => d.stop())
    await d.open(connect)
    await d.ask('initialize', { clientID: 'lane', adapterID: 'java', linesStartAt1: true, columnsStartAt1: true, pathFormat: 'path', supportsVariableType: true })
    const attached = d.ask('attach', { hostName: '127.0.0.1', port, timeout: 15_000, stepFilters: { skipClasses: quiet, skipSynthetics: true, skipStaticInitializers: false, skipConstructors: false } })
    attached.catch(() => undefined)
    await Promise.race([set, attached.then(() => set)])
    const all = this.need.breaks()
    for (const p of new Set(all.map(b => b.path))) await this.sync(p)
    await this.trap()
    await d.ask('configurationDone')
    await attached
    this.ready = true
    this.list()
    this.need.changed()
  }
  /** Tells the exceptions to stop at. */
  async trap() {
    if (this.over) return
    const types = this.need.traps?.() ?? []
    if (types.length && !this.need.settings) return
    // Without a level for its log the debugger fails here.
    await this.need.settings?.(JSON.stringify({ logLevel: 'WARNING', exceptionFilters: { exceptionTypes: types, allowClasses: [], skipClasses: [] } }))
    await this.dap.ask('setExceptionBreakpoints', { filters: types.length ? ['caught', 'uncaught'] : [] })
  }
  private listing: ReturnType<typeof setTimeout> | undefined
  /** Threads come and go in crowds: asks once for many of them. */
  private list() { clearTimeout(this.listing); this.listing = setTimeout(() => { if (!this.over) this.dap.ask<{ threads: Thread[] }>('threads').then(r => { this.threads = r.threads.map(plainName); this.need.changed() }, () => undefined) }, 150) }
  /** Tells the breakpoints of one file. */
  async sync(path: string) {
    if (this.over) return
    const mine = this.need.breaks().filter(b => key(b.path) === key(path) && !b.off).map(b => { if (!b.condition || !badCondition(b.condition)) return b; this.once(`중단점 조건이 올바른 식이 아니어서 조건 없이 멈춥니다: ${b.condition}\n${base(path)} ${b.line}번 줄`); return { ...b, condition: '' } })
    const was = this.given.get(key(path)) ?? 0
    this.given.set(key(path), mine.length)
    // The debugger gives a breakpoint to the first class of that name it finds, once they are loaded.
    if (this.ready && mine.length > was && (await this.twins(path)).length > 1) this.once(`${base(path)}: 같은 이름의 클래스가 함께 실행 중인 다른 프로젝트에도 있습니다. 실행 중에 더한 중단점은 한쪽에만 걸릴 수 있습니다. 멈추지 않으면 서버를 다시 시작하세요.`)
    await this.dap.ask('setBreakpoints', { source: { path, name: base(path) }, breakpoints: mine.map(b => ({ line: b.line, ...b.condition && { condition: b.condition } })), sourceModified: false })
  }
  private gone(id: number, all = false) {
    const was = this.stopped
    this.halted = all ? [] : this.halted.filter(t => t.id !== id)
    if (was === this.stopped) return
    this.frames = []
    if (this.stopped) void this.look(); else this.need.changed(null)
  }
  private async halt(id: number, thrown: boolean, why: string) {
    // An exception that passes through no source of the person is the library's own business.
    if (thrown && id) try {
      const { stackFrames } = await this.dap.ask<{ stackFrames: { source?: { path?: string } }[] }>('stackTrace', { threadId: id, startFrame: 0, levels: 200 })
      if (!stackFrames.some(f => f.source?.path && !/^jdt:/i.test(f.source.path))) { await this.dap.ask('continue', { threadId: id }); return }
    } catch { return }
    if (thrown && id) why = await this.dap.ask<{ exceptionId?: string; description?: string }>('exceptionInfo', { threadId: id }).then(x => {
      const says = (x?.description ?? '').replace(/^"([^]*)"$/, '$1').split('\n')[0]!.slice(0, 200), type = x?.exceptionId ?? '', short = type.split('.').at(-1)!
      return type || says ? `예외: ${!says || says === type ? short : says.startsWith(type) ? short + says.slice(type.length) : `${short}: ${says}`}` : why
    }, () => why)
    this.steps++; this.list()
    // Everything stopped at once: show the thread that is in someone's own code, or the main one.
    if (!id) {
      const { threads } = await this.dap.ask<{ threads: Thread[] }>('threads')
      this.threads = threads.map(plainName); this.whole = true
      id = (this.threads.find(t => t.name === 'main') ?? threads[0])?.id ?? 0
      if (!id) return
    }
    this.halted = [...this.halted.filter(t => t.id !== id), { id, why }]
    await this.look()
  }
  /** Reads where a stopped thread stands; that of `id` becomes the one looked at. */
  async look(id = this.stopped?.id) {
    const t = this.halted.find(x => x.id === id)
    if (!t) return
    this.halted = [...this.halted.filter(x => x !== t), t]
    try {
      const r = await this.dap.ask<{ stackFrames: { id: number; name: string; line: number; source?: { path?: string; name?: string } }[] }>('stackTrace', { threadId: t.id, startFrame: 0, levels: 60 })
      if (this.stopped !== t) return
      this.frames = r.stackFrames.map(f => ({ id: f.id, name: f.name, line: f.line, path: f.source?.path ? this.need.path(f.source.path) : '' }))
      await this.own(t.id)
      if (this.stopped !== t) return
      this.at = Math.max(0, this.frames.findIndex(f => f.path && f.line > 0))
      this.need.changed(this.frame)
    } catch { /* it ran on meanwhile */ }
  }
  /** The debugger knows a class by its name only: the same class of another open project may be named. Then the file whose breakpoint was hit is meant. */
  private twin: { from: string; to: string } | null = null
  private given = new Map<string, number>()
  private there = new Map<string, Promise<boolean>>()
  private exists(path: string) { const k = key(path); let is = this.there.get(k); if (!is) this.there.set(k, is = this.need.exists?.(path) ?? Promise.resolve(false)); return is }
  /** Where a file lies within its project. */
  private within(path: string) { const m = this.need.modules?.find(m => inside(m.dir, path)); return m ? path.slice(m.dir.length) : /[\\/]src[\\/].+$/i.exec(path)?.[0] ?? '' }
  /** The projects running together that all have this file. */
  private async twins(path: string) {
    const all = this.need.modules ?? [], at = all.length > 1 ? this.within(path) : ''
    if (!at) return []
    const has = await Promise.all(all.map(m => this.exists(m.dir + at)))
    return all.filter((_, i) => has[i])
  }
  /** Tomcat knows whose request it is: the project stands in one of its own frames below. An expression would not do, for the debugger calculates none while two projects have the class. */
  private async owner(thread: number, path: string) {
    if ((await this.twins(path)).length < 2) return null
    try {
      const { stackFrames } = await this.dap.ask<{ stackFrames: { id: number; name: string }[] }>('stackTrace', { threadId: thread, startFrame: 0, levels: 1000 }), valve = stackFrames.find(f => f.name.includes('StandardContextValve.invoke'))
      if (!valve) return null
      // An object may first answer with itself, without a name.
      const open = async (ref: number): Promise<Variable[]> => { const all = await this.variables(ref); return all.length === 1 && !all[0]!.name && all[0]!.variablesReference ? this.variables(all[0]!.variablesReference) : all }
      const field = async (ref: number, name: string) => (await open(ref)).find(v => v.name === name || v.name.startsWith(name + ' ')), { scopes } = await this.dap.ask<{ scopes: { variablesReference: number }[] }>('scopes', { frameId: valve.id })
      const self = await field(scopes[0]?.variablesReference ?? 0, 'this'), context = self && await field(self.variablesReference, 'container'), at = context && await field(context.variablesReference, 'path')
      const name = at?.value.replace(/^"|"$/g, '')
      return this.need.modules!.find(m => m.context === name) ?? null
    } catch { return null }
  }
  private async own(thread: number) {
    const frames = this.frames, f = frames.find(f => f.path && f.line > 0)
    if (!f) return
    const mine = await this.owner(thread, f.path)
    if (this.stopped?.id !== thread || this.frames !== frames) return
    if (mine) {
      for (const x of frames) { const at = x.path && !/^jdt:/i.test(x.path) ? this.within(x.path) : ''; if (at && await this.exists(mine.dir + at)) x.path = mine.dir + at }
      return
    }
    const tail = (p: string) => /[\\/]src[\\/](?:(?:main|test)[\\/]java[\\/])?(.+)$/i.exec(p)?.[1]?.toLowerCase() ?? '', on = this.need.breaks().filter(b => !b.off && b.line === f.line && tail(b.path) && tail(b.path) === tail(f.path))
    if (on.length) this.twin = on.some(b => key(b.path) === key(f.path)) ? null : { from: f.path, to: on[0]!.path }
    const t = this.twin
    if (t) for (const x of this.frames) if (x.path && key(x.path) === key(t.from)) x.path = t.to
  }
  private refused() { if (this.edited && !this.over) this.need.tell('이 변경은 실행 중인 프로그램에 넣을 수 없습니다. 다시 실행하세요.') }
  pick(i: number) { this.at = i; this.need.changed(this.frame) }
  /** Stops everything where it is. */
  async pause() { if (!this.over && !this.stopped) await this.dap.ask('pause', { threadId: 0 }) }
  /** Presses that come while one is on its way are dropped: the program is not standing then. */
  private async still(run: () => Promise<unknown>) {
    if (this.moving) return false
    this.moving = true
    try { await run() } catch (e) { if (!/not suspended/i.test(errorText(e))) throw e } finally { this.moving = false }
    return true
  }
  private async move(command: string) { const t = this.stopped; if (t && await this.still(() => this.dap.ask(command, { threadId: t.id })) && this.stopped === t) this.gone(t.id) }
  async go() { if (!this.whole) return this.move('continue'); if (await this.still(() => this.dap.ask('continue', { threadId: 0 }))) { this.whole = false; this.gone(0, true) } }
  /** Out of a method without Java code, as Thread.sleep, the debugger finds no next line and would run on; leaving it leads to the line that called. */
  next() { const f = this.frames[0]; return this.move(f && f.line <= 0 ? 'stepOut' : 'next') }
  into() { return this.move('stepIn') }
  out() { return this.move('stepOut') }
  async variables(ref?: number): Promise<Variable[]> {
    if (ref !== undefined) return (await this.dap.ask<{ variables: Variable[] }>('variables', { variablesReference: ref })).variables
    const f = this.frame
    if (!f) return []
    const { scopes } = await this.dap.ask<{ scopes: { variablesReference: number }[] }>('scopes', { frameId: f.id })
    return (await Promise.all(scopes.map(s => this.variables(s.variablesReference)))).flat()
  }
  value(expression: string) { return this.dap.ask<{ result: string; type?: string; variablesReference: number }>('evaluate', { expression, frameId: this.frame?.id, context: 'repl' }) }
  stop() { this.over = true; this.halted = []; this.frames = []; this.dap.stop(); this.need.changed(null) }
}
