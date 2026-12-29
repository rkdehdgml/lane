import { dots } from './popup'
import { h } from './dom'
import { badge, icon } from './icons'
import type { DocSymbol } from './lsp'
import { base, below } from './paths'
import type { Doc } from './tabs'
import { errorText, type Host, type Place } from './types'

export interface OutlineNeeds {
  host: Pick<Host, 'findText'>
  root(): string
  /** null: nothing on this computer knows the parts of such a file */
  symbols(doc: Doc): Promise<DocSymbol[] | null>
  go(p: Place): void
}
const FIELDS = [7, 8, 13, 14, 20, 22], METHODS = [6, 9, 12]
const mark = (kind: number) => kind === 4 ? icon('cube') : [5, 10, 23].includes(kind) ? badge('C', '#2F6FE4') : kind === 11 ? badge('I', '#7A4FE0') : METHODS.includes(kind) ? h('span', { class: 'dotmark method' }) : FIELDS.includes(kind) ? h('span', { class: 'dotmark fieldmark' }) : h('span', { class: 'dotmark' })

/** The right column: Outline and Task List. */
export class Outline {
  private tabs = h('div', { class: 'vtabs', role: 'tablist', 'aria-label': '오른쪽 패널' })
  private tree = h('div', { class: 'otree', role: 'tree', tabindex: '0', 'aria-label': 'Outline' })
  private tasks = h('div', { class: 'otree', role: 'list', 'aria-label': 'Task List', hidden: true })
  readonly el = h('section', { class: 'panel outline', 'aria-label': 'Outline' }, h('div', { class: 'phead' }, this.tabs, h('span', { class: 'gap' }), dots('오른쪽 패널 메뉴', () => [{ text: '새로 고침', value: () => this.later(0) }, { text: 'Outline', cut: true, off: this.which === 'outline', value: () => this.show('outline') }, { text: 'Task List', off: this.which === 'tasks', value: () => this.show('tasks') }])), this.tree, this.tasks)
  private which: 'outline' | 'tasks' = 'outline'
  private doc: Doc | null = null
  private symbols: DocSymbol[] = []
  private closed = new Set<string>()
  private line = 0
  private turn = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  constructor(private need: OutlineNeeds) { this.draw() }

  /** The file or the place of the cursor changed. */
  at(doc: Doc | null, line: number) {
    if (doc !== this.doc) { this.doc = doc; this.symbols = []; this.closed.clear(); this.line = line; this.later(0) } else if (line !== this.line) { this.line = line; this.light() }
  }
  /** The text changed, or a server has become ready. */
  later(ms = 600) { clearTimeout(this.timer); this.timer = setTimeout(() => void this.load(), ms) }
  stop() { clearTimeout(this.timer); this.turn++ }
  private async load() {
    const doc = this.doc, turn = ++this.turn
    if (this.which === 'tasks') { await this.loadTasks(turn); return }
    if (!doc) { this.say('파일을 열면 메서드와 필드가 여기에 나옵니다.'); return }
    try {
      const got = await this.need.symbols(doc)
      if (turn !== this.turn) return
      if (!got) { this.say('이 형식의 파일은 구조를 읽을 수 없습니다.'); return }
      this.symbols = got
      if (got.length) this.fill(); else this.say('보여 줄 것이 없습니다.')
    } catch (e) { if (turn === this.turn) this.say(errorText(e)) }
  }
  private say(text: string) { this.tree.replaceChildren(h('p', { class: 'xnote' }, text)) }
  private fill() {
    const rows: HTMLElement[] = [], add = (all: DocSymbol[], depth: number, up: string) => {
      for (const s of all) {
        const id = `${up}/${s.name}`, kids = s.children ?? [], shut = this.closed.has(id)
        // Eclipse leaves the types of parameters out here until there is room for them.
        const name = h('span', { class: 'name' }, s.name)
        rows.push(h('div', { class: 'row', role: 'treeitem', 'aria-level': String(depth + 1), 'aria-expanded': kids.length ? String(!shut) : null, 'data-from': String(s.range.start.line + 1), 'data-to': String(s.range.end.line + 1), style: `padding-left:${6 + depth * 14}px`, title: `${s.name}${s.detail ? ' ' + s.detail : ''}`,
          onclick: (e: MouseEvent) => {
            // A class folds by its line, as in the mockup; a double click goes there.
            if (kids.length && e.detail < 2) { if (shut) this.closed.delete(id); else this.closed.add(id); this.fill(); return }
            this.need.go({ path: this.doc!.path, line: s.selectionRange.start.line + 1, col: s.selectionRange.start.character })
          } }, h('span', { class: shut ? 'twist' : 'twist open' }, kids.length ? icon('chevron', 12) : null), mark(s.kind), name))
        if (!shut) add(kids, depth + 1, id)
      }
    }
    add(this.symbols, 0, '')
    this.tree.replaceChildren(...rows)
    this.light()
  }
  /** Marks the smallest part that holds the cursor. */
  private light() {
    let best: HTMLElement | null = null, size = Infinity
    for (const r of this.tree.querySelectorAll<HTMLElement>('.row')) {
      r.classList.remove('on')
      const from = Number(r.dataset.from), to = Number(r.dataset.to)
      if (from <= this.line && this.line <= to && to - from < size) { best = r; size = to - from }
    }
    best?.classList.add('on')
    best?.scrollIntoView?.({ block: 'nearest' })
  }
  private async loadTasks(turn: number) {
    const root = this.need.root()
    if (!root) { this.tasks.replaceChildren(h('p', { class: 'xnote' }, '폴더를 열면 코드의 TODO와 FIXME가 나옵니다.')); return }
    if (!this.tasks.firstChild) this.tasks.replaceChildren(h('p', { class: 'xnote' }, '찾는 중…'))
    try {
      const got = await this.need.host.findText(root, { text: '\\b(TODO|FIXME)\\b', case: true, word: false, regex: true, files: '' }, 500)
      if (turn !== this.turn) return
      this.tasks.replaceChildren(...got.hits.map(x => h('button', { class: 'task', role: 'listitem', title: `${below(root, x.path)}:${x.line}`, onclick: () => this.need.go({ path: x.path, line: x.line, col: x.from }) }, h('span', { class: 'name' }, x.text.slice(x.from).replace(/\s*(\*\/|-->)\s*$/, '').trim()), h('span', { class: 'side' }, `${base(x.path)}:${x.line}`))),
        ...got.more ? [h('p', { class: 'xnote' }, '500개까지만 보입니다.')] : [], ...got.hits.length ? [] : [h('p', { class: 'xnote' }, 'TODO와 FIXME가 없습니다.')])
    } catch (e) { if (turn === this.turn) this.tasks.replaceChildren(h('p', { class: 'xnote red' }, errorText(e))) }
  }
  show(which: 'outline' | 'tasks') { this.which = which; this.draw(); this.later(0) }
  get tasksShown() { return this.which === 'tasks' }
  private draw() {
    this.tabs.replaceChildren(...([['outline', 'Outline', 'cube'], ['tasks', 'Task List', 'check']] as const).map(([id, text, i]) => h('button', { class: this.which === id ? 'vtab on' : 'vtab', role: 'tab', 'aria-selected': String(this.which === id), onclick: () => this.show(id) }, icon(i, 15), text)))
    this.tree.hidden = this.which !== 'outline'; this.tasks.hidden = this.which !== 'tasks'
  }
}
