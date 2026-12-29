import { Java, type JavaNeeds } from './java'
import type { Diagnostic, WorkspaceEdit } from './lsp'
import { toPath, toUri } from './lsp'
import { base, ext, key } from './paths'
import { Rpc } from './rpc'
import { errorText, type Host } from './types'

/** Extension: language of the server, name in the protocol. */
const kinds: Record<string, [string, string]> = {
  py: ['python', 'python'], pyi: ['python', 'python'], js: ['script', 'javascript'], mjs: ['script', 'javascript'], cjs: ['script', 'javascript'], jsx: ['script', 'javascriptreact'], ts: ['script', 'typescript'], mts: ['script', 'typescript'], cts: ['script', 'typescript'], tsx: ['script', 'typescriptreact'],
  c: ['c', 'c'], h: ['c', 'cpp'], cc: ['c', 'cpp'], cpp: ['c', 'cpp'], cxx: ['c', 'cpp'], hpp: ['c', 'cpp'], hh: ['c', 'cpp'], m: ['c', 'objective-c'], mm: ['c', 'objective-cpp'], go: ['go', 'go'], rs: ['rust', 'rust'], kt: ['kotlin', 'kotlin'], kts: ['kotlin', 'kotlin'], cs: ['csharp', 'csharp'], php: ['php', 'php'], rb: ['ruby', 'ruby'], lua: ['lua', 'lua'], sh: ['shell', 'shellscript'], bash: ['shell', 'shellscript'],
  html: ['html', 'html'], htm: ['html', 'html'], css: ['css', 'css'], scss: ['css', 'scss'], less: ['css', 'less'], json: ['json', 'json'], yaml: ['yaml', 'yaml'], yml: ['yaml', 'yaml'], dart: ['dart', 'dart'], swift: ['swift', 'swift'], zig: ['zig', 'zig'], hs: ['haskell', 'haskell'], scala: ['scala', 'scala'], sc: ['scala', 'scala'], ex: ['elixir', 'elixir'], exs: ['elixir', 'elixir'], svelte: ['svelte', 'svelte'], tf: ['terraform', 'terraform'], pl: ['perl', 'perl'], pm: ['perl', 'perl'],
}

/** A language server found on this computer; speaks as the one for Java does. */
export class Lang extends Java {
  constructor(private readonly kind: string, readonly name: string, private readonly h: Host, private readonly n: Omit<JavaNeeds, 'host'>) { super({ ...n, host: h.java }) }
  protected override mine(path: string) { return kinds[ext(path)]?.[0] === this.kind }
  protected override languageId(path: string) { return kinds[ext(path)]?.[1] ?? 'plaintext' }
  override start(): Promise<void> {
    this.used = Date.now()
    if (this.ready) return this.ready
    // One that does not work is not tried again and again.
    if (this.failures > 1) return Promise.reject(new Error(this.note))
    const root = this.n.root(), rpc = this.rpc = new Rpc(), mine = () => this.rpc === rpc
    if (!root) { this.rpc = null; return Promise.reject(new Error('열린 폴더가 없습니다.')) }
    this.set('starting')
    this.ready = (async () => {
      const gone = new Promise<never>((_, fail) => { rpc.ended = why => { fail(new Error(why || '분석 서버가 끝났습니다.')); if (mine() && this.state === 'ready') { this.failures++; this.crashed(why) } } })
      gone.catch(() => undefined)
      rpc.on('textDocument/publishDiagnostics', (p: { uri: string; diagnostics: Diagnostic[] }) => {
        const path = toPath(p.uri)
        if (!mine() || !path) return
        if (p.diagnostics.length) this.problems.set(key(path), p.diagnostics); else this.problems.delete(key(path))
        this.n.changed(path)
      })
      rpc.on('workspace/configuration', (p: { items: unknown[] }) => p.items.map(() => null))
      rpc.on('workspace/applyEdit', async (p: { edit: WorkspaceEdit }) => ({ applied: await this.n.apply(p.edit) }))
      await rpc.open((hear, end) => this.h.lang.start(this.kind, root, hear, end))
      if (!mine()) { rpc.stop(); throw new Error('멈췄습니다.') }
      const uri = toUri(root), late = new Promise<never>((_, fail) => setTimeout(() => fail(new Error('분석 서버가 30초 안에 답하지 않았습니다.')), 30_000))
      late.catch(() => undefined)
      const got = await Promise.race([gone, late, rpc.ask<{ capabilities: { completionProvider?: { triggerCharacters?: string[] } } }>('initialize', {
        processId: null, rootUri: uri, rootPath: root, workspaceFolders: [root, ...(this.n.roots?.() ?? []).filter(r => key(r) !== key(root))].map(r => ({ uri: toUri(r), name: base(r) })),
        capabilities: {
          workspace: { applyEdit: true, workspaceEdit: { documentChanges: true, resourceOperations: ['create', 'rename', 'delete'] }, configuration: true, workspaceFolders: true, didChangeWatchedFiles: { dynamicRegistration: true } },
          textDocument: {
            synchronization: { didSave: true }, publishDiagnostics: { tagSupport: { valueSet: [1, 2] } }, hover: { contentFormat: ['markdown', 'plaintext'] }, definition: {}, references: {}, rename: { prepareSupport: true }, formatting: {}, implementation: {}, documentSymbol: { hierarchicalDocumentSymbolSupport: true },
            signatureHelp: { signatureInformation: { parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true }, contextSupport: true }, completion: { contextSupport: true, completionItem: { snippetSupport: true, documentationFormat: ['markdown', 'plaintext'], labelDetailsSupport: true, resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] } } },
            codeAction: { codeActionLiteralSupport: { codeActionKind: { valueSet: ['quickfix', 'refactor', 'source', 'source.organizeImports'] } }, dataSupport: true, resolveSupport: { properties: ['edit'] } },
          },
        },
      })])
      if (!mine()) throw new Error('멈췄습니다.')
      this.triggers = (got.capabilities.completionProvider?.triggerCharacters ?? []).filter(c => c.trim()).join('')
      rpc.tell('initialized', {})
      this.connected = true
      for (const o of this.open.values()) this.hello(o)
      this.set('ready')
    })()
    this.ready.catch(e => { if (!mine()) return; rpc.stop(); this.clear(); this.failures = 9; console.info(this.name, errorText(e)); this.set('failed', errorText(e).split('\n').slice(0, 6).join('\n')) })
    return this.ready
  }
  override path(uri: string) { return toPath(uri) }
}
/** The servers in use, one for each language. */
export class Langs {
  private all = new Map<string, Promise<Lang | null>>()
  private now = new Map<string, Lang>()
  constructor(private host: Host, private need: Omit<JavaNeeds, 'host'>) {}
  /** Looks for a server the first time a file of its language is opened. */
  async find(path: string): Promise<Lang | null> {
    const kind = kinds[ext(path)]?.[0]
    if (!kind) return null
    let p = this.all.get(kind)
    if (!p) this.all.set(kind, p = this.host.lang.find(kind).then(name => { const l = name ? new Lang(kind, name, this.host, this.need) : null; if (l) this.now.set(kind, l); return l }, () => null))
    return p
  }
  of(path: string) { return this.now.get(kinds[ext(path)]?.[0] ?? '') ?? null }
  get list() { return [...this.now.values()] }
  reset() { for (const l of this.now.values()) l.reset() }
}
