import { h } from './dom'
import { fileIcon, stepColour, stepIcon } from './icons'
import { Calm } from './latest'
import { base, below, ext, inside, key, same } from './paths'
import type { Host, Place, Step } from './types'

const KINDS = new Set(['java', 'xml', 'jsp', 'jspf', 'tag', 'html'])
const names: Record<string, string> = { url: '요청 URL', controller: 'Controller', service: 'Service', mapper: 'Mapper', sql: 'SQL', table: '테이블', view: '화면' }
/** One stop of the line; the interface of a mapper and its statement are one. */
export interface Stop { kind: string; label: string; steps: Step[] }
export function stops(steps: Step[]): Stop[] {
  const out: Stop[] = []
  for (const s of steps) {
    const last = out.at(-1), kind = s.kind === 'sql' ? 'mapper' : s.kind
    if (last?.kind === 'mapper' && s.kind === 'sql') last.steps.push(s)
    else out.push({ kind, label: kind === 'controller' || kind === 'service' || kind === 'mapper' ? names[kind]! : kind === 'table' && s.label.includes(', ') ? s.label.split(', ')[0]! : s.label, steps: [s] })
  }
  return out
}

/**
 * The way of the request the cursor stands in. One question runs at a time, after a pause in typing;
 * an answer for a place already left is thrown away.
 */
export class RouteLine {
  readonly host = h('nav', { class: 'route', 'aria-label': '요청 흐름' })
  steps: Step[] = []
  private asked = ''
  private place: Place | null = null
  /** What is on the disk changed: what is shown may be old. */
  private stale = false
  private calm = new Calm(300, () => this.ask())
  /** Files on screen together: their stops are all marked, and the line stays with its request. */
  private pair: string[] | null = null
  constructor(private need: { host: Pick<Host, 'steps'>; root(): string; go(p: Place): void; /** a stop was pressed */ stop?(s: Stop, all: Step[]): void; menu?(s: Stop, at: { x: number; y: number }): void }) {}
  hold(paths: string[] | null) { this.pair = paths; this.host.classList.toggle('wide', !!paths); this.draw() }

  /** The cursor is here now. `fresh` asks again even for the same place, for instance after saving. */
  at(place: Place | null, fresh = false) {
    if (this.pair) { this.place = place ?? this.place; this.draw(); return }
    const other = !place || !this.place || !same(place.path, this.place.path)
    this.place = place
    if (fresh) { this.asked = ''; this.stale = true }
    if (place && !fresh && this.kept(place)) {
      // Several requests can share a page or a statement: stay with the one the user came from.
      this.asked = this.id(place)
      this.calm.stop()
      this.draw()
      return
    }
    if (other) { this.steps = []; this.asked = ''; this.draw() }
    if (place && this.need.root() && KINDS.has(ext(place.path)) && this.asked !== this.id(place)) this.calm.poke()
  }
  /** Whether the place is a step of the request shown now. */
  private kept(p: Place) { return this.steps.some(s => s.kind !== 'url' && !!s.path && same(s.path, p.path) && (s.kind === 'view' || s.line === p.line)) }
  private id(p: Place) { return `${this.need.root()}|${key(p.path)}|${p.line}` }
  private async ask() {
    const p = this.place
    if (!p) return
    const id = this.id(p)
    if (this.asked === id) return
    let steps: Step[] = []
    // Without an answer there is just no request line; typing must not be disturbed by messages.
    try { steps = await this.need.host.steps(this.need.root(), p.path, p.line) } catch (e) { console.warn('steps', e) }
    if (!this.place || this.id(this.place) !== id) { if (this.place) this.calm.poke(0); return }
    this.asked = id
    if (this.stale) {
      this.stale = false
      // The same request again, by its handler: the page or the mapper alone may belong to several.
      const old = this.steps.find(s => s.kind === 'controller' && s.path), mine = steps.find(s => s.kind === 'controller')
      if (old && this.kept(p) && !(mine && mine.path && same(mine.path, old.path) && mine.line === old.line)) {
        const again = await this.need.host.steps(this.need.root(), old.path, old.line).catch(() => [] as Step[])
        if (!this.place || this.id(this.place) !== id) { this.stale = true; if (this.place) this.calm.poke(0); return }
        if (again.length) steps = again
      }
      this.steps = steps
    } else if (!this.kept(p)) this.steps = steps
    this.draw()
  }
  /** The files of the request at the cursor, asked now; throws the back end's text. */
  async files(place: Place): Promise<string[]> {
    const steps = this.asked === this.id(place) && this.steps.length ? this.steps : await this.need.host.steps(this.need.root(), place.path, place.line)
    const seen = new Set<string>()
    return steps.map(s => s.path).filter(p => p && !seen.has(key(p)) && seen.add(key(p)))
  }
  private draw() {
    const p = this.place, root = this.need.root()
    if (!p) { this.host.replaceChildren(); return }
    if (!this.steps.length) { this.host.replaceChildren(fileIcon(p.path), h('span', { class: 'where', title: p.path }, [root && inside(root, p.path) ? base(root) : '', ...below(root, p.path).split(/[\\/]/)].filter(Boolean).join(' › '))); return }
    this.host.replaceChildren(...stops(this.steps).flatMap((s, i) => {
      const title = s.steps.map(x => `${names[x.kind] ?? x.kind}: ${x.label}${x.path ? `\n${below(root, x.path)}${x.line ? ':' + x.line : ''}` : ''}`).join('\n')
      const here = s.kind !== 'url' && s.steps.some(x => !!x.path && (this.pair ?? [p.path]).some(f => same(f, x.path)))
      const go = () => { if (this.need.stop) this.need.stop(s, this.steps); else { const x = s.steps.at(-1)!; if (x.path) this.need.go({ path: x.path, line: x.line, col: 0 }) } }
      const chip = h('button', { class: here ? 'step on' : 'step', title, 'aria-current': here ? 'step' : undefined, onclick: go, oncontextmenu: (e: MouseEvent) => { e.preventDefault(); this.need.menu?.(s, { x: e.clientX, y: e.clientY }) } }, stepIcon(s.kind), h('span', null, s.label))
      return i ? [h('span', { class: here ? 'rail2 on' : 'rail2', style: `background:${stepColour(s.kind)}` }), chip] : [chip]
    }))
  }
}
