import type { FileHit, Jdk, Query, TextHits } from '../types'
// The same shapes as in ../../../core/src/setup.rs and perf.rs.
export interface Found { name: string; path: string; problem: string; kinds: string[]; vcs: string; run: string; project: boolean }
export interface Survey { here: Found; inside: Found[] }
export interface Facts { jdks: Jdk[]; python: string; node: string; npm: string; pnpm: string; yarn: string; maven: string; gradle: string; svn: string; git: string; home: string }
export type Kind = 'spring' | 'java' | 'web' | 'ts' | 'py' | 'mvn' | 'egov' | 'any'
export interface NewProject { kind: Kind; name: string; dir: string; build: string; java: number; runtime: string; tomcat: string; template: string; manager: string; venv: boolean; file: string; version: string }
export interface Created { path: string; open: string; next: string; notes: string[] }
export interface ToolsAsk { root: string; settings: string; heap: number; jdk: string; added: [id: string, path: string][] }
export interface Check { what: string; need: string; now: string; result: 'ok' | 'bad' | 'clash' | 'info' }
export type ToolGroup = 'lang' | 'frame' | 'db' | 'quality' | 'team'
export interface Tool { id: string; name: string; note: string; group: ToolGroup; path: string; version: string; get: string; checks: Check[]; rivals: string[]; own: boolean }
export interface Backup { path: string; time: number; text: string }
export type ProcessPart = 'lane' | 'screen' | 'java' | 'db' | 'server' | 'test' | 'lang' | 'git' | 'terminal' | 'other'
export interface Process { pid: number; parent: number; name: string; part: ProcessPart; memory: number }
export interface Report { processes: Process[]; total: number; heap: { used: number; size: number } | null; heapNote: string; ram: number; free: number }

/** What these screens need from the program; each is one command there. */
export interface SetupHost {
  look(paths: string[]): Promise<Found[]>
  survey(dir: string): Promise<Survey>
  facts(jdks: string[]): Promise<Facts>
  create(ask: NewProject): Promise<Created>
  tools(ask: ToolsAsk): Promise<Tool[]>
  /** id and path of a file or folder that a person chose */
  register(path: string): Promise<[id: string, path: string]>
  backup(kind: string, text: string): Promise<string>
  backups(kind: string): Promise<Backup[]>
  times(paths: string[]): Promise<number[]>
  /** What was written in these projects after a time, by whom ever, with when. */
  changed(roots: string[], since: number): Promise<[path: string, time: number][]>
  encoding(root: string): Promise<string>
  /** `all` looks into node_modules and target too */
  findText(root: string, query: Query, max: number, all: boolean): Promise<TextHits>
  findFiles(root: string, text: string, max: number, all: boolean): Promise<FileHit[]>
  /** for the next start of the Java analysis */
  lombok(on: boolean): Promise<void>
  measure(): Promise<Report>
  /** milliseconds since the program began */
  sinceStart(): Promise<number>
  /** starts the program anew; open terminals and servers end */
  restart(): Promise<void>
}
