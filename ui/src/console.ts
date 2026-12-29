import '@xterm/xterm/css/xterm.css'
import { FitAddon } from '@xterm/addon-fit'
import { type ITheme, Terminal as Xterm } from '@xterm/xterm'
import { h } from './dom'
import { errorText, type Terminal, type TermHost } from './types'

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
/** The shell stands in a black box in every look, as drawn. */
const NIGHT: ITheme = { background: '#0C0D10', foreground: '#E6E8EE', cursor: '#E6E8EE', selectionBackground: '#33405E', black: '#3A3F4B', red: '#F27A82', green: '#7FD8AE', yellow: '#EBC277', blue: '#8AB6FF', magenta: '#C3A8FF', cyan: '#7CD3E0', white: '#D5D9E2', brightBlack: '#8A91A1', brightRed: '#F79AA0', brightGreen: '#9BE5C2', brightYellow: '#F5D795', brightBlue: '#A9C8FF', brightMagenta: '#D4C1FF', brightCyan: '#9BE0EA', brightWhite: '#FFFFFF' }
export const colours = (): ITheme => {
  const dark = css('--paper').toLowerCase() !== '#ffffff'
  return { background: css('--paper'), foreground: css('--ink'), cursor: css('--ink'), selectionBackground: css('--select'),
    ...dark ? { black: '#3A3F4B', red: '#F27A82', green: '#7FD8AE', yellow: '#EBC277', blue: '#8AB6FF', magenta: '#C3A8FF', cyan: '#7CD3E0', white: '#D5D9E2', brightBlack: '#8A91A1', brightYellow: '#F5D795', brightWhite: '#FFFFFF' }
      : { black: '#171B24', red: '#B4232F', green: '#0A7355', yellow: '#8F5600', blue: '#2558C8', magenta: '#7636CC', cyan: '#0B6E80', white: '#6C7486', brightBlack: '#596072', brightRed: '#C22F3D', brightGreen: '#0A7355', brightYellow: '#8F5600', brightBlue: '#2F6FE4', brightMagenta: '#7636CC', brightCyan: '#0B6E80', brightWhite: '#171B24' } }
}
export interface ConsoleNeeds { term: TermHost; /** a file named in the output */ open(name: string, line: number): void }
export interface Job { command: string[]; dir: string; env?: Record<string, string> }

/** A terminal on screen. */
export class Console {
  readonly el = h('div', { class: 'console' })
  private x = new Xterm({ fontFamily: `'Lane Cells', ${css('--code') || 'Consolas, monospace'}`, fontSize: 13, scrollback: 5000, theme: colours(), allowProposedApi: false, cursorBlink: false, minimumContrastRatio: 4.5 })
  private fit = new FitAddon()
  private t: Terminal | null = null
  private closed = false
  /** drawn and not told yet */
  private done = 0
  running = false
  code: number | null = null
  onend: ((code: number) => void) | null = null
  /** Hears the output as text. */
  onoutput: ((text: string) => void) | null = null
  /** Something was drawn: what stands there is whole, while the output itself may leave out letters that were there before. */
  ondrawn: (() => void) | null = null
  private decoder = new TextDecoder()
  constructor(private need: ConsoleNeeds, private night = false) {
    if (night) { this.el.classList.add('night'); this.x.options.theme = NIGHT }
    this.x.loadAddon(this.fit)
    this.x.open(this.el)
    this.x.onData(s => { if (this.running) this.t?.write(s).catch(() => undefined) })
    this.x.onResize(({ cols, rows }) => { this.t?.resize(cols, rows).catch(() => undefined) })
    this.x.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown' || !e.ctrlKey || e.altKey) return true
      if (e.code === 'KeyC' && (e.shiftKey || this.x.hasSelection())) { void navigator.clipboard.writeText(this.x.getSelection()).catch(() => undefined); this.x.clearSelection(); e.preventDefault(); return false }
      return e.code !== 'KeyV' // the browser pastes
    })
    this.x.registerLinkProvider({ provideLinks: (y, done) => {
      const text = this.x.buffer.active.getLine(y - 1)?.translateToString(true) ?? ''
      done([...text.matchAll(/([\w$가-힣-]+\.(?:java|jsp|xml|sql|properties))(?::|:\[|, line )(\d+)/g)].map(m => ({ text: m[0], range: { start: { x: m.index + 1, y }, end: { x: m.index + m[0].length, y } }, activate: () => this.need.open(m[1]!, Number(m[2])) })))
    } })
  }
  async run(job: Job) {
    // Out of sight it has no size of its own; long lines should not be cut then.
    if (this.el.isConnected && this.el.clientHeight > 40) this.resize(); else this.x.resize(200, 30)
    this.running = true; this.code = null; this.done = 0
    try {
      const t = await this.need.term.start(job.command, job.dir, job.env ?? {}, this.x.cols, this.x.rows, b => {
        this.onoutput?.(this.decoder.decode(b, { stream: true }))
        // Every telling is a call; the other side waits only from 2 MB on.
        this.x.write(b, () => { this.ondrawn?.(); this.done += b.length; if (this.done >= 256 * 1024) { this.t?.drawn(this.done); this.done = 0 } })
      }, code => { this.running = false; this.code = code; this.x.write(`\r\n\x1b[2m[끝났습니다: ${code}]\x1b[0m\r\n`); this.onend?.(code) })
      this.t = t
      if (this.closed) await t.stop()
    } catch (e) { this.running = false; this.code = -1; this.x.write(errorText(e).replace(/\n/g, '\r\n') + '\r\n'); this.onend?.(-1) }
  }
  /** The last lines on it, those cut at the edge put together again. */
  last(n = 80) {
    const b = this.x.buffer.active, end = b.baseY + b.cursorY; let out = ''
    for (let i = Math.max(0, end - n); i <= end; i++) { const l = b.getLine(i); if (l) out += (l.isWrapped ? '' : '\n') + l.translateToString(true) }
    return out
  }
  /** The last error in what was printed, with a few lines of its trace; "" when there is none. */
  lastError() {
    const b = this.x.buffer.active, line = (i: number) => b.getLine(i)?.translateToString(true) ?? ''
    for (let i = b.length - 1; i >= Math.max(0, b.length - 2000); i--) if (/\b(?:[\w$]+\.)+[\w$]*(?:Exception|Error)\b|\b(?:SEVERE|ERROR)\b|심각:/.test(line(i)) && !/^\s+at /.test(line(i))) return Array.from({ length: 12 }, (_, k) => line(i + k)).join('\n').trimEnd()
    return ''
  }
  get pid() { return this.t?.pid ?? 0 }
  say(text: string) { this.x.write(text.replace(/\r?\n/g, '\r\n') + '\r\n') }
  type(text: string) { this.t?.write(text).catch(() => undefined) }
  resize() { if (this.el.isConnected && this.el.clientHeight > 40) this.fit.fit() }
  focus() { this.x.focus() }
  recolour() { if (!this.night) this.x.options.theme = colours() }
  async stop() { const t = this.t; this.t = null; if (this.running) { this.running = false; this.code ??= -1; this.onend?.(-1) } await t?.stop() }
  dispose() { this.closed = true; void this.stop().catch(() => undefined); this.x.dispose() }
}
