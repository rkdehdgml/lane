/** Something other than a file in the middle of the window; it has a tab like a file. */
export interface Page { id: string; title: string; icon: () => Element; el: HTMLElement; /** each time it comes to the front */ shown?(): void; closed?(): void; /** takes the whole window beside the rail, and has no tab */ full?: boolean }

export class Pages {
  readonly all: Page[] = []
  on: Page | null = null
  constructor(private changed: () => void) {}
  /** Opens the page, or brings the one with the same id to the front with the new content. */
  open(p: Page) {
    const i = this.all.findIndex(q => q.id === p.id)
    if (i < 0) this.all.push(p); else if (this.all[i] !== p) { this.all[i]!.closed?.(); this.all[i] = p }
    this.on = p
    this.changed()
    p.shown?.()
  }
  hide() { if (this.on) { this.on = null; this.changed() } }
  close(p: Page) {
    const i = this.all.indexOf(p)
    if (i < 0) return
    this.all.splice(i, 1)
    if (this.on === p) this.on = null
    p.closed?.()
    this.changed()
  }
}
