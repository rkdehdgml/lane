import { errorText } from '../types'
import type { AgentsHost, Shell, Tooling } from './host'

export interface AccountRow { id: string; tool: Tooling; name: string }
/** What agents may be told, and what is told to the person. */
export interface Prefs {
  shell: Shell
  sees: { file: boolean; problems: boolean; tables: boolean; server: boolean }
  notify: { wait: boolean; done: boolean; same: boolean }
  warn: boolean; askAccount: boolean
  accounts: AccountRow[]
  /** the account of new sessions; "" is the one the tool itself uses */
  used: Record<Tooling, string>
  /** the folder with the notes */
  vault: string
}
export const usualPrefs = (): Prefs => ({ shell: 'powershell', sees: { file: true, problems: true, tables: true, server: false }, notify: { wait: true, done: true, same: true }, warn: true, askAccount: false, accounts: [], used: { claude: '', codex: '' }, vault: '' })
/** Takes only what has the right form; everything else stays as usual. */
export function readPrefs(text: string): Prefs {
  const p = usualPrefs()
  let o: Partial<Prefs> | null = null
  try { o = JSON.parse(text || 'null') } catch { /* broken: as usual */ }
  if (!o || typeof o !== 'object') return p
  if (['powershell', 'bash', 'cmd', 'wsl'].includes(o.shell!)) p.shell = o.shell!
  for (const part of ['sees', 'notify'] as const) for (const k of Object.keys(p[part])) { const v = (o[part] as Record<string, unknown> | undefined)?.[k]; if (typeof v === 'boolean') (p[part] as Record<string, boolean>)[k] = v }
  for (const k of ['warn', 'askAccount'] as const) if (typeof o[k] === 'boolean') p[k] = o[k]
  if (Array.isArray(o.accounts)) p.accounts = o.accounts.filter(a => typeof a?.id === 'string' && typeof a.name === 'string' && (a.tool === 'claude' || a.tool === 'codex'))
  for (const t of ['claude', 'codex'] as const) if (p.accounts.some(a => a.tool === t && a.id === o.used?.[t])) p.used[t] = o.used![t]
  if (typeof o.vault === 'string') p.vault = o.vault
  return p
}

type Fields = Record<string, unknown>
const isObject = (v: unknown): v is Fields => !!v && typeof v === 'object' && !Array.isArray(v)
/** JSON with the keys in one order, so that the same things give the same text. */
const plain = (v: unknown) => JSON.stringify(v, (_, x: unknown) => isObject(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x) ?? ''
const alike = (a: unknown, b: unknown) => a === b || plain(a) === plain(b)
const idOf = (v: unknown) => isObject(v) && typeof v.id === 'string' ? v.id : plain(v)
/** A list whose members can be told apart: things with an id, sentences of a talk with their time, or plain names. */
const members = (v: unknown): v is unknown[] => Array.isArray(v) && v.every(x => typeof x === 'string' || isObject(x) && (typeof x.id === 'string' || typeof x.at === 'number'))

/** Brings together what this window (`mine`) and another one (`theirs`) made of `base`. Objects of `mine` stay the same objects, as running work holds on to them.
 *  Where both changed the same thing `mine` stays, and `clash` hears of it. */
export function merge(base: unknown, mine: unknown, theirs: unknown, clash: () => void = () => undefined): unknown {
  if (alike(mine, theirs) || alike(theirs, base)) return mine
  if (isObject(mine) && isObject(theirs)) {
    const old = isObject(base) ? base : {}
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      // What a bot remembers belongs to the window it spoke in; nothing a person wrote is in it.
      const v = merge(old[k], mine[k], theirs[k], k === 'going' ? undefined : clash)
      if (v === undefined) delete mine[k]; else mine[k] = v
    }
    return mine
  }
  if (members(mine) && members(theirs)) {
    const map = (all: unknown[]) => new Map(all.map(x => [idOf(x), x])), o = map(members(base) ? base : []), m = map(mine), t = map(theirs)
    const left = (id: string): boolean => m.has(id) && t.has(id) || (m.has(id) ? !o.has(id) || !alike(m.get(id), o.get(id)) : !o.has(id))
    // Whoever moved things says how they are ordered; what only the other one has goes behind the same neighbour as there.
    const [first, other] = alike([...m.keys()], [...o.keys()]) ? [t, m] : [m, t], ids = [...first.keys()].filter(left)
    let before = ''
    for (const id of other.keys()) { if (!first.has(id) && left(id)) ids.splice(before ? ids.indexOf(before) + 1 : 0, 0, id); if (ids.includes(id)) before = id }
    return ids.map(id => m.has(id) && t.has(id) ? merge(o.get(id), m.get(id), t.get(id), clash) : m.has(id) ? m.get(id) : t.get(id))
  }
  if (!alike(mine, base)) { clash(); return mine }
  return theirs
}

