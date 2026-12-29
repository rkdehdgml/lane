import { findOpen } from './openfind'
import './find.css'
import { h, LongList } from './dom'
import { icon } from './icons'
import { Latest, OLD } from './latest'
import { openLayer } from './layers'
import type { Spot } from './lists'
import { base, below, inside, key } from './paths'
import { errorText, type Host, type Place, type Query, type TextHit, type TextHits } from './types'

const MAX = 2000, AROUND = 60
const MASKS = ['', '*.java', '*.xml', '*.jsp'], OWN = 'own'
export type Scope = 'workspace' | 'project' | 'open'

/** One heading per file, its hits below, in the order of the answer. */
export function byFile(hits: TextHit[]): ({ path: string; count: number } | { hit: TextHit })[] {
  const files = new Map<string, TextHit[]>()
  for (const x of hits) { const k = key(x.path), l = files.get(k); if (l) l.push(x); else files.set(k, [x]) }
  return [...files.values()].flatMap(l => [{ path: l[0]!.path, count: l.length }, ...l.map(hit => ({ hit }))])
}
/** The back end cuts long lines, so `from` counts in the cut text; find that piece in the whole line. */
export function column(line: string, x: TextHit) {
  const at = line.indexOf(x.text)
  if (at >= 0) return { col: at + x.from, endCol: at + x.to }
  const word = x.text.slice(x.from, x.to), i = word ? line.indexOf(word) : -1
  return i >= 0 ? { col: i, endCol: i + word.length } : { col: 0, endCol: 0 }
}
export interface FindNeeds {
  host: Pick<Host, 'findText' | 'read'>
  root(): string
  /** All open projects; without it only the present one is searched. */
  roots?(): string[]
  unsaved(): number
  go(place: Place): void
  /** The files with a tab, as they stand in the editor. */
  openFiles?(): { path: string; text: string }[]
  /** Leaves the places in the Search view. */
  keep?(spots: Spot[], text: string): void
}

export class FindText {
  query: Query = { text: '', case: false, word: true, regex: false, files: '' }
  scope: Scope = 'workspace'
  found: TextHits = { hits: [], files: 0, more: false }
  at = -1
  private state = ''
  private bad = false
  /** The rows belong to an older question; Enter then waits for the new ones. */
  private waiting = false
  private enter = false
  private turn = 0
  private previewLatest = new Latest()
  private seen: { path: string; lines: string[]; text: string } | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private close: ((focusBack?: boolean) => void) | null = null
  private input!: HTMLInputElement
  private list!: LongList
  private info!: HTMLElement
  private preview!: HTMLElement
  private buttons: HTMLButtonElement[] = []
  constructor(private need: FindNeeds) {}

