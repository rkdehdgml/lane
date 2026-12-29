import { h, LongList } from './dom'
import { fileIcon, icon, placeIcon } from './icons'
import { kindOf } from './places'
import type { Node, Tree } from './tree'

/** Draws the tree and turns mouse and keys into its actions. */
export class TreeView {
  readonly host = h('div', { class: 'tree', tabindex: '0', role: 'tree', 'aria-label': '프로젝트 파일' })
  private list: LongList
  private tree: Tree | null = null
  private typed = ''
  private typedAt = 0
  /** What stands right of a name: the version control of a project, M for a changed file. */
  side: (n: Node) => string = () => ''
  constructor(private open: (path: string, stay: boolean) => void, private menu: (e: Node['entry'], at: { x: number; y: number }, key?: string) => void = () => undefined) {
    this.host.addEventListener('contextmenu', e => { const n = this.tree?.rows[this.list.at(e)] ?? this.tree?.picked; if (n) { this.tree!.pick(n); this.menu(n.entry, { x: e.clientX, y: e.clientY }) } })
    this.list = new LongList(this.host, 26, () => this.tree?.rows.length ?? 0, i => this.row(this.tree!.rows[i]!, i))
    this.host.addEventListener('click', e => this.click(e))
    this.host.addEventListener('keydown', e => this.press(e))
  }
  set(tree: Tree | null) { this.tree = tree; this.host.scrollTop = 0; this.list.update() }
  update() { this.list.update() }
  /** Scrolls the selected row into sight. */
  seen() { const i = this.tree?.rows.indexOf(this.tree.picked!) ?? -1; if (i >= 0) { this.list.into(i); this.list.update() } }

  private row(n: Node, i: number) {
    const on = n === this.tree!.picked
    if (on) this.host.setAttribute('aria-activedescendant', 'tree-row')
    return h('div', { class: on ? 'row on' : 'row', id: on && 'tree-row', role: 'treeitem', 'aria-level': n.depth + 1, 'aria-selected': on ? 'true' : 'false', 'aria-expanded': n.entry.dir ? String(n.open) : null,
      'aria-posinset': i + 1, 'aria-setsize': this.tree!.rows.length, style: `padding-left:${6 + n.depth * 14}px`, title: n.error || n.entry.path },
    h('span', { class: n.open ? 'twist open' : 'twist' }, n.entry.dir && icon('chevron', 12)),
    n.entry.dir ? placeIcon(n.entry.path.startsWith('lane:') ? 'folder' : kindOf(n.entry.path, !n.parent)) : fileIcon(n.entry.path),
    h('span', { class: 'name' }, n.entry.name),
    ((t: string) => t && h('span', { class: n.parent ? 'side mod' : 'side' }, t))(this.side(n)),
    n.loading && h('span', { class: 'side' }, '읽는 중'), n.error && h('span', { class: 'side red' }, n.error))
  }
  private click(e: MouseEvent) {
    const t = this.tree, n = t?.rows[this.list.at(e)]
    if (!t || !n) return
    this.host.focus({ preventScroll: true })
    t.pick(n)
    // One click opens, as in the mockup; the second of a double click must not close a folder again.
    // The first click leaves the keys with the tree, so that F2 and Delete mean the file; the second goes into its text.
    if (e.detail <= 1) this.act(n, true); else if (!n.entry.dir) this.open(n.entry.path, false)
  }
  private act(n: Node, stay = false) { if (n.entry.dir) void this.tree!.toggle(n); else this.open(n.entry.path, stay) }
  private press(e: KeyboardEvent) {
    const t = this.tree
    if (t?.picked && (e.key === 'F2' || e.key === 'Delete' || e.key === 'ContextMenu')) { e.preventDefault(); const r = document.getElementById('tree-row')?.getBoundingClientRect(); this.menu(t.picked.entry, { x: r?.left ?? 0, y: r?.bottom ?? 0 }, e.key); return }
    if (!t || e.ctrlKey || e.altKey || e.metaKey) return
    const end = t.rows.length
    const keys: Record<string, () => unknown> = {
      ArrowDown: () => t.move(1), ArrowUp: () => t.move(-1), Home: () => t.move(-end), End: () => t.move(end),
      PageDown: () => t.move(this.list.page), PageUp: () => t.move(-this.list.page),
      ArrowRight: () => t.right(), ArrowLeft: () => t.left(), Enter: () => this.act(t.picked!),
    }
    const run = keys[e.key]
    if (run) { e.preventDefault(); run(); this.seen(); return }
    if (e.key.length !== 1 || e.isComposing || (e.key === ' ' && !this.typed)) return
    e.preventDefault()
    this.typed = e.timeStamp - this.typedAt < 800 ? this.typed + e.key : e.key
    this.typedAt = e.timeStamp
    if (t.type(this.typed)) this.seen()
  }
}
