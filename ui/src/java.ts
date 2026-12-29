import type { Text } from '@codemirror/state'
import { Calm } from './latest'
import { at, type CodeAction, type Command, type CompletionItem, type Diagnostic, type DocSymbol, type Hover, type Location, pos, type Signatures, steps, type TextEdit, toPath, toUri, type WorkspaceEdit } from './lsp'
import { base, ext, key } from './paths'
import { Rpc } from './rpc'
import type { Doc } from './tabs'
import { errorText, type FileText, type JavaHost, type JavaInfo } from './types'

export type JavaState = 'off' | 'starting' | 'ready' | 'failed'
export interface JavaSettings { on: boolean; /** compiles after every saving */ auto?: boolean; heap: number; idle: number; jdk: string; maven: string }
export interface Accessor { fieldName: string; isStatic: boolean; generateGetter: boolean; generateSetter: boolean; typeName: string }
export interface Destination { displayName: string; uri: string; path: string; project: string; isDefaultPackage: boolean; isParentOfSelectedFile: boolean }
export interface Refactored { edit?: WorkspaceEdit; errorMessage?: string }
export interface JavaNeeds {
  host: JavaHost
  root(): string
  /** all open projects; the server looks after each of them */
  roots?(): string[]
  settings(): JavaSettings
  read?(path: string): Promise<string>
  /** as it is on disk, with its encoding */
  file?(path: string): Promise<FileText>
  /** Something to see changed: state, progress or problems of the file (undefined: of none). */
  changed(path?: string): void
  apply(edit: WorkspaceEdit): Promise<boolean>
  tell(text: string): void
  /** more settings for the server, over its own */
  more?(): { import?: object; format?: object }
}
export interface Open { doc: Doc; uri: string; version: number; sent: Text }
export const isJava = (path: string) => ext(path) === 'java'
const VIRTUAL = 'JDT:\\'
export const isVirtual = (path: string) => path.toUpperCase().startsWith(VIRTUAL)

/** The Java language server of the open folder: started when the first Java file is opened, stopped when it is no longer used. */
export class Java {
  state: JavaState = 'off'
  /** What it is doing, or why it failed. */
  note = ''
  info: JavaInfo | null = null
  readonly problems = new Map<string, Diagnostic[]>()
  protected rpc: Rpc | null = null
  protected ready: Promise<void> | null = null
  protected open = new Map<string, Open>()
  private classes = new Map<string, string>()
  private calm = new Calm(200, () => this.flushAll())
  protected used = Date.now()
  protected failures = 0
  /** The next start leaves out what was kept from earlier; done once for a folder. */
  private afresh = false
  private remade = false
  /** Signs after which it is asked at once. */
  triggers = '.@'
  get java() { return this.languageId('') === 'java' }
  protected mine(path: string) { return isJava(path) }
  protected languageId(_path: string) { return 'java' }
  constructor(private need: JavaNeeds) { setInterval(() => this.rest(), 30_000) }

  get pid() { return this.rpc?.pid ?? 0 }
  protected set(state: JavaState, note = '') { this.state = state; this.note = note; this.need.changed() }