/** Something kept by the program under a name, by every open window of Lane. Writes one after the other, always the newest state.
 *  Nothing is written before the kept text was read, and never over a text that this window has not seen. */
export class Kept<T extends object> {
  now: T
  /** why the last change is not on the disk, or "" */
  trouble = ''
  /** hears that `now` has changed by reading */
  onread: () => void = () => undefined
  private known = false
  private disk = ''
  /** the last text on the disk that could be understood */
  private last = ''
  /** What is shown differently than it is kept, for instance work that has stopped, goes back as it was unless it is changed here. */
  private asKept = new Map<string, { shown: string; kept: unknown }>()
  /** Entries this Lane does not understand; perhaps a newer one does. */
  private strange: unknown[] = []
  private look = false
  private wants = false
  private again = true
  private running: Promise<void> | null = null
  constructor(private name: string, private read: (text: string) => T, private host: AgentsHost, private tell: (text: string) => void) { this.now = read('') }
  /** Reads what is kept, and what other windows did to it since. */
  load() { this.look = true; return this.start() }
  save() { this.wants = true; void this.start() }
  /** Over when nothing is left to write. */
  async flush() { while (this.running) await this.running }

  private start() { return this.running ??= this.work() }
  private async work() {
    try {
      while (this.look || this.wants) {
        const write = this.wants
        this.look = this.wants = false
        try {
          if (!write || !this.known) await this.pull()
          if (write) { await this.put(); this.trouble = '' }
        } catch (e) {
          if (write) this.trouble = errorText(e)
          if (write || !this.known) this.tell(errorText(e))
          // Another program may have held the file for a moment.
          if (!this.known && this.again) { this.again = false; this.look = true; this.wants ||= write }
        }
      }
    } finally { this.running = null }
  }
  private understood(text: string) { try { const v: unknown = JSON.parse(text); return Array.isArray(this.now) ? Array.isArray(v) : isObject(v) } catch { return false } }
  private async pull() {
    const text = await this.host.load(this.name)
    if (this.known && text === this.disk) return
    if (text.trim() && !this.understood(text)) {
      const copy = await this.aside('broken', text)
      this.tell(`저장해 둔 내용이 깨져 읽지 못했습니다. 지우지 않고 다음 파일로 남겼습니다.\n${copy}`)
      this.wants = true
    } else if (text.trim()) {
      let clash = false
      const theirs = this.read(text)
      this.learn(text, theirs)
      this.now = merge(this.read(this.last), this.now, theirs, () => { clash = true }) as T
      this.last = text
      if (clash) this.tell(`다른 Lane 창에서도 같은 내용을 고쳤습니다. 이 창에서 고친 내용을 쓰고, 다른 창의 내용은 다음 파일로 남겼습니다.\n${await this.aside('other', text)}`)
    }
    this.disk = text; this.known = true
    this.onread()
  }
  private async aside(why: string, text: string) { const name = `${this.name}-${why}-${Date.now().toString(36)}`; await this.host.keep(name, text); return `%LOCALAPPDATA%\\LaneData\\agents\\${name}.json` }
  private learn(text: string, now: T) {
    this.asKept.clear(); this.strange = []
    const all: unknown = JSON.parse(text)
    if (!Array.isArray(all)) { this.strange = [all]; return }
    const shown = new Map((now as unknown[]).map(x => [idOf(x), x]))
    for (const kept of all) { const x = shown.get(idOf(kept)); if (x === undefined) this.strange.push(kept); else if (!alike(x, kept)) this.asKept.set(idOf(kept), { shown: plain(x), kept }) }
  }
  private text() {
    if (!Array.isArray(this.now)) return JSON.stringify({ ...this.strange[0] as Fields | undefined, ...this.now })
    return JSON.stringify([...this.now.map((x: unknown) => { const a = this.asKept.get(idOf(x)); return a && plain(x) === a.shown ? a.kept : x }), ...this.strange])
  }
  private async put() {
    for (let n = 0; ; n++) {
      const text = this.text()
      if (text === this.disk) return
      try { await this.host.keep(this.name, text) } catch (e) {
        // Not the wording but the disk says whether another window was faster.
        const was = this.disk
        await this.pull()
        if (this.disk === was || n > 4) throw e
        continue
      }
      this.disk = this.last = text
      return
    }
  }
}
