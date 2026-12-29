import { key } from '../paths'
import type { RecentFile } from '../store'
import type { Scheme } from './keys'

/** What takes memory or time, and can wait. */
export type Part = 'java' | 'server' | 'maven' | 'git' | 'db' | 'lang'
/** at the start | when first used | never */
export type When = 'start' | 'first' | 'off'
export type Mode = 'lite' | 'web' | 'full'
export interface Workspace { path: string; folders: string[]; used: number }
export interface Parts { java: When; server: When; maven: When; git: When; db: When; lang: When }
export interface PerfSaved { parts: Parts; heap: number; auto: boolean; heapAuto: boolean; skipBig: boolean }
export interface SetupSaved {
  scheme: Scheme; custom: Record<string, string>; doubleShift: boolean; warnKeys: boolean
  parts: Parts; heapAuto: boolean
  /** names with a dot in front are shown */ dots: boolean
  /** node_modules and target are left out of searches */ skipBig: boolean
  workspaces: Workspace[]; /** path of the present one, "" for none */ workspace: string; /** the Launcher comes at the start */ ask: boolean; /** it comes once, after a restart */ askNext: boolean; mode: Mode
  fontSize: number; wrap: boolean
  team: { keep: boolean; backup: boolean; watch: boolean; /** project -> last text of its team file */ seen: Record<string, string> }
  /** ids of tools that are switched off */ off: string[]; /** files and folders a person registered: id, path */ added: [string, string][]
  /** files that were open before the restart that Lane made itself; opened once */ reopen: RecentFile[]
  tomcat: string; egov: '5.0' | '4.3'; /** of new files */ encoding: 'UTF-8' | 'EUC-KR'; /** settings file of the formatter */ formatter: string
  /** the values before the last change on the page about speed */ before: PerfSaved | null
}
export const freshSetup = (): SetupSaved => ({
  scheme: 'eclipse', custom: {}, doubleShift: true, warnKeys: true, parts: { java: 'first', server: 'first', maven: 'first', git: 'first', db: 'first', lang: 'first' }, heapAuto: false, dots: true, skipBig: true,
  workspaces: [], workspace: '', ask: true, askNext: false, mode: 'lite', fontSize: 13, wrap: false, team: { keep: true, backup: true, watch: true, seen: {} }, reopen: [], off: [], added: [], tomcat: '', egov: '5.0', encoding: 'UTF-8', formatter: '', before: null,
})
export const MODES: Record<Mode, Parts> = {
  lite: freshSetup().parts,
  web: { java: 'start', server: 'start', maven: 'first', git: 'first', db: 'first', lang: 'first' },
  full: { java: 'start', server: 'start', maven: 'start', git: 'start', db: 'start', lang: 'start' },
}
const texts = (x: unknown): string[] => Array.isArray(x) ? x.filter(t => typeof t === 'string') : []
const record = (x: unknown): Record<string, string> => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v === 'string')) : {}
const partsOf = (x: unknown): Parts => {
  const p = freshSetup().parts, o = record(x)
  for (const k of Object.keys(p) as Part[]) if (['start', 'first', 'off'].includes(o[k] ?? '') && !(k === 'java' && o[k] === 'off')) p[k] = o[k] as When
  return p
}
/** Reads what was kept; whatever is broken gets its first value. */
export function savedSetup(x: unknown): SetupSaved {
  const s = freshSetup(), o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>
  const pick = <K extends keyof SetupSaved>(k: K, all: readonly SetupSaved[K][]) => { if (all.includes(o[k] as SetupSaved[K])) s[k] = o[k] as SetupSaved[K] }
  pick('scheme', ['eclipse', 'vscode', 'intellij']); pick('mode', ['lite', 'web', 'full']); pick('egov', ['5.0', '4.3']); pick('encoding', ['UTF-8', 'EUC-KR'])
  for (const k of ['doubleShift', 'warnKeys', 'heapAuto', 'dots', 'skipBig', 'ask', 'askNext', 'wrap'] as const) pick(k, [true, false])
  for (const k of ['workspace', 'tomcat', 'formatter'] as const) if (typeof o[k] === 'string') s[k] = o[k]
  if (typeof o.fontSize === 'number' && o.fontSize >= 10 && o.fontSize <= 28) s.fontSize = o.fontSize
  s.custom = record(o.custom); s.parts = partsOf(o.parts); s.off = texts(o.off)
  if (Array.isArray(o.added)) s.added = o.added.filter(a => Array.isArray(a) && a.length === 2 && a.every(t => typeof t === 'string')).slice(0, 50) as [string, string][]
  if (Array.isArray(o.workspaces)) s.workspaces = (o.workspaces as Partial<Workspace>[]).filter(w => typeof w?.path === 'string' && w.path).map(w => ({ path: w.path!, folders: texts(w.folders), used: Number(w.used) || 0 })).slice(0, 20)
  if (Array.isArray(o.reopen)) s.reopen = (o.reopen as Partial<RecentFile>[]).filter(f => typeof f?.path === 'string' && typeof f.root === 'string').map(f => ({ path: f.path!, root: f.root! })).slice(0, 50)
  const t = o.team as Record<string, unknown> | undefined
  if (t && typeof t === 'object') { for (const k of ['keep', 'backup', 'watch'] as const) if (typeof t[k] === 'boolean') s.team[k] = t[k]; s.team.seen = record(t.seen) }
  const b = o.before as Partial<PerfSaved> | null | undefined
  if (b && typeof b === 'object' && typeof b.heap === 'number') s.before = { parts: partsOf(b.parts), heap: b.heap, auto: b.auto !== false, heapAuto: b.heapAuto === true, skipBig: b.skipBig !== false }
  return s
}
export const workspaceOf = (s: SetupSaved, path: string) => s.workspaces.find(w => key(w.path) === key(path))
/** Remembers which projects a workspace has. */
export function keepWorkspace(s: SetupSaved, path: string, folders: string[], now = Date.now()): SetupSaved { return { ...s, workspace: path, workspaces: [{ path, folders: [...folders], used: now }, ...s.workspaces.filter(w => key(w.path) !== key(path))].slice(0, 20) } }
/** MB for the Java analysis by the memory of the computer. */
export const heapFor = (ram: number) => ram ? [512, 1024, 2048].findLast(n => n <= ram / 2 ** 20 / 16) ?? 512 : 512
