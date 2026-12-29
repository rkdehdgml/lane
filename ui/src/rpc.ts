/** The other end of a connection that carries whole messages. */
export interface Link { send(text: string): Promise<void>; stop(): Promise<void>; pid: number }
export type Connect = (hear: (message: string) => void, end: (why: string) => void) => Promise<Link>
interface Message { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { message: string; code?: number; data?: unknown } }

/** JSON-RPC as language servers speak it. */
export class Rpc {
  private link: Link | null = null
  private last = 0
  private waiting = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>()
  private hears = new Map<string, (params: never) => unknown>()
  ended: ((why: string) => void) | null = null
  get pid() { return this.link?.pid ?? 0 }
  async open(connect: Connect) { this.link = await connect(m => this.take(m), why => this.over(why)) }
  /** Answers a request or takes a notice. */
  on<P>(method: string, run: (params: P) => unknown) { this.hears.set(method, run) }
  ask<T>(method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    if (!this.link) return Promise.reject(new Error('연결이 끊겼습니다.'))
    const id = ++this.last
    return new Promise<T>((done, fail) => {
      this.waiting.set(id, { done: done as (v: unknown) => void, fail })
      signal?.addEventListener('abort', () => { if (this.waiting.delete(id)) { this.tell('$/cancelRequest', { id }); fail(new DOMException('', 'AbortError')) } }, { once: true })
      this.send({ id, method, params })
    })
  }
  tell(method: string, params: unknown) { this.send({ method, params }) }
  private send(m: Message) { this.link?.send(JSON.stringify({ jsonrpc: '2.0', ...m })).catch(e => console.warn(e)) }
  private take(text: string) {
    let m: Message
    try { m = JSON.parse(text) as Message } catch { return }
    if (m.method === undefined) {
      const w = this.waiting.get(m.id as number)
      this.waiting.delete(m.id as number)
      // "Internal error" alone helps nobody: what the server says about it goes to the log.
      if (m.error?.data) console.warn('server', m.error.message, String(typeof m.error.data === 'string' ? m.error.data : JSON.stringify(m.error.data)).slice(0, 1500))
      if (m.error) w?.fail(new Error(m.error.message)); else w?.done(m.result)
      return
    }
    const run = this.hears.get(m.method) as ((p: unknown) => unknown) | undefined
    void (async () => {
      let result: unknown = null, error: Message['error']
      try { result = await run?.(m.params) ?? null } catch (e) { error = { code: -32603, message: String(e) } }
      if (m.id !== undefined) this.send({ id: m.id, ...error ? { error } : { result } })
    })()
  }
  private over(why: string) {
    if (!this.link) return
    this.link = null
    for (const w of this.waiting.values()) w.fail(new Error('연결이 끊겼습니다.'))
    this.waiting.clear()
    this.ended?.(why)
  }
  /** Ends it from this side; `ended` is not called. */
  stop() { const l = this.link; this.ended = null; this.over(''); this.link = null; void l?.stop().catch(e => console.warn(e)) }
}