  get isOpen() { return !!this.close }
  get rows() { return this.found.hits }
  private get roots() { const all = this.need.roots?.() ?? []; return this.scope === 'workspace' && all.length ? all : [this.need.root()] }
  open(text = '') {
    if (this.close) { this.input.focus(); return }
    if (text) this.query.text = text
    const q = this.query
    this.input = h('input', { type: 'text', class: 'field', placeholder: '검색어', 'aria-label': '검색어', autocomplete: 'off', spellcheck: 'false', oninput: () => { q.text = this.input.value; this.ask() } })
    const scopes: [Scope, string][] = [['workspace', 'Workspace'], ['project', '현재 프로젝트'], ...this.need.openFiles ? [['open', '열린 파일'] as [Scope, string]] : []]
    const scope = h('select', { class: 'field fscope', 'aria-label': '검색 범위', onchange: () => { this.scope = scope.value as Scope; this.ask(0) } }, ...scopes.map(([value, name]) => h('option', { value, selected: value === this.scope }, name)))
    const own = h('input', { type: 'text', class: 'field', placeholder: '*.properties, *.yml', 'aria-label': '파일 이름 조건', autocomplete: 'off', spellcheck: 'false', hidden: MASKS.includes(q.files), oninput: () => { q.files = own.value; this.ask() } })
    const kind = h('select', { class: 'field ftype', 'aria-label': '파일 종류', onchange: () => { own.hidden = kind.value !== OWN; if (own.hidden) q.files = kind.value; else { q.files = own.value; own.focus() } this.ask(0) } }, ...MASKS.map(value => h('option', { value }, value || '모든 파일')), h('option', { value: OWN }, '직접 입력…'))
    own.value = q.files
    kind.value = MASKS.includes(q.files) ? q.files : OWN
    const flag = (name: 'case' | 'word' | 'regex', label: string) => { const e = h('input', { type: 'checkbox', checked: q[name], onchange: () => { q[name] = e.checked; this.ask(0) } }); return h('label', { class: 'check' }, e, label) }
    const results = h('div', { class: 'results', role: 'listbox', 'aria-label': '찾은 결과', tabindex: '0' })
    this.info = h('div', { class: 'info', role: 'status' })
    this.preview = h('div', { class: 'preview', 'aria-label': '코드 미리 보기' })
    this.list = new LongList(results, 34, () => this.rows.length, i => this.row(i))
    results.addEventListener('click', e => {
      const i = this.list.at(e)
      if (i < 0) return
      this.pick(i)
      if (e.detail === 2) void this.later()
    })
    this.buttons = [...this.need.keep ? [h('button', { class: 'button', onclick: () => this.leave() }, 'Search 뷰에 남기기')] : [], h('button', { class: 'button main', onclick: () => void this.later() }, '선택한 줄 열기')]
    const box = h('div', { class: 'finder fbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': '전체 내용 검색', onkeydown: (e: KeyboardEvent) => this.press(e) },
      h('div', { class: 'title' }, h('h2', null, '전체 내용 검색'), h('button', { class: 'plain', title: '닫기 (Esc)', 'aria-label': '닫기', onclick: () => this.hide() }, icon('close'))),
      h('div', { class: 'fask' }, h('div', { class: 'frow' }, this.input, scope, kind, own), h('div', { class: 'frow checks' }, flag('case', 'Case sensitive'), flag('word', 'Whole word'), flag('regex', 'Regular expression'))),
      h('div', { class: 'fline fhead' }, h('span', null, '일치한 내용'), h('span', null, '파일'), h('span', null, '줄')), results, this.preview,
      h('div', { class: 'ffoot' }, this.info, ...this.buttons))
    const shade = h('div', { class: 'shade over110', onmousedown: (e: MouseEvent) => { if (e.target === shade) this.hide() } }, box)
    this.close = openLayer(shade, () => this.hide())
    this.input.value = q.text
    this.input.select()
    this.input.focus()
    this.seen = null
    this.ask(0)
  }
  hide(focusBack = true) { clearTimeout(this.timer); this.turn++; this.waiting = this.enter = false; this.previewLatest.cancel(); this.close?.(focusBack); this.close = null; this.seen = null }
  reset() { this.hide(); this.query.text = ''; this.set({ hits: [], files: 0, more: false }) }

