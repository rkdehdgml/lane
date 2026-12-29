import { inside, same } from './paths'
import type { Place } from './types'

const NEAR = 8, MAX = 100

/** The places visited, for going back and forward. The current place always follows the cursor. */
export class History {
  private items: Place[] = []
  private at = -1
  /** A real change of place: opening a file, a jump, a click far away. */
  visit(p: Place) {
    const now = this.items[this.at]
    if (now && same(now.path, p.path) && Math.abs(now.line - p.line) <= NEAR) { this.items[this.at] = p; return }
    this.items = [...this.items.slice(0, this.at + 1), p].slice(-MAX)
    this.at = this.items.length - 1
  }
  /** The cursor moved by typing or arrow keys: same place, new line. */
  follow(p: Place) { const now = this.items[this.at]; if (now && same(now.path, p.path)) this.items[this.at] = p }
  canGo(step: 1 | -1) { return this.items[this.at + step] !== undefined }
  go(step: 1 | -1): Place | undefined {
    const p = this.items[this.at + step]
    if (p) this.at += step
    return p
  }
  /** Takes out a file that can no longer be opened. */
  drop(path: string) {
    const before = this.items.slice(0, this.at + 1).filter(p => !same(p.path, path)).length
    this.items = this.items.filter(p => !same(p.path, path))
    this.at = before - 1
  }
  /** A file or folder has another name now. */
  moved(from: string, to: string) { this.items = this.items.map(p => inside(from, p.path) ? { ...p, path: to + p.path.slice(from.length) } : p) }
  clear() { this.items = []; this.at = -1 }
}
