import type { Connect, Link } from './rpc'

interface Message { seq?: number; type: string; request_seq?: number; success?: boolean; command?: string; message?: string; body?: unknown; event?: string }
/** The protocol of debuggers. */
export class Dap {
  private link: Link | null = null
  private last = 0
  private waiting = new Map<number, { done: (v: unknown) => void; fail: (e: Error) => void }>()
  private hears = new Map<string, (body: never) => void>()
  ended: (() => void) | null = null
  async open(connect: Connect) { this.link = await connect(m => this.take(m), () => this.over()) }
  on<P>(event: string, run: (body: P) => void) { this.hears.set(event, run) }
  ask<T>(command: string, args: object = {}): Promise<T> {
    const link = this.link
    if (!link) return Promise.reject(new Error('디버그 연결이 끊겼습니다.'))
    const seq = ++this.last
    return new Promise<T>((done, fail) => {
      this.waiting.set(seq, { done: done as (v: unknown) => void, fail })
      link.send(JSON.stringify({ seq, type: 'request', command, arguments: args })).catch(e => { this.waiting.delete(seq); fail(new Error(String(e))) })
    })
  }
  private take(text: string) {
    let m: Message
    try { m = JSON.parse(text) as Message } catch { return }
    if (m.type === 'response') {
      const w = this.waiting.get(m.request_seq!)
      this.waiting.delete(m.request_seq!)
      if (m.success) w?.done(m.body); else w?.fail(new Error((m.body as { error?: { format?: string } } | undefined)?.error?.format || m.message || '실패했습니다.'))
    } else if (m.type === 'event') this.hears.get(m.event!)?.(m.body as never)
    // Asked by the debugger: nothing it may ask is offered here.
    else if (m.type === 'request') void this.link?.send(JSON.stringify({ seq: ++this.last, type: 'response', request_seq: m.seq, command: m.command, success: false })).catch(() => undefined)
  }
  private over() {
    if (!this.link) return
    this.link = null
    for (const w of this.waiting.values()) w.fail(new Error('디버그 연결이 끊겼습니다.'))
    this.waiting.clear()
    this.ended?.()
  }
  stop() { const l = this.link; this.ended = null; this.over(); void l?.stop().catch(() => undefined) }
}
