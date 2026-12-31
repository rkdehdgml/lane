import { key } from '../paths'
import { type Change, errorText } from '../types'
import type { VcsNeeds } from './host'

export const kindsOfTool = ['git', 'svn', 'hg', 'p4', 'cvs', 'cmd', 'none'] as const
export type Tool = typeof kindsOfTool[number]
/** Commands a person wrote down for a tool Lane does not know itself. Kept on this PC only, never read from the project. */
export interface Lines { status: string; diff: string; pull: string; commit: string }
export interface ProjectSaved { /** absent: not chosen by a person */ tool?: Tool; lines?: Lines; /** files with changes that stay out of commits */ out: string[]; /** a commit message that was begun */ message?: string }
export interface VcsSaved { /** find .git and .svn without being told */ auto: boolean; /** changes in one list by what happens to them, instead of the tree of folders */ list?: boolean; projects: Record<string, ProjectSaved> }

/** Whatever was kept, with everything taken out that does not fit. */
export function readVcs(x: unknown): VcsSaved {
  const o = (x && typeof x === 'object' ? x : {}) as { auto?: unknown; list?: unknown; projects?: unknown }, projects: Record<string, ProjectSaved> = {}
  if (o.projects && typeof o.projects === 'object') for (const [k, v] of Object.entries(o.projects as Record<string, Partial<ProjectSaved> | null>).slice(-100)) {
    if (!v || typeof v !== 'object') continue
    const p: ProjectSaved = { out: Array.isArray(v.out) ? v.out.filter(f => typeof f === 'string') : [] }
    if (kindsOfTool.includes(v.tool as Tool)) p.tool = v.tool
    if (typeof v.message === 'string' && v.message) p.message = v.message.slice(0, 50_000)
    const l = v.lines
    if (l && [l.status, l.diff, l.pull, l.commit].every(s => typeof s === 'string')) p.lines = { status: l.status, diff: l.diff, pull: l.pull, commit: l.commit }
    projects[k] = p
  }
  return { auto: o.auto !== false, ...o.list === true && { list: true }, projects }
}

/** What the screen shows: hg, p4, cvs and any other tool all work through commands. */
export type Way = 'git' | 'svn' | 'cmd' | 'none'
export const wayNames: Record<Way, string> = { git: 'Git', svn: 'SVN', cmd: '다른 형상관리', none: '연결 안 함' }
export interface State {
  root: string; way: Way
  /** where the paths of `changes` start */
  top: string
  /** Git's branch, or the place in the SVN repository */
  branch: string; revision: number; url: string
  /** a merge or the like that waits to be finished */
  busy: string
  changes: Change[]
  error: string
}
const empty = (root: string, way: Way = 'none'): State => ({ root, way, top: root, branch: '', revision: 0, url: '', busy: '', changes: [], error: '' })
export const fullPath = (top: string, path: string) => top.replace(/[\\/]+$/, '') + '\\' + path.replace(/\//g, '\\')
const letters: Record<string, string> = { modified: 'M', added: 'A', deleted: 'D', renamed: 'R', untracked: '?', dropped: 'D', conflict: 'C' }

/** The tool, branch and changed files of each open project. Only programs that work on this PC alone are asked here, never a server. */
export class Model {
  saved: VcsSaved
  private states = new Map<string, State>()
  private marks = new Map<string, string>()
  private turns = new Map<string, number>()
  onchange: () => void = () => undefined
  constructor(readonly need: VcsNeeds) { this.saved = readVcs(need.saved()) }

  of(root: string) { return this.states.get(key(root)) }
  mark(path: string) { return this.marks.get(key(path)) ?? '' }
  project(root: string): ProjectSaved { return this.saved.projects[key(root)] ?? { out: [] } }
  keep(root: string, more: Partial<ProjectSaved>) { this.saved = { ...this.saved, projects: { ...this.saved.projects, [key(root)]: { ...this.project(root), ...more } } }; this.need.save(this.saved) }
  setList(list: boolean) { this.saved = { ...this.saved, list }; this.need.save(this.saved) }
  setAuto(auto: boolean) { this.saved = { ...this.saved, auto }; this.need.save(this.saved) }

  /** Asks anew. An answer that was overtaken by a newer question is given back, but not kept. */
  async look(root: string): Promise<State> {
    const k = key(root), turn = (this.turns.get(k) ?? 0) + 1
    this.turns.set(k, turn)
    const now = await this.read(root)
    if (this.turns.get(k) === turn) this.put(now)
    return now
  }
  private put(s: State) {
    this.states.set(key(s.root), s)
    this.marks = new Map([...this.states.values()].flatMap(s => s.way === 'none' ? [] : s.changes.map((c): [string, string] => [key(fullPath(s.top, c.path)), letters[c.kind] ?? 'M'])))
    this.onchange()
  }
  /** For a tool behind commands: what its status command said. */
  heard(root: string, changes: Change[]) { this.put({ ...empty(root, 'cmd'), changes }) }
  /** Forgets projects that are open no longer. */
  only(roots: string[]) { const on = new Set(roots.map(key)); for (const k of this.states.keys()) if (!on.has(k)) this.states.delete(k) }

  private async read(root: string): Promise<State> {
    const { host, vcs } = this.need, chosen = this.project(root).tool
    const git = async () => { const s = await host.git.status(root); return s.top ? { ...empty(root, 'git'), top: s.top, branch: s.branch, busy: s.busy, changes: s.changes } : null }
    const svn = async () => { const s = await vcs.svn.status(root); if (!s.url) return { ...empty(root, 'svn'), error: 'SVN 작업 폴더가 아닙니다. 형상관리에 연결을 눌러 저장소를 정하세요.' }; return { ...empty(root, 'svn'), branch: s.path, revision: s.revision, url: s.url, changes: s.changes } }
    try {
      if (chosen === 'git') return await git() ?? { ...empty(root, 'git'), error: 'Git 저장소가 아닌 폴더입니다. 형상관리에 연결을 눌러 저장소를 만드세요.' }
      if (chosen === 'svn') return await svn()
      if (chosen === 'none') return empty(root)
      if (chosen) return { ...empty(root, 'cmd'), changes: this.of(root)?.way === 'cmd' ? this.of(root)!.changes : [] }
      if (!this.saved.auto) return empty(root)
    } catch (e) { return { ...empty(root, chosen === 'svn' ? 'svn' : 'git'), error: errorText(e) } }
    let why = ''
    try { const g = await git(); if (g) return g } catch (e) { why = errorText(e) }
    try { if (await vcs.svn.working(root)) { try { return await svn() } catch (e) { return { ...empty(root, 'svn'), error: errorText(e) } } } } catch (e) { why ||= errorText(e) }
    return { ...empty(root), error: why }
  }
}
