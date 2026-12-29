import { inside, key, same } from './paths'
import { errorText, type Entry } from './types'

export interface Node { entry: Entry; depth: number; parent: Node | null; kids: Node[] | null; open: boolean; loading: Promise<void> | null; error: string }

const node = (entry: Entry, parent: Node | null): Node => ({ entry, depth: parent ? parent.depth + 1 : 0, parent, kids: null, open: false, loading: null, error: '' })

/** The project tree without drawing. Folders are read when they are first opened. */
export class Tree {
  /** The open projects, in the order they were opened. */
  readonly roots: Node[]
  rows: Node[] = []
  picked: Node | null = null
  all: boolean
  constructor(roots: Entry[], private list: (dir: string, all: boolean) => Promise<Entry[]>, private changed: () => void, all = false) {
    this.roots = roots.map(r => node(r, null))
    this.picked = this.roots[0] ?? null
    this.all = all
    this.rows = [...this.roots]
  }
  root(path: string) { return this.roots.find(r => same(r.entry.path, path)) }
  /** A further project; its folder opens. */
  async add(e: Entry) { let n = this.root(e.path); if (!n) this.roots.push(n = node(e, null)); this.picked = n; await this.open(n) }
  /** Another root, closed, without choosing it. */
  place(e: Entry) { if (!this.root(e.path)) { this.roots.push(node(e, null)); this.flatten() } }
  drop(path: string) { const i = this.roots.findIndex(r => same(r.entry.path, path)); if (i >= 0) { this.roots.splice(i, 1); this.flatten() } }
  private flatten() {
    const rows: Node[] = []
    const add = (n: Node) => { rows.push(n); if (n.open && n.kids) for (const k of n.kids) add(k) }
    for (const r of this.roots) add(r)
    this.rows = rows
    // A row that vanished hands the selection to its folder.
    let p = this.picked
    while (p && !this.shown(p)) p = p.parent
    this.picked = p ?? this.roots[0] ?? null
    this.changed()
  }
  private shown(n: Node): boolean { return n.parent ? (n.parent.open && !!n.parent.kids?.includes(n) && this.shown(n.parent)) : this.roots.includes(n) }

  private load(n: Node): Promise<void> {
    if (n.loading) return n.loading
    const all = this.all
    const job = this.list(n.entry.path, all).then(found => {
      n.error = ''
      const old = new Map((n.kids ?? []).map(k => [key(k.entry.path), k]))
      n.kids = found.map(e => {
        const k = old.get(key(e.path))
        if (!k || k.entry.dir !== e.dir) return node(e, n)
        k.entry = e
        return k
      })
    }, e => { n.error = errorText(e); n.kids = null }).finally(() => { n.loading = null })
    n.loading = job
    return job
  }
  async open(n: Node): Promise<void> {
    if (!n.entry.dir) return
    n.open = true
    if (!n.kids) {
      const job = this.load(n)
      this.changed()
      await job
      if (n.error) n.open = false
      // A lone folder inside a folder (src/main/java, package names) opens as well.
      const kids = n.kids as Node[] | null, only = kids?.length === 1 ? kids[0]! : null
      if (n.open && only?.entry.dir) await this.open(only)
    }
    this.flatten()
  }
  close(n: Node) { n.open = false; this.flatten() }
  /** Closes every folder; the projects stay. */
  closeAll() { const shut = (n: Node) => { n.open = false; n.kids?.forEach(shut) }; this.roots.forEach(shut); this.flatten() }
  toggle(n: Node) { if (n.open) this.close(n); else return this.open(n) }
  pick(n: Node) { this.picked = n; this.changed() }
  move(by: number) {
    const i = this.rows.indexOf(this.picked!)
    const to = this.rows[Math.max(0, Math.min(this.rows.length - 1, i + by))]
    if (to) this.pick(to)
  }
  /** Right arrow: open, or go to the first child. */
  right() { const n = this.picked!; if (!n.entry.dir) return; if (!n.open) return this.open(n); if (n.kids?.[0]) this.pick(n.kids[0]) }
  /** Left arrow: close, or go to the folder. */
  left() { const n = this.picked!; if (n.open) this.close(n); else if (n.parent) this.pick(n.parent) }
  /** Jumps to the next row whose name starts with `text`. */
  type(text: string) {
    const t = text.toLowerCase(), start = this.rows.indexOf(this.picked!)
    for (let i = text.length > 1 ? 0 : 1; i <= this.rows.length; i++) {
      const n = this.rows[(start + i) % this.rows.length]!
      if (n.entry.name.toLowerCase().startsWith(t)) { this.pick(n); return true }
    }
    return false
  }
  /** Selects the file's row if its folder is already open; opens nothing. */
  follow(path: string) { const n = this.rows.find(r => same(r.entry.path, path)); if (n) this.pick(n) }

  /** Opens the folders down to `path` and selects it. False when it is not in the tree. */
  async reveal(path: string): Promise<boolean> {
    // The innermost project, when one lies inside another.
    const top = this.roots.filter(r => inside(r.entry.path, path)).sort((a, b) => b.entry.path.length - a.entry.path.length)[0]
    if (!top) return false
    let n: Node = top
    while (!same(n.entry.path, path)) {
      if (!n.kids) { await this.load(n); if (n.error) { this.flatten(); return false } }
      const next: Node | undefined = n.kids!.find(k => k.entry.dir ? inside(k.entry.path, path) : same(k.entry.path, path))
      if (!next) { this.flatten(); return false }
      n.open = true
      n = next
    }
    this.picked = n
    this.flatten()
    return true
  }
  /** Reads every opened folder again. */
  async refresh(): Promise<void> {
    const again = async (n: Node): Promise<void> => {
      if (!n.kids && !n.error) return
      await n.loading
      await this.load(n)
      if (n.error) n.open = false
      const kids = n.kids as Node[] | null
      // Closed folders are read when they are opened next, so forget their old contents.
      for (const k of kids ?? []) if (k.open) await again(k); else k.kids = null
    }
    await Promise.all(this.roots.map(again))
    this.flatten()
  }
  setAll(all: boolean) { this.all = all; return this.refresh() }
}
