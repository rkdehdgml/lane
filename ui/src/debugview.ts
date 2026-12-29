import type { Break, Debug, Thread, Variable } from './debug'
import { ownOfJava } from './debug'
import { h } from './dom'
import { badge, dotIcon, haltIcon, icon, resumeIcon, ringIcon, runIcon, serverIcon, valueIcon, type IconName } from './icons'
import { dots } from './popup'
import { base, key } from './paths'
import type { Run } from './runs'
import { errorText, type Place } from './types'

export interface Trap { name: string; on: boolean }
export interface DebugViewNeeds {
  runs(): Run[]
  now(): Debug | null
  root(): string
  breaks(): Break[]
  setBreak(b: Break, change: Partial<Break> | null): void
  traps(): Trap[]
  setTraps(all: Trap[]): void
  menu(b: Break, at: { x: number; y: number }): void
  askText(title: string, value: string, yes: string): Promise<string>
  stop(r: Run): unknown
  go(p: Place): void
  tell(text: string): void
}
const short = (name: string) => name.replace(/\(.*$/, '').split('.').slice(-2).join('.')
/** The parts of the debug screen: what runs and where it stands, the values there, the breakpoints, and a place to try expressions. */
export class DebugView {
  private bar = h('div', { class: 'dbgbar' })
  private tree = h('div', { class: 'dbgtree', role: 'tree', 'aria-label': 'Debug' })
  readonly left = h('div', { class: 'dbgleft' }, this.bar, this.tree)
  private vars = h('div', { class: 'dbgvars', role: 'tree', 'aria-label': 'Variables' })
  private points = h('div', { class: 'dbgpoints' })
  readonly right: HTMLElement
  private said = h('div', { class: 'shellout', 'aria-live': 'polite' })
  private expr = h('input', { type: 'text', class: 'shellin', 'aria-label': '식 계산', placeholder: '식을 쓰고 Enter (예: search.getPageIndex())', spellcheck: 'false' })
  readonly shell = { id: 'shell', title: 'Debug Shell', apart: true, el: h('div', { class: 'view dbgshell' }, this.said, this.expr), shown: () => { if (this.need.now()?.stopped) this.expr.focus() } }
  private shut = new Set<string>()
  private past: string[] = []
  private back = 0
  private turn = 0
  private drawn = ''
  /** The values seen at the last stop of a method, to mark what is new. */
  private seen = new Map<string, Map<string, string>>()
  constructor(private need: DebugViewNeeds) {
    this.right = h('div', { class: 'dbgright' },
      h('section', { class: 'panel', 'aria-label': 'Variables' }, h('div', { class: 'phead' }, valueIcon(), h('span', { class: 'name' }, 'Variables'), h('span', { class: 'gap' }), dots('Variables 메뉴', () => [{ text: '식 계산하기', value: () => this.expr.focus() }])), h('div', { class: 'dbghead' }, h('span', null, 'Name'), h('span', null, 'Value')), this.vars),
      h('section', { class: 'panel', 'aria-label': 'Breakpoints' }, h('div', { class: 'phead' }, dotIcon(), h('span', { class: 'name' }, 'Breakpoints'), h('span', { class: 'gap' }), dots('Breakpoints 메뉴', () => [{ text: '예외 중단점 더하기…', value: () => this.do(() => this.addTrap()) }, { text: '중단점 모두 지우기', off: !this.need.breaks().length, value: () => this.do(() => { for (const b of this.need.breaks()) this.need.setBreak(b, null) }) }])), this.points))
    this.expr.addEventListener('keydown', e => {
      if (e.isComposing) return
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { this.back = Math.max(0, Math.min(this.past.length, this.back + (e.key === 'ArrowUp' ? 1 : -1))); this.expr.value = this.past.at(-this.back) && this.back ? this.past.at(-this.back)! : ''; e.preventDefault(); return }
      const text = this.expr.value.trim()
      if (e.key !== 'Enter' || !text) return
      this.expr.value = ''; this.back = 0; this.past = [...this.past.filter(p => p !== text), text].slice(-50)
      void this.evaluate(text)
    })
  }
  private do(run: () => unknown) { void (async () => { try { await run() } catch (e) { this.need.tell(errorText(e)) } })() }
  private async evaluate(text: string) {
    const put = (...e: HTMLElement[]) => { this.said.append(...e); while (this.said.childElementCount > 400) this.said.firstElementChild!.remove(); this.said.scrollTop = this.said.scrollHeight }
    put(h('div', { class: 'asked' }, text))
    const d = this.need.now()
    if (!d?.stopped) { put(h('div', { class: 'side' }, '프로그램이 멈춰 있을 때 계산할 수 있습니다.')); return }
    try { const r = await d.value(text); put(...this.variable(d, { name: '', value: r.result, type: r.type, variablesReference: r.variablesReference }, 0)) } catch (e) { put(h('div', { class: 'red' }, errorText(e))) }
    // What was called may have changed the values.
    this.drawn = ''; this.drawVars()
  }
  private async addTrap() {
    const name = (await this.need.askText('이 예외가 생기면 멈추기', 'java.lang.IllegalStateException', '더하기')).trim()
    if (!name) return
    if (!/^[\w$]+(\.[\w$]+)+$/.test(name)) throw new Error('패키지까지 적은 예외 이름이 필요합니다. 예: java.lang.IllegalStateException')
    this.need.setTraps([...this.need.traps().filter(t => t.name !== name), { name, on: true }])
  }

  draw() { this.drawBar(); this.drawTree(); this.drawVars(); this.drawPoints() }
  private drawBar() {
    const d = this.need.now(), at = d?.stopped, live = !!d && !d.over
    const button = (name: IconName, title: string, on: boolean, run: () => unknown) => h('button', { class: 'dbgkey', title, 'aria-label': title, disabled: !on, onclick: () => this.do(run) }, name === 'stop' ? haltIcon() : name === 'play' ? resumeIcon() : icon(name))
    this.bar.replaceChildren(button('play', 'Resume (F8)', !!at, () => d!.go()), button('pause', 'Suspend', live && d!.ready && !at, () => d!.pause()), button('stop', 'Terminate', live, () => { const r = this.need.runs().find(x => x.debug === d); if (r) return this.need.stop(r) }),
      button('into', 'Step Into (F5)', !!at, () => d!.into()), button('over', 'Step Over (F6)', !!at, () => d!.next()), button('out', 'Step Return (F7)', !!at, () => d!.out()))
  }
  private drawTree() {
    const live = this.need.runs().filter(r => r.debug && !r.debug.over), top = this.tree.scrollTop
    const row = (depth: number, name: IconName | null, text: string, on: boolean, open: boolean | null, click: () => unknown, far = false) => h('button', { class: `dbgrow${on ? ' on' : ''}${far ? ' far' : ''}`, role: 'treeitem', 'aria-expanded': open === null ? undefined : String(open), style: `padding-left:${5 + depth * 14}px`, title: text, onclick: () => this.do(click) }, h('span', { class: open ? 'twist open' : 'twist' }, open === null ? null : icon('chevron', 12)), name === 'server' ? serverIcon() : name === 'flow' ? runIcon(14) : ringIcon(), h('span', { class: 'name' }, text))
    const fold = (id: string) => () => { if (!this.shut.delete(id)) this.shut.add(id); this.drawTree() }
    this.tree.replaceChildren(...live.length ? live.flatMap(r => {
      const d = r.debug!, id = r.id, open = !this.shut.has(id), rows = [row(0, 'server', `${r.title} [Debug]`, false, open, fold(id))]
      if (!open) return rows
      const line = (t: Thread, why: string) => {
        const now = d.stopped?.id === t.id, tid = `${id}:${t.id}`, wide = now && !this.shut.has(tid)
        rows.push(row(1, 'flow', `Thread [${t.name}] (${why ? 'Suspended' : 'Running'})${why && !/^(멈춤|중단점)$/.test(why) ? ` ${why}` : ''}`, false, why ? wide : null, () => why ? now ? fold(tid)() : d.look(t.id) : undefined))
        if (wide) rows.push(...d.frames.map((f, i) => row(2, null, `${short(f.name)}()${f.line > 0 ? ` line: ${f.line}` : ''}`, i === d.at, null, () => d.pick(i), !f.path || !key(f.path).startsWith(key(this.need.root())))))
      }
      for (const t of d.waiting) line({ id: t.id, name: d.threads.find(x => x.id === t.id)?.name ?? String(t.id) }, t.why)
      for (const t of d.threads) if (!ownOfJava(t.name) && !d.waiting.some(w => w.id === t.id)) line(t, '')
      return rows
    }) : [h('div', { class: 'xnote' }, '디버그 중인 프로그램이 없습니다. 아래에서 벌레 단추로 시작하거나 위의 Debug를 누르세요.')])
    this.tree.scrollTop = top
  }
  private drawVars() {
    const d = this.need.now(), f = d?.frame
    if (!d || !f) { this.turn++; this.drawn = ''; this.vars.replaceChildren(h('div', { class: 'xnote' }, d ? '멈추면 그 위치의 값이 여기에 나옵니다.' : '')); return }
    const k = JSON.stringify([d.stopped, d.steps, d.at, f])
    if (k === this.drawn) return
    this.drawn = k
    const turn = ++this.turn
    d.variables().then(all => {
      if (turn !== this.turn) return
      const was = this.seen.get(f.name), now = new Map(all.map(v => [v.name, v.value]))
      this.seen.set(f.name, now)
      if (this.seen.size > 200) this.seen.delete(this.seen.keys().next().value!)
      this.vars.replaceChildren(...all.flatMap(v => this.variable(d, v, 0, !!was && was.get(v.name) !== v.value)))
    }, e => { if (turn === this.turn) this.vars.replaceChildren(h('div', { class: 'xnote' }, errorText(e))) })
  }
  private variable(d: Debug, v: Variable, depth: number, fresh = false): HTMLElement[] {
    const kids = h('div', { hidden: true }), twist = h('span', { class: 'twist' }, v.variablesReference ? icon('chevron', 12) : null)
    let asked = false
    const toggle = () => {
      if (!v.variablesReference) return
      kids.hidden = !kids.hidden
      twist.classList.toggle('open', !kids.hidden)
      if (asked) return
      asked = true
      d.variables(v.variablesReference).then(all => kids.replaceChildren(...all.slice(0, 500).flatMap(x => this.variable(d, x, depth + 1)), ...all.length > 500 ? [h('div', { class: 'xnote' }, `외 ${all.length - 500}개`)] : []), e => kids.replaceChildren(h('div', { class: 'xnote' }, errorText(e))))
    }
    return [h('div', { class: fresh ? 'dbgvar fresh' : 'dbgvar', title: `${v.type ?? ''} ${v.name} = ${v.value}`.trim().slice(0, 2000), role: 'treeitem', tabindex: v.variablesReference ? '0' : undefined, onclick: toggle, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } } },
      ...v.name || depth ? [h('span', { class: 'who', style: `padding-left:${depth * 14}px` }, twist, /^(byte|short|int|long|float|double|boolean|char|(java\.lang\.)?String)$/.test(v.type ?? '') || /^(null|true|false|[-\d.]+|".*)$/.test(v.value) ? valueIcon() : badge('J', '#667085'), h('b', null, v.name))] : [twist], h('span', { class: 'val' }, v.value.slice(0, 300))), kids]
  }
  private drawPoints() {
    const all = this.need.breaks(), traps = this.need.traps()
    const row = (label: string, side: string, on: boolean, flip: (on: boolean) => void, more: (HTMLElement | null)[], menu?: (e: MouseEvent) => void, open?: () => void) => h('div', { class: 'dbgpoint', oncontextmenu: menu, ondblclick: open }, h('label', null, h('input', { type: 'checkbox', checked: on, onchange: (e: Event) => flip((e.target as HTMLInputElement).checked) }), h('span', null, label, side ? h('span', { class: 'side' }, side) : null)), ...more)
    const button = (name: IconName, title: string, run: () => void) => h('button', { class: 'tool small', title, 'aria-label': title, onclick: run }, icon(name, 13))
    this.points.replaceChildren(...all.map(b => {
      const name = base(b.path).replace(/\.\w+$/, ''), open = () => this.need.go({ path: b.path, line: b.line, col: 0 })
      return row(`${name} [line: ${b.line}]`, b.condition ? `조건: ${b.condition}` : '', !b.off, on => this.need.setBreak(b, { off: !on }), [button('aim', `${name} ${b.line}번 줄로 가기`, open), button('close', `${name} ${b.line}번 줄 중단점 지우기`, () => this.need.setBreak(b, null))], e => { e.preventDefault(); this.need.menu(b, { x: e.clientX, y: e.clientY }) }, open)
    }), ...traps.map(t => row(t.name.split('.').at(-1)!, '예외 발생 시 멈춤', t.on, on => this.need.setTraps(traps.map(x => x === t ? { ...t, on } : x)), [button('close', `${t.name} 지우기`, () => this.need.setTraps(traps.filter(x => x !== t)))])))
  }
}
/** The values of the names that a line of code mentions, to write behind it. */
export function valuesIn(line: string, all: Variable[]): string {
  const code = line.replace(/"(\\.|[^"\\])*"/g, '""').replace(/\/\/.*$/, ''), used = new Set(code.match(/(?<![.\w$])[A-Za-z_$][\w$]*(?!\s*\()/g) ?? [])
  return all.filter(v => used.has(v.name)).slice(0, 4).map(v => `${v.name}: ${v.value.length > 60 ? v.value.slice(0, 60) + '…' : v.value}`).join('   ')
}
