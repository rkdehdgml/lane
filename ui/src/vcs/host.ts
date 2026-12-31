// What version control needs from the program around the page, and the commands app/src/main.rs has to offer. All run off the window's thread (`away`).
//
//   vcs_tools() -> Vec<svn::Found>                                              svn::tools()
//   vcs_run(root, line, file, files: Vec<String>, message) -> svn::Ran          svn::run(&root, &line, &file, &files, &message)
//   vcs_stop(root) -> bool                                                     Ok(svn::stop(&root))
//   git_merged(root) -> Vec<String>                                             git::merged(&root)
//   git_take(root, path, theirs: bool)                                          git::take(&root, &path, theirs)
//   svn_working(root) -> bool                                                   Ok(svn::working(&root))
//   svn_status(root) -> svn::Status                                             svn::status(&root)
//   svn_incoming(root) -> Vec<git::Change>                                      svn::incoming(&root)
//   svn_diff(root, path, kind) -> git::Sides                                    svn::diff(&root, &path, &kind)
//   svn_update(root) -> bool                                                    svn::update(&root)
//   svn_switch(root, url) -> bool                                               svn::switch(&root, &url)
//   svn_connect(root, url)                                                      svn::connect(&root, &url)
//   svn_commit(root, paths, message) -> String                                  svn::commit(&root, &paths, &message)
//   svn_revert(root, paths)                                                     svn::revert(&root, &paths)
//   svn_lock(root, paths, on: bool)                                             svn::lock(&root, &paths, on)
//   svn_log(root, path, from: u64, max: usize) -> Vec<svn::Revision>            svn::log(&root, &path, from, max)
//   svn_file_diff(root, revision: u64, path, old, kind) -> git::Sides           svn::revision_diff(&root, revision, &path, &old, &kind)
//   svn_conflict(root, path) -> git::Conflict                                   svn::conflict(&root, &path)
//   svn_resolve(root, path, text: Option<String>)                               svn::resolve(&root, &path, text.as_deref())
//   svn_take(root, path, theirs: bool)                                          svn::take(&root, &path, theirs)
//   past_list(root) -> Vec<svn::Past>                                           svn::past(&root)
//   past_diff(path, at: u64) -> git::Sides                                      svn::past_diff(&path, at)
//   past_restore(path, at: u64)                                                 svn::past_restore(&path, at)
//
// And one line in the command `save` that exists already, before files::save, or there is no Local History:
//   let _ = lane_core::svn::remember(Path::new(&file.path));
import type { Change, Commit, Conflict, Host, Sides } from '../types'
import type { VcsSaved } from './model'

export interface Found { id: string; path: string; version: string; problem: string }
export interface Ran { shown: string; code: number; out: string }
export interface SvnStatus { url: string; path: string; revision: number; changes: Change[] }
export interface Revision { revision: number; author: string; date: string; title: string; /** all of what was written */ message?: string; path: string; files: Change[] }
/** `at`: milliseconds since 1970 */
export interface Past { path: string; at: number; size: number }
/** Git's commits also carry the nearest local branch, which ../types.ts does not name. */
export type Logged = Commit & { branch?: string; /** in the history of one file: its name then */ path?: string }

/** A piece of a file that is put together: what both sides have (`same`), or what each of them has there. Texts keep their line ends. */
export interface Part { clash: boolean; same: string; ours: string; theirs: string }
/** What the program knows of a conflict besides the texts. */
export type Clash = Conflict & {
  /** put together anew from the texts of both sides; empty when that cannot be done */
  parts?: Part[]
  /** the file on disk: "" as the merge left it, changed since then, gone, or not to be read */
  state?: '' | 'typed' | 'gone' | 'broken'
}

export interface SvnHost {
  working(root: string): Promise<boolean>
  status(root: string): Promise<SvnStatus>
  /** asks the server */
  incoming(root: string): Promise<Change[]>
  diff(root: string, path: string, kind: string): Promise<Sides>
  /** the file on disk against the newest of the server, which is asked */
  incomingDiff(root: string, path: string, kind: string): Promise<Sides>
  /** true: conflicts wait to be solved */
  update(root: string): Promise<boolean>
  switch(root: string, url: string): Promise<boolean>
  connect(root: string, url: string): Promise<void>
  /** the new revision */
  commit(root: string, paths: string[], message: string): Promise<string>
  revert(root: string, paths: string[]): Promise<void>
  lock(root: string, paths: string[], on: boolean): Promise<void>
  /** from this revision on down; 0 is the newest. Asks the server */
  log(root: string, from: number, max: number, path?: string): Promise<Revision[]>
  fileDiff(root: string, revision: number, path: string, old: string, kind: string): Promise<Sides>
  conflict(root: string, path: string): Promise<Conflict>
  /** null: as the folder is now */
  resolve(root: string, path: string, text: string | null): Promise<void>
  take(root: string, path: string, theirs: boolean): Promise<void>
}
export interface VcsHost {
  tools(): Promise<Found[]>
  /** Runs a command the user wrote; `{file}`, `{files}` and `{message}` are filled in. No shell takes part. */
  run(root: string, line: string, file: string, files: string[], message: string): Promise<Ran>
  /** Ends the svn or the command of the user that runs for this folder. False: nothing ran. */
  stop?(root: string): Promise<boolean>
  /** files the commit of a merge will hold */
  merged(root: string): Promise<string[]>
  take(root: string, path: string, theirs: boolean): Promise<void>
  svn: SvnHost
  past(root: string): Promise<Past[]>
  pastDiff(path: string, at: number): Promise<Sides>
  pastRestore(path: string, at: number): Promise<void>
}

export interface VcsNeeds {
  host: Pick<Host, 'git' | 'read'>
  vcs: VcsHost
  /** all open projects, the present one first */
  projects(): string[]
  /** paths of files with unsaved text */
  unsaved(): string[]
  /** the file in the editor, or "" */
  here(): string
  open(path: string): void
  /** Files on disk were changed from here: open ones and the tree are read again. */
  touched(): unknown
  /** What `save` was given last time, or whatever was kept: it is checked here. */
  saved(): unknown
  save(now: VcsSaved): void
  /** Brings `el` to the front as a page that fills the window, then calls `shown`. */
  show(): void
  tell(text: string): void
  /** the name of the agent session that wrote the file, or "" */
  who?(path: string): string
  /** Only the tests give one. */
  panes?(): Promise<Panes>
}
/** Texts on screen; loaded when the first one is shown. */
export interface Pane { destroy(): void }
export interface EditPane extends Pane { text(): string; set(text: string, marks: [number, number][]): void }
export interface Panes {
  /** two versions beside each other */
  diff(parent: HTMLElement, path: string, old: string, text: string): Pane
  /** plain text to look at */
  read(parent: HTMLElement, name: string, text: string): Pane
  /** One text with marked lines (from 1, both ends inside); `typed` makes it one that can be edited. */
  pane(parent: HTMLElement, path: string, label: string, text: string, marks: [number, number][], typed?: () => void): EditPane
  /** lines that differ, for each side */
  differ(a: string, b: string): { a: [number, number][]; b: [number, number][] }
}
