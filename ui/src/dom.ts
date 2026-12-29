type Kid = Node | string | null | false | undefined
type Props = Record<string, unknown>

/** Makes an element. Texts always become text nodes, so nothing from a file or a name can turn into HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Props | null, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(props ?? {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v as EventListener)
    else if (v === true) el.setAttribute(k, '')
    else if (v !== false && v != null) el.setAttribute(k, String(v))
  }
  el.append(...kids.filter(k => k instanceof Node || typeof k === 'string') as (Node | string)[])
  return el
}

/** A list of any length that only draws the rows in sight. All rows are equally high. */
export class LongList {
  private pad = h('div', { class: 'll-pad' })
  private rows = h('div', { class: 'll-rows' })
  private frame = 0
  constructor(readonly host: HTMLElement, private high: number, private count: () => number, private draw: (i: number) => HTMLElement) {
    this.pad.append(this.rows)
    host.append(this.pad)
    this.sure()
    host.addEventListener('scroll', () => { this.frame ||= requestAnimationFrame(() => this.update()) })
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => { this.frame ||= requestAnimationFrame(() => this.update()) }).observe(host)
  }
  /** A row redrawn between down and up gets no click from the browser: it is given one, if the same row is still under the mouse. */
  private sure() {
    let row: Element | null = null, say = '', clicked = false
    const rowOf = (e: MouseEvent) => { let n = e.target as Element | null; while (n && n.parentElement !== this.rows) n = n.parentElement; return n }
    this.host.addEventListener('mousedown', e => { row = e.button === 0 ? rowOf(e) : null; say = row?.textContent ?? ''; clicked = false }, true)
    this.host.addEventListener('click', () => { clicked = true }, true)
    this.host.addEventListener('mouseup', e => {
      const was = row, now = rowOf(e), at = e.target as Element
      row = null
      if (e.button !== 0 || !was || was.isConnected || !now || now.textContent !== say) return
      setTimeout(() => { if (!clicked && at.isConnected) at.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: e.clientX, clientY: e.clientY, ctrlKey: e.ctrlKey, shiftKey: e.shiftKey })) })
    })
  }
  update() {
    if (this.frame) { cancelAnimationFrame(this.frame); this.frame = 0 }
    const n = this.count(), view = this.host.clientHeight || 600
    this.pad.style.height = n * this.high + 'px'
    const first = Math.max(0, Math.min(Math.floor(this.host.scrollTop / this.high), n - 1) - 5)
    const last = Math.min(n, first + Math.ceil(view / this.high) + 11)
    this.rows.style.transform = `translateY(${first * this.high}px)`
    this.rows.replaceChildren(...Array.from({ length: last - first }, (_, i) => this.draw(first + i)))
  }
  /** Which row lies under the mouse; rows are redrawn between clicks, so targets cannot be trusted. */
  at(e: MouseEvent) { const i = Math.floor((e.clientY - this.pad.getBoundingClientRect().top) / this.high); return i >= 0 && i < this.count() ? i : -1 }
  /** Brings a row into sight. */
  into(i: number) {
    const top = i * this.high, view = this.host.clientHeight || 600
    if (top < this.host.scrollTop) this.host.scrollTop = top
    else if (top + this.high > this.host.scrollTop + view) this.host.scrollTop = top + this.high - view
  }
  get page() { return Math.max(1, Math.floor((this.host.clientHeight || 600) / this.high) - 1) }
}
