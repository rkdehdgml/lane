import { josa } from '../josa'
import { h } from '../dom'
import { badge, icon, testIcon } from '../icons'
import { dots } from '../popup'
import { ask, askText } from '../layers'
import { base, key } from '../paths'
import { errorText } from '../types'
import type { Item } from './attention'
import { context, within } from './context'
import type { Core } from './core'
import type { Tooling } from './host'
import { agentIcon, button, button as plainButton, check, line, once, pick } from './marks'
import { Kept } from './prefs'
import { plain, type Session } from './session'

export type Kind = Tooling | 'test' | 'links' | 'check'
export interface Step { id: string; kind: Kind; name: string; prompt: string; give: { route: boolean; problems: boolean; tables: boolean; server: boolean }; /** the step to go back to when there is a problem, or "" */ back: string }
export interface Flow { id: string; name: string; steps: Step[] }
type RunState = 'todo' | 'working' | 'waiting' | 'done' | 'problem'
interface Ran { state: RunState; text: string; session: string; /** what the step back has to know */ problem: string }
export interface Run { id: string; title: string; about: string; root: string; flow: Flow; at: number; steps: Ran[]; backs: number }
const BACKS = 3
const ASKED = '내 확인을 기다림', SEEN = '확인함'
const kinds: Record<Kind, { button: string; name: string; hint: string; colour: string }> = {
  claude: { button: 'Claude', name: '구현', hint: 'Claude Code 세션', colour: 'claude' }, codex: { button: 'Codex', name: '교차 검토', hint: 'Codex 세션', colour: 'codex' },
  test: { button: '테스트', name: '테스트', hint: '프로젝트의 테스트 실행', colour: 'test' }, links: { button: '연결 검사', name: '연결 검사', hint: 'JSP, 매퍼, DB 이름 비교', colour: 'links' }, check: { button: '내 확인', name: '내가 확인', hint: '변경을 보고 직접 결정', colour: 'check' },
}
const isAgent = (k: Kind): k is Tooling => k === 'claude' || k === 'codex'
const sign = (k: Kind) => isAgent(k) ? agentIcon(k) : k === 'test' ? testIcon() : k === 'links' ? badge('M', '#15807A') : icon('user')
const none = (): Ran => ({ state: 'todo', text: '아직', session: '', problem: '' })
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
const text = (v: unknown) => typeof v === 'string' ? v : ''
function flowOf(o: Partial<Flow> | null): Flow | null {
  if (!o || !text(o.id) || !Array.isArray(o.steps)) return null
  return { id: text(o.id), name: text(o.name) || '이름 없는 흐름', steps: o.steps.filter(s => s && s.kind in kinds && text(s.id)).map(s => ({ id: s.id, kind: s.kind, name: text(s.name), prompt: text(s.prompt), back: text(s.back), give: { route: s.give?.route !== false, problems: s.give?.problems !== false, tables: s.give?.tables !== false, server: s.give?.server === true } })) }
}
const list = (t: string): unknown[] => { try { const a = JSON.parse(t || '[]'); return Array.isArray(a) ? a : [] } catch { return [] } }
export const readFlows = (t: string) => list(t).map(f => flowOf(f as Flow)).filter(f => f !== null)
/** What ran when Lane was closed is not running any more. */
export const readRuns = (t: string): Run[] => (list(t) as Partial<Run>[]).flatMap(r => {
  const flow = flowOf(r?.flow ?? null)
  if (!flow || !text(r.id) || !text(r.root) || !Number.isInteger(r.at) || r.at! < 0 || !Array.isArray(r.steps) || r.steps.length !== flow.steps.length) return []
  const steps = r.steps.map(s => { const ran: Ran = { state: ['todo', 'working', 'waiting', 'done', 'problem'].includes(s?.state) ? s.state : 'todo', text: text(s?.text), session: '', problem: text(s?.problem) }; return ran })
  steps.forEach((s, i) => { if (s.state === 'working' || s.state === 'waiting' && flow.steps[i]!.kind !== 'check') Object.assign(s, { state: 'problem', text: 'Lane이 닫혀 멈춤' }); else if (s.state === 'done' && s.text === ASKED) s.text = SEEN })
  return [{ id: r.id!, title: text(r.title), about: text(r.about), root: r.root!, flow, at: Math.min(r.at!, flow.steps.length), steps, backs: Number(r.backs) || 0 }]
})
/** The lines a console has shown, without what only moved or turned in it. */
export const printed = (output: string) => plain(output.replace(/\x1b\[(\d*)C/g, (_, n) => ' '.repeat(Math.min(Number(n) || 1, 80))).replace(/\x1b\[[01]?G/g, '\r').replace(/\x1b\[[\d;]*[HfEB]/g, '\n')).split(/\r?\n/).map(l => l.split('\r').filter(p => p.trim()).at(-1)?.trimEnd() ?? '').filter(l => l.trim() && !/^\s*[\\|/-]\s*$/.test(l))
const reasons = [/내부 또는 외부 명령|is not recognized as|command not found|No such file or directory|지정된 경로를 찾을 수 없|찾을 수 없습니다|JAVA_HOME/i, /^\s*\[ERROR\]\s+\S|^\s*\*?\s*What went wrong|npm (?:ERR!|error)/i, /\b(?:error|exception|failed|failure)\b|오류|실패/i]
/** The line that tells why a run failed, kept short; "" when none does. */
export function testWhy(output: string): string {
  const all = printed(output)
  for (const r of reasons) {
    const at = all.findIndex(l => r.test(l) && !/COMPILATION ERROR\s*:?\s*$|^\s*(?:\[ERROR\]\s*)?-+\s*$/.test(l))
    if (at < 0) continue
    const l = (/What went wrong/.test(all[at]!) ? all[at + 1] ?? '' : /또는\s*$/.test(all[at]!) ? `${all[at]} ${all[at + 1] ?? ''}` : all[at]!).replace(/^\s*\[ERROR\]\s*/, '').replace(/^\s*npm (?:ERR!|error)\s*/i, '').replace(/\s+/g, ' ').trim()
    if (l) return l.length > 160 ? l.slice(0, 159) + '…' : l
  }
  return ''
}
/** The sums of a test run as Maven, Gradle and the usual tools of npm print them; "" when there are none. */
export function testSums(output: string): string {
  // A console may move the cursor instead of ending a line, and names its window in between.
  const t = plain(output.replace(/\x1b\[[\d;]*[HfEB]/g, '\n'))
  const m = [...t.matchAll(/Tests run:\s*(\d+), Failures:\s*(\d+), Errors:\s*(\d+)/g)].at(-1)
  if (m) { const bad = Number(m[2]) + Number(m[3]); return bad ? `${m[1]}개 중 ${bad}개 실패` : `${m[1]}개 통과` }
  const g = /(\d+) tests? completed, (\d+) failed/.exec(t)
  if (g) return `${g[1]}개 중 ${g[2]}개 실패`
  const j = [...t.matchAll(/^\s*Tests:?\s+(?:(\d+) failed[,|\s]+)?(\d+) passed/gm)].at(-1)
  return j ? j[1] ? `${Number(j[1]) + Number(j[2])}개 중 ${j[1]}개 실패` : `${j[2]}개 통과` : ''
}

/** Flows: steps in an order that a person sets, and starts one by one. */
export class Flows {
  readonly flows: Kept<Flow[]>
  readonly runs: Kept<Run[]>
  /** handed over by a note or a chat, for the next start */
  private about: { name: string; text: string } | null = null
  private flow = ''
  private step = ''
  private sessions = new Map<string, Session>()
  private listBox = h('div', { class: 'ag-list' })
  private head = h('div', { class: 'phead' })
  private tools = h('div', { class: 'ag-line ag-pad' })
  private canvasBox = h('div', { class: 'ag-canvas' })
  private aboutBox = h('div')
  private board = h('div', { class: 'ag-board' }, this.canvasBox, h('p', { class: 'ag-legend' }, `점선은 문제가 있을 때 되돌아가는 길입니다. 최대 ${BACKS}회`), this.aboutBox)
  private form = h('div', { class: 'ag-form ag-pad scroll' })
  private formHead = h('div', { class: 'phead' })
  private start = button('이 흐름 시작', () => this.core.go(() => this.begin()), { main: true })
  readonly el = h('div', { class: 'ag-page' },
    h('section', { class: 'panel ag-w250', 'aria-label': '워크플로' }, h('div', { class: 'phead' }, icon('flow'), '워크플로', h('span', { class: 'gap' }), dots('워크플로 메뉴', () => [{ text: '새 흐름', value: () => this.add() }, { text: '진행 중인 흐름 보기', value: () => this.core.need.show('flows') }])), this.listBox, h('div', { class: 'ag-foot' }, button('새 흐름', () => this.add(), { icon: 'plus' }), this.start)),
    h('section', { class: 'panel ag-grow', 'aria-label': '흐름 그림' }, this.head, this.tools, this.board),
    h('section', { class: 'panel ag-w304', 'aria-label': '단계 설정' }, this.formHead, this.form))
  private runBox = h('div')
  readonly home = h('div', { class: 'ag-page' }, h('section', { class: 'panel ag-runs scroll', 'aria-label': '진행 중인 흐름' }, h('header', { class: 'ag-line' }, h('h1', null, '진행 중인 흐름'), h('span', { class: 'gap' }), button('흐름 고르기', () => this.core.need.show('workflow'), { icon: 'flow' })), this.runBox))
  constructor(private core: Core) {
    this.flows = new Kept<Flow[]>('flows', readFlows, core.need.host, core.need.tell)
    this.runs = new Kept<Run[]>('runs', readRuns, core.need.host, core.need.tell)
    this.flows.onread = this.runs.onread = () => core.changed()
  }
  take(about: { name: string; text: string }) { this.about = about; this.core.need.show('workflow'); this.draw(true) }
  private get now() { return this.flows.now.find(f => f.id === this.flow) ?? this.flows.now[0] ?? null }
  private save() { this.flows.save(); this.draw(true) }
  private add() { let n = 1; while (this.flows.now.some(f => f.name === `새 흐름 ${n}`)) n++; const f = { id: uid(), name: `새 흐름 ${n}`, steps: [] }; this.flows.now.push(f); this.flow = f.id; this.step = ''; this.save() }
  private addStep(kind: Kind) {
    const f = this.now
    if (!f) return
    const s: Step = { id: uid(), kind, name: kinds[kind].name, prompt: '', give: { route: true, problems: true, tables: true, server: false }, back: '' }, i = f.steps.findIndex(x => x.id === this.step)
    // What finds problems leads back to the last step that can mend them.
    if (kind === 'codex' || kind === 'test' || kind === 'links') s.back = f.steps.slice(0, i < 0 ? undefined : i + 1).reverse().find(x => isAgent(x.kind))?.id ?? ''
    f.steps.splice(i < 0 ? f.steps.length : i + 1, 0, s)
    this.step = s.id
    this.save()
  }

  draw(force = false) {
    if (!force && !this.el.isConnected) return
    // While a person types, nothing under the cursor is made anew.
    if (!force && this.form.contains(document.activeElement)) return
    const f = this.now, at = f?.steps.findIndex(s => s.id === this.step) ?? -1, i = at < 0 ? 0 : at, s = f?.steps[i]
    this.listBox.replaceChildren(...this.flows.now.map(x => h('button', { class: x === f ? 'ag-two on' : 'ag-two', onclick: () => { this.flow = x.id; this.step = ''; this.draw(true) } }, h('b', null, x.name), h('span', { class: 'dim' }, `${x.steps.length}단계`))),
      ...this.flows.now.length ? [] : [h('p', { class: 'ag-empty' }, '만든 흐름이 없습니다. 새 흐름을 눌러 만드세요.')])
    this.start.disabled = !f?.steps.length
    this.head.replaceChildren(icon('flow'), f?.name ?? '흐름', h('span', { class: 'gap' }), dots('흐름 메뉴', () => [
      { text: '이름 바꾸기…', off: !f, value: () => this.core.go(async () => { const n = f && await askText('흐름 이름', f.name, '바꾸기', t => t.length > 40 ? '40자까지 쓸 수 있습니다.' : ''); if (n && f) { f.name = n; this.save() } }) },
      { text: '지우기…', off: !f, value: () => this.core.go(async () => { if (f && await ask('흐름을 지울까요?', `${f.name}\n이미 시작한 일은 그대로 남습니다.`, [{ text: '지우기', value: true, main: true }, { text: '취소', value: false }], false)) { this.flows.now = this.flows.now.filter(x => x !== f); this.save() } }) }]))
    this.tools.replaceChildren(h('span', { class: 'dim' }, '단계 추가'), ...(Object.keys(kinds) as Kind[]).map(k => { const b = button(kinds[k].button, () => this.addStep(k), { off: !f }); b.prepend(sign(k)); return b }))
    this.canvas(f, s)
    this.formHead.replaceChildren(...s ? [sign(s.kind), `${i + 1}단계 설정`] : ['단계 설정'], h('span', { class: 'gap' }), dots('단계 메뉴', () => [
      { text: '앞으로 옮기기', off: !s || i < 1, value: () => this.shift(f!, s!, -1) }, { text: '뒤로 옮기기', off: !f || !s || i >= f.steps.length - 1, value: () => this.shift(f!, s!, 1) }, { text: '단계 지우기', off: !s, value: () => this.cut(f!, s!) }]))
    if (!f || !s) { this.form.replaceChildren(h('p', { class: 'dim' }, f ? '위의 단계 추가에서 첫 단계를 고르세요.' : '')); return }
    // Typing changes the flow at once; the picture follows, the field stays.
    const typed = () => { this.flows.save(); this.canvas(f, s) }
    const name = h('input', { type: 'text', class: 'field', 'aria-label': '단계 이름', maxlength: '40', value: s.name, oninput: () => { s.name = name.value; typed() } })
    const prompt = h('textarea', { class: 'ag-prompt', 'aria-label': '지시문', maxlength: '4000', placeholder: '이 단계에서 할 일을 적으세요.', oninput: () => { s.prompt = prompt.value; typed() } }, s.prompt)
    const before = f.steps.slice(0, i).filter(x => isAgent(x.kind)), sees = this.core.prefs.now.sees
    this.step = s.id
    this.form.replaceChildren(line('이름', name),
      ...isAgent(s.kind) ? [line('담당', pick('담당', [['claude', 'Claude Code'], ['codex', 'Codex']], s.kind, v => { s.kind = v as Tooling; this.save() })), h('label', { class: 'ag-up' }, '지시문', prompt),
        h('h3', null, 'IDE에서 함께 넘길 것'), check('요청 경로에 있는 파일', s.give.route, v => { s.give.route = v; typed() }), check('Problems 목록', s.give.problems, v => { s.give.problems = v; typed() }, sees.problems ? '' : '에이전트 설정에서 꺼짐'),
        check('테이블 정의', s.give.tables, v => { s.give.tables = v; typed() }, sees.tables ? '' : '에이전트 설정에서 꺼짐'), check('서버 콘솔 마지막 오류', s.give.server, v => { s.give.server = v; typed() }, sees.server ? '' : '에이전트 설정에서 꺼짐')]
        : [h('p', { class: 'dim' }, s.kind === 'test' ? '프로젝트의 Maven, Gradle, npm 테스트를 터미널에서 돌리고 결과를 읽습니다.' : s.kind === 'links' ? '편집기에 열린 매퍼나 JSP의 이름을 화면, 매퍼, DB에서 서로 비교합니다.' : '여기서 흐름이 멈춥니다. 변경을 본 뒤 직접 확인을 누릅니다.')],
      ...s.kind !== 'check' && before.length ? [line('문제가 있으면', pick('문제가 있으면 돌아갈 단계', [['', '되돌아가지 않음'], ...before.map((x): [string, string] => [x.id, `${josa(x.name, '으로')}`])], before.some(x => x.id === s.back) ? s.back : '', v => { s.back = v; this.save() }))] : [],
      h('p', { class: 'dim' }, '다음 단계는 저절로 시작하지 않습니다. 시작과 확인은 사람이 합니다.'))
  }
  // Another window may have added steps meanwhile.
  private shift(f: Flow, s: Step, by: number) { const i = f.steps.indexOf(s); if (i < 0 || !f.steps[i + by]) return; f.steps.splice(i, 1); f.steps.splice(i + by, 0, s); this.save() }
  private cut(f: Flow, s: Step) { const i = f.steps.indexOf(s); if (i < 0) return; f.steps.splice(i, 1); this.step = f.steps[Math.min(i, f.steps.length - 1)]?.id ?? ''; this.save() }
  private canvas(f: Flow | null, on: Step | undefined) {
    this.aboutBox.replaceChildren(...this.about ? [h('p', { class: 'ag-about' }, `시작할 때 함께 넘길 내용: ${this.about.name} `, h('button', { class: 'ag-link', onclick: () => { this.about = null; this.draw(true) } }, '빼기'))] : [])
    if (!f?.steps.length) { this.canvasBox.replaceChildren(h('p', { class: 'ag-empty' }, f ? '아직 단계가 없습니다.' : '새 흐름을 만들면 단계가 여기에 그려집니다.')); return }
    // Every second column stands lower, so that the way on and the way back do not lie on each other.
    const W = 218, H = 72, ROWS = 4, at = (i: number) => { const c = Math.floor(i / ROWS); return { x: 110 + c * 360, y: (c % 2 ? 226 : 54) + (i % ROWS) * 126 } }
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg'), wide = at(f.steps.length - 1).x + W + 70, high = Math.max(...f.steps.map((_, i) => at(i).y)) + H + 40
    svg.setAttribute('width', String(wide)); svg.setAttribute('height', String(high)); svg.setAttribute('aria-hidden', 'true')
    const path = (d: string, cls: string) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('class', cls); svg.append(p) }
    f.steps.forEach((s, i) => {
      const a = at(i), b = at(i + 1)
      if (i + 1 < f.steps.length) path(b.x === a.x ? `M${a.x + W / 2} ${a.y + H + 2}V${b.y - 2}` : `M${a.x + W} ${a.y + H / 2}C${a.x + W + 70} ${a.y + H / 2} ${b.x - 70} ${b.y + H / 2} ${b.x} ${b.y + H / 2}`, 'go')
      const j = f.steps.findIndex(x => x.id === s.back)
      if (j < 0 || j >= i || !isAgent(f.steps[j]!.kind) || s.kind === 'check') return
      // It always comes in at the right side: from the next column straight, within one column around it.
      const t = at(j), same = t.x === a.x, from = same ? a.x + W : a.x, x = t.x + W + 8, y = t.y + H / 2 + 2, low = a.y + H / 2 + (same ? -12 : 18), out = same ? 30 + (i - j) * 14 : 70
      path(`M${from} ${low}C${same ? from + out : from - out} ${low} ${x + out} ${y} ${x} ${y}`, 'back')
      path(`M${x + 6} ${y - 6}L${x - 2} ${y}L${x + 6} ${y + 6}`, 'back tip')
    })
    this.canvasBox.replaceChildren(svg, ...f.steps.map((s, i) => h('button', { class: `ag-node ${kinds[s.kind].colour}${s === on ? ' on' : ''}`, 'aria-pressed': String(s === on), style: `left:${at(i).x}px;top:${at(i).y}px`, onclick: () => { this.step = s.id; this.draw(true) } },
      h('span', { class: 'ag-line' }, sign(s.kind), h('b', null, s.name || '이름 없음'), h('span', { class: 'dim end' }, String(i + 1))), h('span', { class: 'dim' }, s.prompt.split('\n')[0] || kinds[s.kind].hint))))
  }

  private async begin() {
    const f = this.now, root = this.core.need.root()
    if (!f?.steps.length) return
    if (!root) { this.core.need.tell('흐름은 프로젝트 폴더에서 시작합니다. 먼저 폴더를 여세요.'); return }
    const title = await askText(`무엇을 하는 일인가요? (${base(root)} 프로젝트)`, this.about?.name ?? '', '시작', t => t.length > 200 ? '200자까지 쓸 수 있습니다.' : '')
    if (!title) return
    const run: Run = { id: uid(), title, about: this.about?.text ?? '', root, flow: structuredClone(f), at: 0, steps: f.steps.map(none), backs: 0 }
    this.about = null
    this.runs.now.unshift(run)
    this.core.need.show('flows')
    await this.go(run)
  }
  private put(run: Run, i: number, change: Partial<Ran>) { Object.assign(run.steps[i]!, change); this.runs.save(); this.core.changed() }
  private openOnly(run: Run) { if (!this.core.need.projects().some(p => key(p) === key(run.root))) throw new Error(`${base(run.root)} 프로젝트를 연 뒤 시작하세요.`) }
  /** Starts the present step. Only ever called from a button. */
  private async go(run: Run, problem = '') {
    const i = run.at, s = run.flow.steps[i], { need, prefs } = this.core
    if (!s || run.steps[i]!.state === 'working') return
    this.put(run, i, { ...none(), state: s.kind === 'check' ? 'waiting' : 'working', text: s.kind === 'check' ? ASKED : '시작하는 중' })
    try {
      if (isAgent(s.kind)) {
        const said = [`일: ${run.title}`, run.about, s.prompt || `이번 단계: ${s.name}`, problem && `앞서 나온 문제:\n${problem}`].filter(Boolean).join('\n\n').slice(0, 5000)
        const old = [...this.sessions.values()].find(o => o.step === `${run.id} ${s.id}` && !o.blocked && this.core.sessions.includes(o))
        if (old && problem) { this.sessions.set(`${run.id} ${i}`, old); this.put(run, i, { session: old.id, text: '' }); await this.core.send(old, said); return }
        this.openOnly(run)
        const { text, lack } = await context(within(need, run.root), prefs.now, run.root, { ...s.give })
        if (lack.length) need.tell(`함께 넘기지 못한 것: ${lack.join(', ')}`)
        const o = await this.core.open({ name: `${s.name}`, agent: s.kind, shell: prefs.now.shell, root: run.root, context: text, prompt: said, step: `${run.id} ${s.id}` })
        this.sessions.set(`${run.id} ${i}`, o)
        this.put(run, i, { session: o.id, text: '' })
        this.moved(o)
      } else if (s.kind === 'test') {
        this.openOnly(run)
        const job = await need.tests(run.root)
        if (!job) throw new Error('이 프로젝트에서 돌릴 테스트를 찾지 못했습니다.')
        const o = await this.core.open({ name: s.name, agent: 'shell', shell: 'cmd', root: run.root, command: job, step: `${run.id} ${s.id}` })
        this.sessions.set(`${run.id} ${i}`, o)
        this.put(run, i, { session: o.id, text: '' })
        this.moved(o)
      } else if (s.kind === 'links') {
        this.openOnly(run)
        if (key(need.root()) !== key(run.root)) throw new Error(`${base(run.root)} 프로젝트의 JSP나 매퍼, 컨트롤러 파일을 편집기에 연 뒤 다시 하세요.`)
        const r = await need.links()
        // A request without a mapper or a JSP has nothing to compare; the flow goes on.
        this.put(run, i, r.none ? { state: 'done', text: `건너뜀: ${r.none}` } : r.bad ? { state: 'problem', text: `${r.all}개 중 ${r.bad}개 문제`, problem: `연결 검사 ${r.title}: ${r.all}개 중 ${r.bad}개의 이름이 맞지 않습니다.` } : { state: 'done', text: `${r.all}개 일치` })
      }
    } catch (e) { this.put(run, i, { state: 'problem', text: errorText(e).split('\n')[0]!, problem: errorText(e) }) }
  }
  /** A session moved on, and with it the step it belongs to. */
  moved(s: Session) {
    if (!s.step) return
    for (const run of this.runs.now) run.steps.forEach((r, i) => {
      if (r.session !== s.id || this.sessions.get(`${run.id} ${i}`) !== s) return
      const step = run.flow.steps[i]!
      if (step.kind === 'test') {
        if (s.code === null || r.state !== 'working') return
        const sums = testSums(s.output)
        this.put(run, i, s.code === 0 ? { state: 'done', text: sums || '통과' } : { state: 'problem', text: sums || [`실패 (코드 ${s.code})`, testWhy(s.output)].filter(Boolean).join(': '), problem: `테스트가 실패했습니다.\n${printed(s.output).join('\n').slice(-2500)}` })
        return
      }
      // A step that a person has gone past stays as it was.
      if (i !== run.at) return
      const files = s.files.size ? `파일 ${s.files.size}개` : ''
      const now: Partial<Ran> = s.state === 'waiting' ? { state: 'waiting', text: files } : s.state === 'done' ? { state: 'done', text: files || '작업 마침' } : (s.gone || s.code !== null) && r.state !== 'done' ? { state: 'problem', text: '세션이 끝남' } : s.state === 'working' ? { state: 'working', text: files } : {}
      if (now.state && (now.state !== r.state || now.text !== r.text)) this.put(run, i, now)
    })
  }
  private session(run: Run) { const s = this.sessions.get(`${run.id} ${run.at}`); return s && this.core.sessions.includes(s) ? s : null }
  /** Goes past step `at`, once. */
  private next(run: Run, at: number) {
    if (run.at !== at) return false
    Object.assign(run.steps[at]!, { state: 'done', ...run.flow.steps[at]!.kind === 'check' && { text: SEEN } })
    run.at++; this.runs.save(); this.core.changed()
    return true
  }
  private async back(run: Run) {
    const i = run.at, to = run.flow.steps.findIndex(s => s.id === run.flow.steps[i]!.back)
    if (to < 0 || to >= i || run.backs >= BACKS) return
    let problem = run.steps[i]!.problem
    if (!problem) { const t = await askText(`${run.flow.steps[to]!.name} 단계에 전할 문제`, '', '되돌아가기'); if (!t) return; problem = t }
    run.backs++
    for (let j = to; j <= i; j++) run.steps[j] = none()
    run.at = to
    await this.go(run, problem)
  }
  waiting(): Item[] {
    return this.runs.now.flatMap(r => { const s = r.flow.steps[r.at]; return s?.kind === 'check' && r.steps[r.at]!.state === 'waiting' ? [{ sign: 'flow' as const, title: `${r.title}: ${s.name}`, text: `${base(r.root)}, ${r.flow.name}`, button: '변경 보기', run: () => this.core.need.showChanges(undefined, r.root) }] : [] })
  }
  drawHome(force = false) {
    if (!force && !this.home.isConnected) return
    const { need } = this.core
    // The button for the next step comes up where the last one was pressed.
    const button = (t: string, run: () => void, more?: Parameters<typeof plainButton>[2]) => plainButton(t, once(run), more)
    this.runBox.replaceChildren(...this.runs.now.map(run => {
      const { at } = run, s = run.flow.steps[at], r = run.steps[at], o = this.session(run), name = s?.name || '다음 단계', agent = s && isAgent(s.kind), can = s && s.back && run.flow.steps.findIndex(x => x.id === s.back) >= 0
      const go = (t: string, main = true) => button(t, () => this.core.go(() => this.go(run)), { main })
      const to = (side: boolean) => button('세션으로 가기', () => { this.core.picked = o; this.core.changed(); need.show(side ? 'side' : 'agents') }, { main: side })
      const back = can ? button(`되돌아가기 (${run.backs}/${BACKS})`, () => this.core.go(() => this.back(run)), { off: run.backs >= BACKS, title: run.backs >= BACKS ? `최대 ${BACKS}회까지 되돌아갈 수 있습니다.` : '' }) : null
      const after = run.flow.steps[run.at + 1]
      const [now, ...buttons] = !s || !r ? ['모든 단계를 마쳤습니다'] : r.state === 'todo' ? [`${name} 단계를 시작할 수 있습니다`, go(`${name} 시작`)]
        : s.kind === 'check' ? ['변경을 보고 확인할 차례입니다', button('변경 보기', () => need.showChanges(undefined, run.root)), button('확인 완료', () => { this.next(run, at) }, { main: true })]
        : r.state === 'waiting' ? [`${name} 세션이 허용을 기다립니다`, o ? to(true) : null] : r.state === 'working' ? [`${name} 단계가 진행 중입니다`, o ? to(false) : null]
        : r.state === 'problem' ? [`${name}: ${r.text}`, o ? to(false) : null, back, go('다시 하기', !back)]
        : [`${name} 단계를 마쳤습니다`, o ? to(false) : null, agent ? back : null, button(after ? `${after.name || '다음 단계'} 시작` : '마치기', () => { if (this.next(run, at) && after) this.core.go(() => this.go(run)) }, { main: true })]
      return h('section', { class: 'ag-run' }, h('div', { class: 'ag-line' }, h('div', { class: 'texts' }, h('h2', null, run.title), h('span', { class: 'dim' }, `${base(run.root)}, ${run.flow.name}`)), h('span', { class: 'gap' }), h('span', { class: 'ag-now' }, now as string), ...buttons as (HTMLElement | null)[],
        h('button', { class: 'tool small ag-quiet', title: '목록에서 빼기', 'aria-label': `${run.title} 목록에서 빼기`, onclick: () => this.core.go(async () => { if (s && !await ask('이 일을 목록에서 뺄까요?', `${run.title}\n열린 세션과 고친 파일은 그대로 남습니다.`, [{ text: '빼기', value: true, main: true }, { text: '취소', value: false }], false)) return; this.runs.now = this.runs.now.filter(x => x !== run); this.runs.save(); this.core.changed() }) }, icon('close', 12))),
      h('ol', null, ...run.flow.steps.map((x, i) => h('li', { class: run.steps[i]!.state }, h('i'), h('b', null, x.name || '이름 없음'), h('span', { class: 'dim' }, run.steps[i]!.state === 'working' && !run.steps[i]!.text ? '작업 중' : run.steps[i]!.state === 'waiting' && !run.steps[i]!.text ? '승인 대기' : run.steps[i]!.text)))))
    }), ...this.runs.now.length ? [] : [h('p', { class: 'ag-empty' }, '진행 중인 흐름이 없습니다. 흐름 고르기에서 하나를 시작하세요.')])
  }
}