  /** Starts it if it is not running, and waits until it can answer. */
  start(): Promise<void> {
    this.used = Date.now()
    if (this.ready) return this.ready
    const root = this.need.root(), s = this.need.settings()
    if (!root || !s.on) return Promise.reject(new Error('Java 분석이 꺼져 있습니다. 설정에서 켤 수 있습니다.'))
    const rpc = this.rpc = new Rpc()
    this.set('starting')
    const mine = () => this.rpc === rpc, fresh = this.afresh
    let began = false
    this.afresh = false
    this.ready = (async () => {
      const info = this.info = await this.look(root)
      if (info.problem) throw new Error(info.problem)
      const up = new Promise<void>((done, fail) => {
        rpc.ended = why => { fail(new Error(why || '분석 서버가 끝났습니다.')); if (mine() && this.state === 'ready') this.crashed(why) }
        rpc.on('language/status', (p: { type: string; message: string }) => {
          if (p.type === 'ServiceReady') done()
          else if (mine() && this.state === 'starting' && p.type === 'Starting') { this.note = p.message.replace(/^(\d+)%.*?(?: - (.*))?$/s, (_, n: string, what: string | undefined) => `${Math.min(99, Number(n))}%${what ? ' ' + base(what) : ''}`); this.need.changed() }
          else if (p.type === 'Error') {
            console.warn('java', p.message)
            // It may live on without ever getting ready.
            if (mine() && this.state === 'starting') setTimeout(() => fail(new Error(p.message || '분석을 시작하지 못했습니다.')), 15_000)
          }
        })
      })
      up.catch(() => undefined)
      rpc.on('textDocument/publishDiagnostics', (p: { uri: string; diagnostics: Diagnostic[] }) => {
        const path = toPath(p.uri)
        if (!mine() || !path) return
        if (p.diagnostics.length) this.problems.set(key(path), p.diagnostics); else this.problems.delete(key(path))
        this.need.changed(path)
      })
      rpc.on('workspace/configuration', (p: { items: unknown[] }) => p.items.map(() => null))
      rpc.on('workspace/applyEdit', async (p: { edit: WorkspaceEdit }) => ({ applied: await this.take(p.edit) }))
      rpc.on('workspace/executeClientCommand', () => null)
      rpc.on('window/showMessageRequest', () => null)
      rpc.on('window/showMessage', (p: { type: number; message: string }) => { if (p.type === 1) this.need.tell(`Java: ${p.message}`) })
      await rpc.open((hear, end) => { began = true; return this.need.host.start(root, s.heap, hear, end, fresh) })
      if (!mine()) { rpc.stop(); throw new Error('멈췄습니다.') }
      const uri = toUri(root)
      await rpc.ask('initialize', {
        processId: null, rootUri: uri, workspaceFolders: this.folders.map(f => ({ uri: toUri(f), name: base(f) })),
        // This server reads the folders from its own options, not from the ones of the protocol.
        initializationOptions: { workspaceFolders: this.folders.map(toUri), settings: this.config(info), bundles: [info.runtime + '\\java-debug.jar'], extendedClientCapabilities: { classFileContentsSupport: true, progressReportProvider: false, overrideMethodsPromptSupport: false } },
        capabilities: {
          workspace: { applyEdit: true, workspaceEdit: { documentChanges: true, resourceOperations: ['create', 'rename', 'delete'] }, configuration: true, workspaceFolders: true, didChangeWatchedFiles: { dynamicRegistration: true } },
          textDocument: {
            synchronization: { didSave: true }, publishDiagnostics: { tagSupport: { valueSet: [1, 2] } }, hover: { contentFormat: ['markdown'] }, definition: {}, references: {}, rename: { prepareSupport: true }, formatting: {}, implementation: {},
            documentSymbol: { hierarchicalDocumentSymbolSupport: true }, signatureHelp: { signatureInformation: { parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true }, contextSupport: true },
            completion: { contextSupport: true, completionItem: { snippetSupport: true, documentationFormat: ['markdown'], labelDetailsSupport: true, resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] } } },
            codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ['quickfix', 'refactor', 'source', 'source.organizeImports'] } }, dataSupport: true, resolveSupport: { properties: ['edit'] } },
          },
        },
      })
      rpc.tell('initialized', {})
      // Files may be told before it is ready; their problems then come as soon as possible.
      this.connected = true
      for (const o of this.open.values()) this.hello(o)
      await up
      if (!mine()) throw new Error('멈췄습니다.')
      if (info.sample && !this.open.size) await this.wake(info.sample)
      if (!mine()) throw new Error('멈췄습니다.')
      this.failures = 0
      this.set('ready')
      // Projects may have been opened while it was starting.
      void this.projects().catch(e => console.warn('java', e))
    })()
    this.ready.catch(e => {
      if (!mine()) return
      rpc.stop(); this.clear()
      // Its kept notes may be broken: once, they are made anew.
      if (began && this.java && !this.remade) { this.remade = this.afresh = true; console.info('java', errorText(e)); this.start().catch(() => undefined); return }
      if (this.failures++ < 3) console.warn('java', e)
      this.set('failed', errorText(e).split('\n').slice(0, 6).join('\n'))
    })
    return this.ready
  }
  private folders: string[] = []
  /** What is known of all projects together. Those without any Java stay out. */
  private async look(root: string) {
    const more = this.need.settings().jdk ? [this.need.settings().jdk] : [], first = await this.need.host.info(root, more), rest = (this.need.roots?.() ?? []).filter(r => key(r) !== key(root))
    const others = await Promise.all(rest.map(r => this.need.host.info(r, more).then(i => ({ r, i }), () => null))), java = others.filter(o => !!o?.i.java) as { r: string; i: JavaInfo }[]
    this.folders = [root, ...java.map(o => o.r)]
    return { ...first, sources: [first, ...java.map(o => o.i)].flatMap(i => i.sources ?? []) }
  }
  /** Projects were opened or closed while the server runs. */
  async projects() {
    if (this.state !== 'ready' || !this.info) return
    const rpc = this.rpc, had = this.folders, root = this.need.root()
    if (!root) return
    const info = await this.look(root)
    if (rpc !== this.rpc || !rpc) return
    const face = (all: string[]) => all.map(f => ({ uri: toUri(f), name: base(f) })), lacks = (a: string[], b: string[]) => a.filter(x => !b.some(y => key(x) === key(y)))
    const added = lacks(this.folders, had), removed = lacks(had, this.folders)
    this.info = info
    if (!added.length && !removed.length) return
    this.configure()
    rpc.tell('workspace/didChangeWorkspaceFolders', { event: { added: face(added), removed: face(removed) } })
  }
  /** Without a build file the server takes a folder for a project only once it has seen one of its files. */
  private async wake(path: string) {
    const rpc = this.rpc!, uri = toUri(path), text = await this.need.read?.(path).catch(() => '')
    if (!text) return
    rpc.tell('textDocument/didOpen', { textDocument: { uri, languageId: 'java', version: 1, text } })
    const query = base(path).replace(/\.java$/i, '')
    for (let i = 0; i < 30 && rpc === this.rpc; i++) {
      const got = await rpc.ask<unknown[] | null>('java/searchSymbols', { query, maxResults: 3, sourceOnly: true }).catch(() => null)
      if (got?.length) break
      await new Promise(r => setTimeout(r, 300))
    }
    if (!this.open.has(key(path))) rpc.tell('textDocument/didClose', { textDocument: { uri } })
  }
  protected connected = false
  private config(info: JavaInfo) {
    const s = this.need.settings(), names = (v: number) => v <= 8 ? `JavaSE-1.${v}` : `JavaSE-${v}`, seen = new Set<number>()
    const chosen = s.jdk && info.jdks.find(j => key(j.path) === key(s.jdk))
    const runtimes = [...chosen ? [chosen] : [], ...info.jdks].filter(j => !seen.has(j.version) && seen.add(j.version)).map((j, i) => ({ name: names(j.version), path: j.path, default: i === 0 }))
    const more = this.need.more?.() ?? {}
    return { java: {
      ...more.format && { format: more.format },
      ...info.sources?.length && { project: { sourcePaths: info.sources } },
      configuration: { runtimes, updateBuildConfiguration: 'automatic', maven: s.maven ? { userSettings: s.maven } : {} }, import: { gradle: { enabled: true }, maven: { enabled: true, ...(more.import as { maven?: object } | undefined)?.maven }, exclusions: ['**/node_modules/**', '**/.metadata/**', '**/target/**', '**/.git/**'] },
      autobuild: { enabled: s.auto !== false }, maxConcurrentBuilds: 1, signatureHelp: { enabled: true }, referencesCodeLens: { enabled: false }, implementationsCodeLens: { enabled: false }, inlayHints: { parameterNames: { enabled: 'all' } },
      completion: { enabled: true, maxResults: 80, guessMethodArguments: 'insertBestGuessedArguments', importOrder: ['java', 'javax', 'jakarta', 'org', 'com', ''] }, contentProvider: { preferred: null }, foldingRange: { enabled: false }, selectionRange: { enabled: false },
    } }
  }
  protected crashed(why: string) {
    this.clear()
    this.need.tell(`${this.languageId('') === 'java' ? 'Java' : '언어'} 분석 서버가 끝났습니다. 파일을 다시 쓰면 켜집니다.`)
    this.set('off', why)
  }
  protected clear() { this.lent.clear(); this.rpc = null; this.ready = null; this.connected = false; const had = [...this.problems.keys()]; this.problems.clear(); for (const p of had) this.need.changed(p) }
  stop() {
    const r = this.rpc
    this.clear()
    r?.stop()
    this.set('off')
  }
  /** For another folder. */
  reset() { this.stop(); this.open.clear(); this.classes.clear(); this.failures = 0; this.remade = this.afresh = false }
  /** Kept only while it is used: with no Java file open for a minute, or nothing asked for the set time, it ends. */
  private rest() {
    if (this.state !== 'ready' || this.held > 0) return
    const quiet = Date.now() - this.used
    if ((!this.open.size && quiet > 60_000) || quiet > this.need.settings().idle * 60_000) this.stop()
  }
  /** While something else needs it (a running program). */
  held = 0

  // ---- files
  add(doc: Doc) {
    if (!this.mine(doc.path) || isVirtual(doc.path) || this.open.has(key(doc.path))) return
    const o: Open = { doc, uri: toUri(doc.path), version: 0, sent: doc.state.doc }
    this.open.set(key(doc.path), o)
    if (this.lent.delete(key(doc.path)) && this.connected) this.rpc?.tell('textDocument/didClose', { textDocument: { uri: o.uri } })
    if (this.connected) this.hello(o)
    if (this.need.settings().on && this.need.root() && this.state !== 'failed') this.start().catch(() => undefined)
  }
  protected hello(o: Open) { o.sent = o.doc.state.doc; this.rpc?.tell('textDocument/didOpen', { textDocument: { uri: o.uri, languageId: this.languageId(o.doc.path), version: ++o.version, text: o.sent.toString() } }) }
  drop(path: string) {
    const o = this.open.get(key(path))
    if (!o) return
    this.open.delete(key(path))
    if (this.connected) this.rpc?.tell('textDocument/didClose', { textDocument: { uri: o.uri } })
  }
  touched(doc: Doc) { if (this.open.has(key(doc.path))) { this.used = Date.now(); if (this.connected) this.calm.poke(); else if (this.state === 'off') this.start().catch(() => undefined) } }
  private flush(o: Open) {
    const now = o.doc.state.doc
    if (!this.connected || now === o.sent) return
    o.sent = now
    this.rpc?.tell('textDocument/didChange', { textDocument: { uri: o.uri, version: ++o.version }, contentChanges: [{ text: now.toString() }] })
  }
  private flushAll() { for (const o of this.open.values()) this.flush(o) }
  saved(path: string) {
    const o = this.open.get(key(path))
    if (!this.connected) return
    if (o) { this.flush(o); this.rpc?.tell('textDocument/didSave', { textDocument: { uri: o.uri } }) }
    this.disk([path])
  }
  /** Files that were changed (2), made (1) or removed (3) on disk. */
  disk(paths: string[], type: 1 | 2 | 3 = 2) { if (this.connected && paths.length) this.rpc?.tell('workspace/didChangeWatchedFiles', { changes: paths.map(p => ({ uri: toUri(p), type })) }) }

  // ---- questions
  private uri(path: string) { return isVirtual(path) ? this.classes.get(key(path)) ?? '' : toUri(path) }
  can(path: string) { return isVirtual(path) || this.open.has(key(path)) }
  /** Asks about a file with its newest text. */
  async ask<T>(method: string, params: object, path?: string, signal?: AbortSignal): Promise<T> {
    await this.start()
    const o = path && this.open.get(key(path))
    if (o) this.flush(o)
    const all = path ? { textDocument: { uri: this.uri(path) }, ...params } : params
    return this.rpc!.ask<T>(method, all, signal)
  }
  command<T>(command: string, ...args: unknown[]) { return this.ask<T>('workspace/executeCommand', { command, arguments: args }) }
  private where(doc: Doc, i = doc.state.selection.main.head) { return { position: pos(doc.state.doc, i) } }
  async complete(doc: Doc, i: number, char: string, signal: AbortSignal) {
    const r = await this.ask<CompletionItem[] | { items: CompletionItem[]; isIncomplete: boolean } | null>('textDocument/completion', { ...this.where(doc, i), context: char ? { triggerKind: 2, triggerCharacter: char } : { triggerKind: 1 } }, doc.path, signal)
    return !r ? { items: [], isIncomplete: false } : Array.isArray(r) ? { items: r, isIncomplete: false } : r
  }
  resolve(item: CompletionItem) { return this.ask<CompletionItem>('completionItem/resolve', item) }
  hover(doc: Doc, i: number) { return this.ask<Hover>('textDocument/hover', this.where(doc, i), doc.path) }
  signature(doc: Doc, i: number) { return this.ask<Signatures | null>('textDocument/signatureHelp', this.where(doc, i), doc.path) }
  async places(doc: Doc, what: 'definition' | 'implementation' | 'references', i?: number): Promise<Location[]> {
    const r = await this.ask<Location | (Location | { targetUri: string; targetSelectionRange: Location['range'] })[] | null>('textDocument/' + what, { ...this.where(doc, i), ...what === 'references' && { context: { includeDeclaration: false } } }, doc.path)
    return (Array.isArray(r) ? r : r ? [r] : []).map(l => 'targetUri' in l ? { uri: l.targetUri, range: l.targetSelectionRange } : l)
  }
  async renameable(doc: Doc) {
    const r = await this.ask<{ placeholder?: string; range?: Location['range']; start?: Location['range']['start']; end?: Location['range']['end'] } | null>('textDocument/prepareRename', this.where(doc), doc.path)
    if (!r) return ''
    const range = r.range ?? (r.start && r.end ? { start: r.start, end: r.end } : null)
    return r.placeholder ?? (range ? doc.state.sliceDoc(at(doc.state.doc, range.start), at(doc.state.doc, range.end)) : '')
  }
  private line: Promise<unknown> = Promise.resolve()
  /** One after another: the first two checks of a change at once spoil a list in Eclipse for good, and every later one fails. */
  private inLine<T>(run: () => Promise<T>): Promise<T> { const p = this.line.then(run); this.line = p.catch(() => undefined); return p }
  rename(doc: Doc, newName: string) { return this.inLine(() => this.exact(() => this.ask<WorkspaceEdit | null>('textDocument/rename', { ...this.where(doc), newName }, doc.path), e => e)) }
  /** Files without a tab whose text the server got from here. */
  private lent = new Map<string, string>()
  /** The files without a tab where an edit stands on a line with other letters than English. There the server may have read the file in a wrong encoding, and its columns are then off. */
  private async unsure(edit: WorkspaceEdit) {
    const out: { path: string; file: FileText }[] = []
    for (const s of steps(edit)) {
      if (!('edits' in s) || !s.edits.length) continue
      const path = toPath(s.textDocument.uri), k = key(path)
      if (!path || !this.mine(path) || this.open.has(k) || this.lent.has(k) || out.some(o => key(o.path) === k)) continue
      const file = await this.need.file?.(path).catch(() => null)
      if (!file || /^[\x00-\x7f]*$/.test(file.text)) continue
      const lines = file.text.split('\n')
      if (s.edits.some(e => [e.range.start.line, e.range.end.line].some(n => /[^\x00-\x7f]/.test(lines[n] ?? '')))) out.push({ path, file })
    }
    return out
  }
  /** Asks for a change until every place in it is sure: the server gets the right text of the doubtful files and is asked again. */
  private async exact<T>(ask: () => Promise<T>, of: (t: T) => WorkspaceEdit | null | undefined): Promise<T> {
    for (let i = 0; i < 6; i++) {
      const got = await ask(), edit = of(got), some = edit ? await this.unsure(edit) : []
      if (!some.length) return got
      for (const { path, file } of some) { this.lent.set(key(path), path); this.rpc?.tell('textDocument/didOpen', { textDocument: { uri: toUri(path), languageId: this.languageId(path), version: 1, text: file.text } }) }
    }
    throw new Error('바꿀 자리를 확실히 알 수 없어 고치지 않았습니다. 쓰는 파일을 연 뒤 다시 하세요.')
  }
  /** The change is made or given up: the server reads the files itself again. */
  release() { for (const p of this.lent.values()) if (this.connected && !this.open.has(key(p))) this.rpc?.tell('textDocument/didClose', { textDocument: { uri: toUri(p) } }); this.lent.clear() }
  /** For a change that cannot be asked for twice. */
  private async take(edit: WorkspaceEdit) {
    const bad = (await this.unsure(edit)).filter(o => !o.file.encoding.startsWith('UTF'))
    if (bad.length) throw new Error(`인코딩 때문에 고칠 자리를 확실히 알 수 없습니다. 먼저 이 파일을 연 뒤 다시 하세요: ${bad.slice(0, 5).map(o => base(o.path)).join(', ')}`)
    return this.need.apply(edit)
  }
  format(doc: Doc, tabSize: number, insertSpaces: boolean) { return this.ask<TextEdit[] | null>('textDocument/formatting', { options: { tabSize, insertSpaces } }, doc.path) }
  /** The names of parameters to write before the arguments of these lines (from 0). */
  async hints(doc: Doc, from: number, to: number) { return await this.ask<{ position: Location['range']['start']; label: string | { value: string }[] }[] | null>('textDocument/inlayHint', { range: { start: { line: from, character: 0 }, end: { line: to, character: 0 } } }, doc.path) ?? [] }
  /** What a method implements or overrides. */
  async above(doc: Doc, i: number) { return await this.ask<{ displayName: string; uri: string; range: Location['range']; kind?: string }[] | null>('java/findLinks', { type: 'superImplementation', position: { textDocument: { uri: toUri(doc.path) }, ...this.where(doc, i) } }) ?? [] }
  async symbolsOf(uri: string) { return await this.askUri<DocSymbol[] | null>('textDocument/documentSymbol', uri) ?? [] }
  /** Like `ask`, for a file that need not be open. */
  private async askUri<T>(method: string, uri: string, params: object = {}) { this.flushAll(); return this.ask<T>(method, { textDocument: { uri }, ...params }) }
  symbols(doc: Doc) { return this.ask<DocSymbol[] | null>('textDocument/documentSymbol', {}, doc.path) }
  actions(doc: Doc, only?: string[]) {
    const { from, to } = doc.state.selection.main, range = { start: pos(doc.state.doc, from), end: pos(doc.state.doc, to) }
    const near = (this.problems.get(key(doc.path)) ?? []).filter(d => d.range.start.line <= range.end.line && d.range.end.line >= range.start.line)
    return this.ask<(CodeAction | Command)[] | null>('textDocument/codeAction', { range, context: { diagnostics: only ? [] : near, ...only && { only } } }, doc.path)
  }
  /** Where the selection is, in the words the server's own requests want. */
  private context(doc: Doc) { this.flushAll(); const { from, to } = doc.state.selection.main; return { textDocument: { uri: toUri(doc.path) }, range: { start: pos(doc.state.doc, from), end: pos(doc.state.doc, to) }, context: { diagnostics: [] } } }
  accessors(doc: Doc) { return this.ask<Accessor[] | null>('java/resolveUnimplementedAccessors', { ...this.context(doc), kind: 2 }) }
  makeAccessors(doc: Doc, accessors: Accessor[]) { return this.ask<WorkspaceEdit | null>('java/generateAccessors', { context: this.context(doc), accessors }) }
  extract(doc: Doc, tabSize: number, insertSpaces: boolean) { return this.inLine(() => this.ask<Refactored | null>('java/getRefactorEdit', { command: 'extractMethod', context: this.context(doc), options: { tabSize, insertSpaces }, commandArguments: [] })) }
  destinations(path: string) { this.flushAll(); return this.ask<{ destinations?: Destination[]; errorMessage?: string } | null>('java/getMoveDestinations', { moveKind: 'moveResource', sourceUris: [toUri(path)], params: null }) }
  move(path: string, destination: Destination) { return this.inLine(() => this.exact(() => this.ask<Refactored | null>('java/move', { moveKind: 'moveResource', sourceUris: [toUri(path)], params: null, destination, updateReferences: true }), r => r?.edit)) }
  types(query: string) { return this.ask<{ name: string; kind: number; containerName?: string; location: Location }[] | null>('java/searchSymbols', { query, maxResults: 60, sourceOnly: false }) }
  /** Compiles everything anew. 0 failed, 1 fine, 2 with errors, 3 cancelled */
  /** Reads a build file anew: pom.xml or build.gradle. */
  reconfigure(path: string) { this.rpc?.tell('java/projectConfigurationUpdate', { uri: toUri(path) }) }
  rebuild() { return this.ask<number>('java/buildWorkspace', true as unknown as object) }
  /** The settings changed in a way that needs no new start. */
  configure() { if (this.connected && this.info) this.rpc?.tell('workspace/didChangeConfiguration', { settings: this.config(this.info) }) }
  async act(a: CodeAction | Command) {
    if (typeof a.command === 'string') { await this.run(a as Command); return }
    let c = a as CodeAction
    if (!c.edit && !c.command && c.data !== undefined) { const asked = c; c = await this.exact(() => this.ask<CodeAction>('codeAction/resolve', asked), r => r.edit) }
    if (c.edit) await this.take(c.edit)
    if (c.command) await this.run(c.command)
  }
  private async run(c: Command) {
    // This one is meant for the editor, all others for the server.
    if (c.command === 'java.apply.workspaceEdit') { for (const e of c.arguments ?? []) await this.take(e as WorkspaceEdit); return }
    const r = await this.command<unknown>(c.command, ...c.arguments ?? [])
    if (r && typeof r === 'object' && ('changes' in r || 'documentChanges' in r)) await this.take(r as WorkspaceEdit)
  }
  /** A path for a place; classes out of a library get a made-up one. */
  path(uri: string) {
    const p = toPath(uri)
    if (p) return p
    let plain = uri; try { plain = decodeURIComponent(uri) } catch { /* as it is */ }
    const m = /([^/\\?<(=]+)[/(]([^/\\?<(=]+)\.class/.exec(plain), name = m ? `${VIRTUAL}${m[1]!}\\${m[2]!}.class` : `${VIRTUAL}${this.classes.size}.class`
    this.classes.set(key(name), uri)
    return name
  }
  async readClass(path: string): Promise<FileText> {
    const uri = this.classes.get(key(path))
    if (!uri) throw '이 클래스는 프로젝트를 다시 분석한 뒤 다시 열어야 합니다.'
    const text = await this.ask<string>('java/classFileContents', { uri })
    return { path, text: (text || '// 소스가 없습니다.').replace(/\r\n?/g, '\n'), encoding: 'UTF-8', bom: false, eol: '\n', stamp: 'class', readOnly: '라이브러리의 클래스라 볼 수만 있습니다.' }
  }
}
