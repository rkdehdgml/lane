import type { Agent, AgentEvent, Shell, Terminalish } from './host'

export type State = 'idle' | 'working' | 'waiting' | 'done'
export const stateNames: Record<State, string> = { idle: '쉬는 중', working: '작업 중', waiting: '승인 대기', done: '완료' }
export const agentNames: Record<Agent, string> = { claude: 'Claude Code', codex: 'Codex', shell: '셸' }
/** `here`: it can be answered beside the terminal, because everything it is about is known. */
export interface Question { tool: string; text: string; here: boolean }

/** Tools whose question has other answers than yes and no. */
const OTHER = ['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode']
const QUIET = 6000
/** Text of a terminal without its control sequences. */
export const plain = (s: string) => s.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b./g, '')

/** One agent or shell in a terminal, and what is known of it. Claude Code tells its steps by hooks, Codex by notes in the terminal. */
export class Session {
  state: State = 'idle'
  question: Question | null = null
  /** the agent has begun its conversation, so a text sent now arrives there */
  ready: boolean
  /** its terminal has started; before that nothing could be typed into it */
  open = false
  /** only the login of the tool: no text belongs there */
  login = false
  /** why the last text did not get into the terminal, or "" */
  unsent = ''
  /** the agent has ended; at most the shell is left */
  gone = false
  /** the terminal has ended, with this code */
  code: number | null = null
  readonly files = new Set<string>()
  /** the note or the step it was started for */
  note = ''
  step = ''
  console: Terminalish | null = null
  /** the last step it told of, in a few words */
  doing = ''
  output = ''
  private rest = ''
  private worked = false
  private before: State = 'idle'
  private timer: ReturnType<typeof setTimeout> | undefined
  constructor(readonly id: string, public name: string, readonly agent: Agent, readonly shell: Shell, readonly root: string, readonly account: string, private changed: (s: Session, was: State) => void) { this.ready = agent === 'shell' }

  private to(state: State, question: Question | null = null) {
    const was = this.state
    if (was === state && !question && !this.question) return
    this.state = state; this.question = question
    this.changed(this, was)
  }
  /** A step of Claude Code. */
  heard(e: AgentEvent) {
    if (this.gone && e.kind !== 'start') return
    if (e.kind === 'did') for (const f of e.files) this.files.add(f)
    if (e.kind === 'tool' || e.kind === 'ask') this.doing = `${e.tool} ${e.text}`.trim().split('\n')[0]!.slice(0, 80)
    if (e.kind === 'did' && e.files.length) this.doing = `${e.files.at(-1)!.split(/[\\/]/).at(-1)} 고침`
    switch (e.kind) {
      case 'start': this.gone = false; if (!this.ready) { this.ready = true; this.changed(this, this.state) } break
      case 'ask': this.to('waiting', { tool: e.tool, text: e.text, here: !OTHER.includes(e.tool) }); break
      // Other tools may run beside the one that waits.
      case 'tool': case 'did': if (this.state !== 'waiting' || this.question?.tool === e.tool && this.question.text === e.text) this.to('working'); break
      case 'prompt': this.to('working'); break
      case 'stop': this.to('done'); break
      case 'end': this.leave()
    }
  }
  private leave() { clearTimeout(this.timer); this.gone = true; this.ready = false; this.question = null; const was = this.state; if (was !== 'done') this.state = 'idle'; this.changed(this, was) }
  ended(code: number) { clearTimeout(this.timer); this.code = code; if (!this.gone) this.leave() }

  /** What the terminal shows. */
  shown(text: string) {
    if (this.agent === 'shell') { this.output = (this.output + text).slice(-20_000); return }
    this.rest += text
    for (const m of this.rest.matchAll(/\x1b\]9;([^\x07\x1b]*)(?:\x07|\x1b\\)/g)) this.told(m[1]!)
    const open = this.rest.lastIndexOf('\x1b]')
    this.rest = open >= 0 && !/[\x07]|\x1b\\/.test(this.rest.slice(open)) ? this.rest.slice(open).slice(0, 4000) : ''
    if (this.agent !== 'codex' || this.gone) return
    const t = plain(text).replace(/\s+/g, '')
    // Codex does not say when it is ready; before its first screen a text would go to the shell.
    if (t && !this.ready && !this.login) { this.ready = true; this.changed(this, this.state) }
    // Spaces may come as moves of the cursor, so they do not count.
    if (/doyoutrustthe|trustthecontents/i.test(t) && this.state === 'idle') { this.to('waiting', { tool: '', text: '이 폴더를 믿을지 묻고 있습니다.', here: false }); return }
    if (this.state !== 'waiting' && /Working\(|esctointerrupt/.test(t)) { this.worked = true; this.busy() }
    else if (this.state === 'working') this.calm()
  }
  private told(note: string) {
    if (note === 'lane-agent-end') { if (!this.gone) this.leave(); return }
    if (this.agent !== 'codex' || /^\d+;/.test(note)) return
    clearTimeout(this.timer)
    if (/^(Approval requested|Codex wants to edit|Question:|Plan mode prompt:)/.test(note)) this.to('waiting', { tool: '', text: note, here: false })
    else { this.worked = false; this.to('done') }
  }
  private busy() { if (this.state !== 'working') this.before = this.state; this.to('working'); this.calm() }
  /** While Codex works, a clock in its screen moves every second. Silence means it has stopped without a word. */
  private calm() { clearTimeout(this.timer); this.timer = setTimeout(() => { if (this.state === 'working') { const s = this.worked ? 'done' : this.before; this.worked = false; this.to(s) } }, QUIET) }

  /** What goes into the terminal, from the keyboard or from Lane. */
  typed(text: string) {
    if (this.agent === 'shell' || this.gone) return
    if (this.state === 'waiting' && /^[1-9yn\r\x1b]$/i.test(text)) { if (text === '\x1b' || /^n$/i.test(text)) this.to('idle'); else if (this.agent === 'codex') this.busy(); else this.to('working') }
    else if (text === '\x1b' && this.state === 'working') this.to('idle')
    else if (text === '\r' && this.agent === 'codex' && this.state !== 'waiting') this.busy()
  }
  /** Why a text cannot be sent now, or "". */
  get blocked() {
    return this.code !== null ? '끝난 세션입니다.' : !this.open ? '세션을 여는 중입니다. 잠시 뒤에 보내세요.' : this.agent === 'shell' ? '' : this.gone ? '에이전트가 끝나 셸만 남았습니다. 새 세션을 여세요.' : this.state === 'waiting' ? '허용을 묻고 있습니다. 먼저 그 물음에 답하세요.' : !this.ready ? '에이전트가 아직 준비되지 않았습니다. 터미널에 물음이 있으면 먼저 답하세요.' : ''
  }
  stop() { clearTimeout(this.timer) }
}
