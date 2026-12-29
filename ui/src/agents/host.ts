// What the agents need from the program around the page. The shapes are those of ../../../core/src/agents.rs and the files beside it.
//
// Tauri command -> Rust (one `Hub` is kept for the life of the window, bots by number like terminals):
//   agents_listen(hear: Channel<Event>)              Hub::start(hear)
//   agents_prepare(ask: Launch) -> Ready             hub.prepare(&ask)
//   agents_forget(session)                           hub.forget(&session)
//   agents_changes(session, path) -> Option<Sides>   hub.changes(&session, &path)
//   agents_settle(session, path, base)               hub.settle(&session, &path, &base)
//   agents_tools() -> Vec<Tool>                      agents::tools()
//   agents_account(tool, id) -> Account              agents::account(&tool, &id)
//   agents_account_add() -> String                   agents::account_add()
//   agents_bot(ask: Ask, hear: Channel<News>) -> u32 Bot::start(&ask, hear)
//   agents_bot_answer(id, ask, allow)                bot.answer(&ask, allow)
//   agents_bot_stop(id)                              drops the bot
//   agents_load(name) -> String                      agents::load(&name)
//   agents_keep(name, text)                          agents::keep(&name, &text)
import type { EditorState, TransactionSpec } from '@codemirror/state'
import type { Host, Place, Sides, TermHost } from '../types'

export type Tooling = 'claude' | 'codex'
export type Agent = Tooling | 'shell'
export type Shell = 'powershell' | 'bash' | 'cmd' | 'wsl'
/** Used part of a limit in percent, and when it starts anew (seconds since 1970). */
export interface Limit { used: number; resets: number }
export interface AgentEvent { session: string; kind: 'start' | 'prompt' | 'tool' | 'did' | 'ask' | 'stop' | 'end' | 'limits'; tool: string; text: string; files: string[]; five: Limit | null; week: Limit | null }
export interface Launch { session: string; agent: Agent; shell: Shell; dir: string; context: string; prompt: string; account: string; login: boolean }
export interface Ready { command: string[]; env: Record<string, string>; end: string }
export interface Tool { id: string; name: string; path: string; version: string; problem: string }
export interface AccountState { loggedIn: boolean | null; plan: string; five: Limit | null; week: Limit | null; note: string }
export interface BotAsk { agent: Tooling; account: string; dir: string; edit: boolean; rules: string; prompt: string; resume: string }
export type BotNews = { kind: 'session'; id: string } | { kind: 'doing' | 'text'; text: string } | { kind: 'ask'; id: string; tool: string; text: string; files: string[] } | { kind: 'cancel'; id: string } | { kind: 'end'; error: string }
export interface BotRun { answer(ask: string, allow: boolean): Promise<void>; stop(): Promise<void> }

export interface AgentsHost {
  listen(hear: (e: AgentEvent) => void): Promise<void>
  prepare(ask: Launch): Promise<Ready>
  forget(session: string): Promise<void>
  /** A file without and with what the session did to it; null when nothing is left of it. */
  changes(session: string, path: string): Promise<Sides | null>
  /** From now on `base` counts as the file without the session. */
  settle(session: string, path: string, base: string): Promise<void>
  tools(): Promise<Tool[]>
  account(tool: Tooling, id: string): Promise<AccountState>
  accountAdd(): Promise<string>
  bot(ask: BotAsk, hear: (n: BotNews) => void): Promise<BotRun>
  /** Kept texts by name; "" when there is none. */
  load(name: string): Promise<string>
  keep(name: string, text: string): Promise<void>
}

/** `line` and `to` from 1; `text` is what is selected, or "". */
export interface Here { path: string; line: number; to: number; text: string }
export interface Problem { path: string; line: number; text: string; error: boolean }
/** An open file in the editor. */
export interface OpenDoc { state: EditorState; dirty: boolean; apply(spec: TransactionSpec): void; save(): Promise<unknown> }
export type Screen = 'agents' | 'side' | 'workflow' | 'flows' | 'chat' | 'notes' | 'agentPrefs'
/** A terminal on screen, as `Console` in ../console.ts is one. */
export interface Terminalish { el: HTMLElement; running: boolean; code: number | null; onend: ((code: number) => void) | null; run(job: { command: string[]; dir: string; env?: Record<string, string> }): Promise<void>; type(text: string): void; resize(): void; focus(): void; recolour(): void; stop(): Promise<void>; dispose(): void }

export interface AgentsNeeds {
  host: AgentsHost
  files: Pick<Host, 'read' | 'save' | 'create' | 'list' | 'git' | 'term' | 'pickFolder'>
  /** the folder that is open now, or "" */
  root(): string
  /** all open projects, the present one first */
  projects(): string[]
  here(): Here | null
  problems(): Problem[]
  unsaved(): string[]
  /** files of the request the cursor stands in */
  route(): Promise<string[]>
  /** tables and columns without any rows; "" when no database is connected */
  tables(): Promise<string>
  /** the last error of a running server; "" when there is none */
  serverError(): string
  /** compares the names in page, mapper and database for the file in the editor */
  links(): Promise<{ title: string; all: number; bad: number; /** why there was nothing to compare */ none?: string }>
  /** how the tests of the project (the present one unless told) are run; null when it has none */
  tests(root?: string): Promise<{ command: string[]; env?: Record<string, string> } | null>
  doc(path: string): OpenDoc | null
  /** Files were written from outside: open ones are read again. */
  disk(paths: string[]): Promise<unknown>
  open(place: Place): Promise<unknown>
  /** a file that is only known by its name */
  openNamed(name: string, line: number): void
  /** Brings a screen to the front; `side` stands to the right of the editor. Then calls `Agents.shown`. */
  show(screen: Screen): void
  showChanges(path?: string, root?: string): void
  showTests(): void
  /** the other parts of the settings, by the name in the tree */
  preferences(name: string): void
  tell(text: string): void
  /** Only the tests give one; otherwise a `Console` is loaded when the first session opens. */
  makeConsole?(term: TermHost): Promise<Terminalish>
}