  private set(found: TextHits) { this.found = found; this.at = found.hits.length ? 0 : -1 }
  private ask(wait = 250) {
    clearTimeout(this.timer)
    const turn = ++this.turn // whatever still runs answers an old question
    this.bad = this.waiting = this.enter = false
    if (!this.query.text) { this.set({ hits: [], files: 0, more: false }); this.state = '검색어를 입력하세요.'; this.draw(); return }
    this.state = '찾는 중…'
    this.waiting = true
    this.drawInfo()
    this.timer = setTimeout(async () => {
      try {
        const got = await this.search(turn, { ...this.query })
        if (!got) return
        this.set(got)
        const n = got.hits.length.toLocaleString()
        this.state = got.hits.length ? `${got.files.toLocaleString()}개 파일에서 ${n}곳${got.more ? ' 이상. 여기까지만 보여 줍니다. 조건을 좁혀 보세요.' : ''}` : `찾은 것이 없습니다.${this.query.word ? ' Whole word를 끄면 단어의 일부도 찾습니다.' : ''}`
      } catch (e) { if (turn !== this.turn) return; this.set({ hits: [], files: 0, more: false }); this.state = errorText(e); this.bad = true }
      this.waiting = false
      this.draw()
      if (this.enter) void this.later()
    }, wait)
  }
  private away: (() => void) | null = null
  /** Null when a newer question came. Projects are asked one after the other, as a new search stops the one before. */
  private async search(turn: number, q: Query): Promise<TextHits | null> {
    this.away?.(); this.away = null
    if (this.scope === 'open') { const job = findOpen(this.need.openFiles?.() ?? [], q, MAX); this.away = job.stop; const got = await job.hits; return turn === this.turn ? got : null }
    const roots = this.roots, hits: TextHit[] = [], had = new Set<string>()
    let more = false
    for (const [i, root] of roots.entries()) {
      const got = await this.need.host.findText(root, q, MAX - hits.length)
      if (turn !== this.turn) return null
      // A project that lies inside another one was searched with it.
      for (const x of got.hits) if (!roots.slice(0, i).some(r => inside(r, x.path)) || !had.has(key(x.path))) hits.push(x)
      for (const x of got.hits) had.add(key(x.path))
      more ||= got.more
      if (hits.length >= MAX) { more ||= i < roots.length - 1; break }
    }
    return { hits, files: new Set(hits.map(x => key(x.path))).size, more }
  }
  private drawInfo() {
    if (!this.close) return
    this.info.className = this.bad ? 'info red' : 'info'
    const n = this.scope === 'open' ? 0 : this.need.unsaved()
    this.info.title = this.state
    this.info.textContent = this.state + (n && !this.bad ? `  (저장하지 않은 파일 ${n}개는 디스크의 내용으로 찾습니다)` : '')
    for (const b of this.buttons) b.disabled = this.waiting || !this.rows.length
  }
  private draw() {
    if (!this.close) return
    this.drawInfo()
    this.list.host.scrollTop = 0
    this.pick(this.at)
  }
  private pick(i: number) {
    this.at = i
    if (i >= 0) this.list.into(i)
    this.list.update()
    void this.look()
  }
  private row(i: number) {
    const x = this.rows[i]!, { text, from, to } = x, lead = text.length - text.trimStart().length, start = Math.max(Math.min(lead, from), from - 60)
    return h('div', { class: i === this.at ? 'fline line on' : 'fline line', role: 'option', 'aria-selected': String(i === this.at), title: x.path }, h('span', { class: 'code' }, start > lead ? '…' : '', text.slice(start, from), h('mark', null, text.slice(from, to)), text.slice(to)), h('span', null, base(x.path)), h('span', null, String(x.line)))
  }
  private get hit() { return this.rows[this.at] ?? null }
  private async look() {
    const x = this.hit
    if (!x) { this.previewLatest.cancel(); this.preview.replaceChildren(); return }
    if (this.seen?.path === x.path) this.previewLatest.cancel(); else {
      try {
        const file = await this.previewLatest.run(async () => (this.scope === 'open' && this.need.openFiles?.().find(f => key(f.path) === key(x.path))) || await this.need.host.read(x.path))
        if (file === OLD) return
        this.seen = { path: x.path, lines: file.text.split('\n'), text: file.text }
      } catch (e) { this.preview.replaceChildren(h('div', { class: 'red' }, errorText(e))); return }
    }
    if (this.hit !== x || !this.close) return
    this.drawCode(x, [])
    const { lines, text } = this.seen, first = Math.max(0, x.line - 1 - AROUND), from = lines.slice(0, first).reduce((n, l) => n + l.length + 1, 0), to = lines.slice(first, x.line + AROUND).reduce((n, l) => n + l.length + 1, from)
    // Colours come a moment later; without them the code can be read as well.
    try {
      const spans = await this.previewLatest.run(async () => (await import('./paint')).paint(x.path, text, from, to))
      if (spans !== OLD && spans.length && this.hit === x && this.isOpen) this.drawCode(x, spans.map(s => ({ ...s, from: s.from - from, to: s.to - from })))
    } catch (e) { console.warn(e) }
  }
  /** The lines around a hit; `spans` count from the start of the first one. */
  private drawCode(x: TextHit, spans: { from: number; to: number; class: string }[]) {
    const lines = this.seen!.lines, first = Math.max(0, x.line - 1 - AROUND)
    let here: HTMLElement | undefined, start = 0, at = 0
    const drawn = lines.slice(first, x.line + AROUND).map((full, i) => {
      const no = first + i + 1, mine = no === x.line, c = mine ? column(full, x) : null
      // A line of a megabyte (minified script) would stop the window.
      const from = c && c.col > 1000 ? c.col - 200 : 0, to = Math.min(full.length, from + 2000), kids: (string | Node)[] = []
      const put = (a: number, b: number, name: string) => { if (b > a) { const t = full.slice(a, b); kids.push(name ? h('span', { class: name }, t) : t) } }
      const piece = (a: number, b: number, name: string) => { // the hit cuts a coloured piece in up to three
        if (!c || c.endCol <= a || c.col >= b) { put(a, b, name); return }
        put(a, c.col, name)
        kids.push(h('mark', { class: name || null }, full.slice(Math.max(a, c.col), Math.min(b, c.endCol))))
        put(c.endCol, b, name)
      }
      while (at < spans.length && spans[at]!.to <= start) at++
      let done = from
      for (let k = at; k < spans.length && spans[k]!.from < start + full.length; k++) { const s = spans[k]!, a = Math.max(done, s.from - start), b = Math.min(to, s.to - start); if (b <= a) continue; piece(done, a, ''); piece(a, b, s.class); done = b }
      piece(done, to, '')
      start += full.length + 1
      const el = h('div', { class: mine ? 'pl on' : 'pl' }, h('span', { class: 'no' }, String(no)), h('span', { class: 'code' }, ...kids))
      if (mine) here = el
      return el
    })
    const root = (this.need.roots?.() ?? []).find(r => inside(r, x.path)) ?? this.need.root()
    this.preview.title = below(root, x.path)
    this.preview.replaceChildren(...drawn)
    if (here) this.preview.scrollTop = here.offsetTop - this.preview.clientHeight / 2 + 10
  }
  private press(e: KeyboardEvent) {
    const on = e.target
    if (e.isComposing || on instanceof HTMLSelectElement || on instanceof HTMLButtonElement && e.key === 'Enter') return
    const move = { ArrowDown: 1, ArrowUp: -1, PageDown: this.list.page, PageUp: -this.list.page }[e.key]
    if (move) {
      e.preventDefault()
      if (this.rows.length) this.pick(Math.max(0, Math.min(this.rows.length - 1, this.at + move)))
    } else if (e.key === 'Enter') { e.preventDefault(); if (this.waiting) this.enter = true; else void this.later() }
  }
  /** Opens the chosen hit; its file is read first, because the place in a long line is only known then. */
  private async later() { const x = this.hit; if (!x) return; if (this.seen?.path !== x.path) await this.look(); if (this.hit === x && this.close) this.take() }
  private take() {
    const x = this.hit
    if (!x) return
    const line = this.seen?.path === x.path ? this.seen.lines[x.line - 1] : undefined
    const place = { path: x.path, line: x.line, ...column(line ?? x.text, x) }
    this.hide()
    this.need.go(place)
  }
  private leave() {
    const spots = this.rows.map((x): Spot => { const lead = x.text.length - x.text.trimStart().length, cut = Math.min(lead, x.from); return { path: x.path, line: x.line, col: x.from, endCol: x.to, text: x.text.slice(cut), mark: [x.from - cut, x.to - cut] } }), text = `'${this.query.text}'  ${this.state}`
    this.hide()
    this.need.keep?.(spots, text)
  }
}
