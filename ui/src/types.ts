import type { AgentsHost } from './agents/host'
import type { Link } from './rpc'
// The same shapes as in ../../core/src (files.rs, search.rs, route.rs).
export interface Entry { name: string; path: string; dir: boolean }
export interface FileText { path: string; text: string; encoding: string; bom: boolean; eol: string; stamp: string; readOnly: string }
export interface FileHit { name: string; path: string; folder: string }
export interface Query { text: string; case: boolean; word: boolean; regex: boolean; files: string }
export interface TextHit { path: string; line: number; text: string; from: number; to: number }
export interface TextHits { hits: TextHit[]; files: number; more: boolean }
export interface Step { kind: string; label: string; path: string; line: number }
export interface Endpoint { url: string; method: string; label: string; path: string; line: number }

export interface Change { path: string; old: string; kind: string }
export interface GitStatus { top: string; branch: string; busy: string; changes: Change[] }
export interface Commit { id: string; short: string; author: string; date: string; title: string }
export interface Sides { old: string; new: string; note: string }
export interface Branch { name: string; remote: boolean; current: boolean }
export interface Conflict { base: string; ours: string; theirs: string; disk: string; ourName: string; theirName: string; note: string }
/** Lines one commit left behind. */
export interface Piece { line: number; count: number; /** "" where nothing is committed yet */ author: string; time: number; mine: boolean }
export interface GitHost {
  /** the text at the last commit and who changed which line last */
  past(path: string): Promise<{ base: string | null; pieces: Piece[] }>
  status(root: string): Promise<GitStatus>
  diff(root: string, path: string, old: string): Promise<Sides>
  /** `path`: only what touched this file or folder, from the top of the repository */
  log(root: string, skip: number, max: number, path?: string): Promise<Commit[]>
  files(root: string, id: string): Promise<Change[]>
  fileDiff(root: string, id: string, path: string, old: string): Promise<Sides>
  commit(root: string, paths: string[], message: string): Promise<string>
  restore(root: string, paths: string[]): Promise<void>
  branches(root: string): Promise<Branch[]>
  switch(root: string, name: string): Promise<void>
  createBranch(root: string, name: string): Promise<void>
  /** true: conflicts wait to be solved */
  merge(root: string, name: string): Promise<boolean>
  pull(root: string): Promise<boolean>
  push(root: string): Promise<void>
  init(root: string): Promise<void>
  conflict(root: string, path: string): Promise<Conflict>
  /** null takes the file away */
  resolve(root: string, path: string, text: string | null): Promise<void>
  finishMerge(root: string): Promise<void>
  abortMerge(root: string): Promise<void>
}

export interface HttpAsk { method: string; url: string; headers: [string, string][]; body: string; follow: boolean; seconds: number }
export interface HttpAnswer { status: number; reason: string; headers: [string, string][]; body: string; size: number; ms: number; note: string }
export interface Jdk { version: number; path: string }
export interface JavaInfo { runtime: string; /** why Java cannot be used, or "" */ problem: string; index: string; jdks: Jdk[]; /** source folders of a project without a build file */ sources?: string[]; /** there is Java in the folder */ java?: boolean; /** one of its files */ sample?: string }
export interface JavaHost {
  info(root: string, more: string[]): Promise<JavaInfo>
  start(root: string, heap: number, hear: (message: string) => void, end: (why: string) => void, fresh?: boolean): Promise<Link>
  connect(port: number, hear: (message: string) => void, end: (why: string) => void): Promise<Link>
}
export interface ProjectInfo { module: string; webapp: string; maven: boolean; gradle: boolean; scripts: string[]; mavenCommand: string }
export interface TomcatPlan { home: string; port: number; context: string; webapp: string; classes: string[]; jars: string[]; jdk: string }
export interface TomcatReady { base: string; classPath: string[]; main: string; vmArgs: string[]; url: string; major: number }
export interface Terminal { id: number; pid: number; write(text: string): Promise<void>; drawn(n: number): void; resize(cols: number, rows: number): Promise<void>; stop(): Promise<void> }
export interface TermHost {
  shell(): Promise<string[]>
  start(command: string[], dir: string, env: Record<string, string>, cols: number, rows: number, hear: (bytes: Uint8Array) => void, end: (code: number) => void): Promise<Terminal>
}

/** Everything that needs the program around the page. */
export interface Host {
  vcs: import('./vcs/host').VcsHost
  server: import('./servers/host').ServersHost
  setup: import('./setup/host').SetupHost
  list(dir: string, all: boolean): Promise<Entry[]>
  read(path: string): Promise<FileText>
  bytes(path: string): Promise<Uint8Array>
  /** in the program Windows has for it; `choose` asks which one */
  openOutside(path: string, choose: boolean): Promise<void>
  showInFolder(path: string): Promise<void>
  save(file: FileText): Promise<string>
  findFiles(root: string, text: string, max: number): Promise<FileHit[]>
  findText(root: string, query: Query, max: number): Promise<TextHits>
  endpoints(root: string): Promise<Endpoint[]>
  /** the mapper files with their ids and lines */
  mappers(root: string): Promise<{ ns: string; path: string; ids: [string, number][] }[]>
  steps(root: string, path: string, line: number): Promise<Step[]>
  git: GitHost
  agents: AgentsHost
  http(ask: HttpAsk): Promise<HttpAnswer>
  java: JavaHost
  /** servers of other languages; "" when there is none */
  lang: { find(kind: string): Promise<string>; start(kind: string, root: string, hear: (message: string) => void, end: (why: string) => void): Promise<Link> }
  db: { drivers(root: string, settings: string): Promise<string[]>; start(hear: (message: string) => void, end: (why: string) => void): Promise<Link> }
  term: TermHost
  /** what can be started in a folder besides classes */
  project(root: string): Promise<ProjectInfo>
  tomcat(root: string, plan: TomcatPlan): Promise<TomcatReady>
  browse(url: string): Promise<void>
  /** Makes an empty file or folder and gives its path. */
  create(dir: string, name: string, folder: boolean, text: string): Promise<string>
  rename(from: string, to: string): Promise<void>
  /** Into the recycle bin. */
  remove(path: string): Promise<void>
  startFolder(): Promise<string>
  /** "" when nothing was chosen. */
  pickFolder(): Promise<string>
  pickFile(title: string, ext: string): Promise<string>
  setTitle(title: string): Promise<void>
  /** The window itself; `onSize` tells at once and after every change whether it fills the screen. */
  window: { drag(): Promise<void>; minimize(): Promise<void>; toggle(): Promise<void>; close(): Promise<void>; onSize(run: (full: boolean) => void): Promise<void> }
  onFocus(run: () => void): Promise<void>
  /** `mayClose` answers false to stay open. */
  onClose(mayClose: () => Promise<boolean>): Promise<void>
}

/** `line` from 1, `col` from 0. */
export interface Place { path: string; line: number; col: number; endCol?: number }

export const errorText = (e: unknown) => typeof e === 'string' ? e : e instanceof Error ? e.message : String(e)
