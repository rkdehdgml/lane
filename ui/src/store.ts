import type { DbSaved } from './dbpage'
import type { HttpSaved } from './httppage'
import { savedEnvs } from './httptext'
import type { Break } from './debug'
import type { Trap } from './debugview'
import { type RunSaved, savedRun } from './runs'
import { same } from './paths'

export type Theme = 'system' | 'light' | 'dark'
export type View = 'project' | 'run'
export interface RecentFile { path: string; root: string; /** saved here at least once, not only looked at */ edited?: boolean }
interface Saved { theme: Theme; left: number; leftShown: boolean; /** the tree follows the editor */ link: boolean; view: View; all: boolean; folders: string[]; files: RecentFile[]; bottom: number; /** while the servers are to be seen */ serverBottom: number; bottomShown: boolean; rightShown: boolean; http: HttpSaved; dbs: DbSaved[]; /** checked by the version control itself */ vcs: unknown; /** ids of the commands used, the last one first */ used: string[]; runs: Record<string, RunSaved>; breaks: Record<string, Break[]>; /** sizes on the debug screen */ debugLeft: number; debugBottom: number; traps: Trap[]; settings: Settings }
export interface Settings { java: boolean; auto: boolean; heap: number; idle: number; jdk: string; maven: string }
const usual = (): Settings => ({ java: true, auto: true, heap: 512, idle: 10, jdk: '', maven: '' })

const fresh = (): Saved => ({ theme: 'system', left: 300, leftShown: true, link: true, view: 'project', all: false, folders: [], files: [], bottom: 222, serverBottom: 300, bottomShown: true, rightShown: true, http: { base: 'http://localhost:8080', past: [] }, dbs: [], vcs: null, used: [], runs: {}, breaks: {}, debugLeft: 366, debugBottom: 214, traps: [{ name: 'java.lang.NullPointerException', on: false }], settings: usual() })

/** What is remembered between starts. Broken or unavailable storage counts as empty. */
export class Store {
  readonly now: Saved
  constructor(private box: Pick<Storage, 'getItem' | 'setItem'> | null = safeBox(), private name = 'lane') {
    this.now = fresh()
    try {
      const old = JSON.parse(box?.getItem(name) ?? '{}') as Partial<Record<keyof Saved, unknown>> | null
      if (old?.theme === 'light' || old?.theme === 'dark') this.now.theme = old.theme
      if (typeof old?.left === 'number' && old.left >= 160 && old.left <= 900) this.now.left = old.left
      for (const k of ['leftShown', 'link', 'bottomShown', 'rightShown'] as const) if (old?.[k] === false) this.now[k] = false
      if (old?.view === 'run') this.now.view = old.view
      if (typeof old?.bottom === 'number' && old.bottom >= 100 && old.bottom <= 2000) this.now.bottom = old.bottom
      if (typeof old?.debugLeft === 'number' && old.debugLeft >= 160 && old.debugLeft <= 900) this.now.debugLeft = old.debugLeft
      if (typeof old?.debugBottom === 'number' && old.debugBottom >= 100 && old.debugBottom <= 2000) this.now.debugBottom = old.debugBottom
      if (Array.isArray(old?.traps)) this.now.traps = (old.traps as Trap[]).filter(t => typeof t?.name === 'string' && typeof t.on === 'boolean').slice(0, 50)
      const w = old?.http as HttpSaved | undefined
      if (w && typeof w.base === 'string' && Array.isArray(w.past)) this.now.http = { base: w.base, envs: savedEnvs(w.envs), past: w.past.filter(p => [p?.method, p?.url, p?.headers, p?.body].every(x => typeof x === 'string')).slice(0, 20) }
      this.now.vcs = old?.vcs ?? null
      if (Array.isArray(old?.used)) this.now.used = (old.used as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, 20)
      if (Array.isArray(old?.dbs)) this.now.dbs = (old.dbs as DbSaved[]).filter(d => [d?.url, d?.user, d?.jar].every(x => typeof x === 'string')).map(({ url, user, jar, name }) => ({ url, user, jar, ...typeof name === 'string' && name && { name } })).slice(0, 10)
      const some = <T>(v: unknown, one: (x: unknown) => T): Record<string, T> => v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).slice(-20).map(([k, x]) => [k, one(x)])) : {}
      this.now.runs = some(old?.runs, savedRun)
      this.now.breaks = some(old?.breaks, x => Array.isArray(x) ? (x as Break[]).filter(b => typeof b?.path === 'string' && Number.isInteger(b.line) && typeof b.condition === 'string').slice(0, 300) : [])
      const s = old?.settings as Record<string, unknown> | undefined, mine = this.now.settings as unknown as Record<string, unknown>
      if (s && typeof s === 'object') for (const k of Object.keys(mine)) if (typeof s[k] === typeof mine[k]) mine[k] = s[k]
      if (old?.all === true) this.now.all = true
      if (Array.isArray(old?.folders)) this.now.folders = old.folders.filter(f => typeof f === 'string').slice(0, 10)
      if (Array.isArray(old?.files)) this.now.files = old.files.filter(f => typeof f?.path === 'string' && typeof f?.root === 'string').slice(0, 20)
    } catch { /* start fresh */ }
  }
  set(change: Partial<Saved>) {
    Object.assign(this.now, change)
    try { this.box?.setItem(this.name, JSON.stringify(this.now)) } catch { /* full or blocked: only this run remembers */ }
  }
  addFolder(path: string) { this.set({ folders: [path, ...this.now.folders.filter(f => !same(f, path))].slice(0, 10) }) }
  dropFolder(path: string) { this.set({ folders: this.now.folders.filter(f => !same(f, path)) }) }
  addFile(path: string, root: string, edited = this.now.files.some(f => same(f.path, path) && f.edited)) { this.set({ files: [{ path, root, ...edited && { edited } }, ...this.now.files.filter(f => !same(f.path, path))].slice(0, 20) }) }
  dropFile(path: string) { this.set({ files: this.now.files.filter(f => !same(f.path, path)) }) }
}

function safeBox() { try { return window.localStorage } catch { return null } }
