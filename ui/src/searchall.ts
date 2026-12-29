import './find.css'
import { shownAs } from './commandnames'
import { flat, type Command, matching } from './commands'
import { h, LongList } from './dom'
import { icon } from './icons'
import { openLayer, tell } from './layers'
import { base, below, folder, inside, key } from './paths'
import { errorText, type Endpoint, type FileHit, type Host, type Place, type TextHit } from './types'

type Kind = 'class' | 'url' | 'sql' | 'file' | 'table' | 'session' | 'command'
export interface Found { kind: Kind; /** the first column */ label: string; name: string; side: string; key: string; place?: Place; open?: () => unknown; command?: Command }
/** `commands` opens the command window, the others the search with that kind chosen. */
type Part = 'all' | 'classes' | 'urls' | 'sql' | 'files' | 'tables' | 'sessions' | 'commands'
const KINDS: [Part, string, Kind | ''][] = [['all', '전체', ''], ['classes', '클래스', 'class'], ['urls', 'URL', 'url'], ['sql', 'SQL', 'sql'], ['files', '파일', 'file'], ['tables', '테이블', 'table'], ['sessions', '세션', 'session'], ['commands', '명령', 'command']]
const GROUPS = ['전체', '최근', '프로젝트', '편집', '실행', '형상관리', '설정']
const labels = Object.fromEntries(KINDS.map(([, name, kind]) => [kind, name])) as Record<Kind, string>
const NONE = '맞는 항목이 없습니다. 검색어를 줄이거나 ‘전체’에서 찾아보세요.'
/** The statements of a mapper file, and how many places are taken at most. */
const STATEMENT = '<(?:select|insert|update|delete|sql|procedure|statement)\\b[^>]*?\\bid\\s*=\\s*["\'][^"\']+["\']', MANY = 5000, PATHS = 30_000

/** Something that can be found by name and opened. */
export interface Named { name: string; side: string; open(): unknown }
export interface SearchNeeds {
  host: Pick<Host, 'findFiles' | 'endpoints'> & Partial<Pick<Host, 'findText'>>
  root(): string
  /** All open projects; without it only the present one is searched. */
  roots?(): string[]
  recent(): string[]
  commands: Command[]
  go(place: Place): void
  /** Agent sessions, and tables of the connected database. */
  sessions?(): Named[]
  tables?(): Named[]
  /** Runs a command and shows what goes wrong. */
  run?(c: Command): void
  /** Ids of the commands used, the last one first. */
  used?(): string[]
}

/** `BoardController.java:45` also names a line. */
export function splitLine(text: string) {
  const m = /^(.*\S):(\d{1,7})$/.exec(text.trim())
  return m ? { text: m[1]!, line: Number(m[2]) } : { text: text.trim(), line: 0 }
}
const wordsOf = (text: string) => text.toLowerCase().split(/\s+/).filter(Boolean)
/** Every word must occur in the URL, the method or the controller; matches at the start come first. */
export function urls(all: Endpoint[], text: string, max: number) {
  const words = wordsOf(text)
  const hit = all.filter(e => { const s = `${e.method} ${e.url} ${e.label}`.toLowerCase(); return words.every(w => s.includes(w)) })
  const rank = (e: Endpoint) => { const u = e.url.toLowerCase(), w = words[0] ?? ''; return u === w ? 0 : u.startsWith(w) ? 1 : u.includes(w) ? 2 : 3 }
  return hit.map(e => ({ e, r: rank(e) })).sort((a, b) => a.r - b.r).slice(0, max).map(x => x.e)
}
/** How well a name fits: 0 the same, 1 at the start, 2 inside, 3 only what stands beside it, -1 not at all. */
export function fits(name: string, side: string, text: string) {
  const t = text.toLowerCase(), n = name.toLowerCase(), both = `${n} ${side.toLowerCase()}`
  return n === t || n.replace(/\.\w+$/, '') === t ? 0 : n.startsWith(t) ? 1 : n.includes(t) ? 2 : wordsOf(t).every(w => both.includes(w)) ? 3 : -1
}
/** A source file as the class it holds; null for other files. */
export function classOf(name: string, dir: string) {
  const m = /^(.+)\.(?:java|kt|groovy|scala)$/i.exec(name)
  if (!m || /^(package|module)-info$/.test(m[1]!)) return null
  const d = dir.replace(/\\/g, '/'), at = /^(?:.*\/)?src\/(?:[\w-]+\/)?(?:java|kotlin|groovy|scala)(?:\/|$)|^(?:.*\/)?src(?:\/|$)/i.exec(d)
  return { name: m[1]!, side: (at ? d.slice(at[0].length) : d).replace(/\//g, '.') }
}

export class SearchAll {
  rows: Found[] = []
  at = -1
  message = ''
  private part: Part = 'all'
  /** The command window, with the group chosen in it. */
  private palette = false
  private group = '전체'
  private files: { hit: FileHit; root: string }[] = []
  /** Names of all files, only kept while the window is open. */
  private paths: { hit: FileHit; root: string }[] | null = null
  private points: Endpoint[] = []
  private statements: TextHit[] = []
  private statementsOf = ''
  private pointsOf = ''
  private turn = 0
  private pointsTurn = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private close: ((focusBack?: boolean) => void) | null = null
  private input!: HTMLInputElement
  private list!: LongList
  private tabs!: HTMLElement
  private count!: HTMLElement
  private none!: HTMLElement
  private wrong!: HTMLElement
  private text = ''
  /** Files for the text are still being looked for; Enter then waits for them. */
  private waiting = false
  private enter = false
  private more = false
  /** Used since the start, when nobody else keeps them. */
  private mine: string[] = []
  constructor(private need: SearchNeeds) {}

  get isOpen() { return !!this.close }
  private get roots() { const all = this.need.roots?.() ?? []; return all.length ? all : [this.need.root()].filter(Boolean) }
  open(part: Part = 'all') {
    if (this.close) return
    this.palette = part === 'commands'
    this.part = this.palette ? 'all' : part
    this.group = '전체'
    this.at = -1
    const ask = this.palette ? '실행할 명령을 입력하세요' : '이름이나 URL 일부를 입력하세요', title = this.palette ? '명령 실행' : '통합 검색'
    this.input = h('input', { type: 'text', placeholder: ask, 'aria-label': title, autocomplete: 'off', spellcheck: 'false', oninput: () => { this.at = -1; this.ask() }, onkeydown: (e: KeyboardEvent) => this.press(e) })
    this.count = h('span', { class: 'scount', role: 'status' })
    this.tabs = h('div', { class: 'parts', role: 'group', 'aria-label': '분류' })
    const results = h('div', { class: 'results', role: 'listbox', 'aria-label': '찾은 결과' })
    this.none = h('p', { class: 'snone', hidden: true })
    this.wrong = h('span', { class: 'red name' })
    this.list = new LongList(results, 38, () => this.rows.length, i => this.row(i))
    results.addEventListener('mousedown', e => e.preventDefault()) // the text field keeps the focus
    results.addEventListener('click', e => { const i = this.list.at(e); if (this.rows[i]) { this.at = i; this.take() } })
    const foot = (this.palette ? ['↑↓ 이동', 'Enter 실행', '한글과 영문 이름 모두 검색'] : ['↑↓ 이동', 'Enter 열기', 'Tab 분류 바꾸기']).map(t => h('span', { class: 'shint' }, t))
    const box = h('div', { class: this.palette ? 'palette spal narrow' : 'palette spal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, h('div', { class: 'ask' }, icon('search', 18), this.input, this.count), this.tabs, h('div', { class: 'sbody' }, results, this.none), h('div', { class: 'foot' }, ...foot, this.wrong, h('button', { class: 'link sclose', onclick: () => this.hide() }, '닫기')))
    const shade = h('div', { class: 'shade over130', onmousedown: (e: MouseEvent) => { if (e.target === shade) this.hide() } }, box)
    this.close = openLayer(shade, () => this.hide())
    this.input.value = this.palette ? '' : this.text
    this.input.select()
    this.input.focus()
    this.message = ''
    this.statementsOf = ''
    if (!this.palette) void this.loadPoints()
    this.ask(0)
  }
  hide(focusBack = true) { clearTimeout(this.timer); this.turn++; this.pointsTurn++; this.waiting = this.enter = false; this.paths = null; this.close?.(focusBack); this.close = null }
  /** For another folder. */
  reset() { this.hide(); this.points = []; this.pointsOf = ''; this.statements = []; this.statementsOf = ''; this.files = []; this.text = '' }

  private async loadPoints() {
    const roots = this.roots, of = roots.map(key).join('|'), turn = ++this.pointsTurn, got: Endpoint[] = []
    if (this.pointsOf !== of) this.points = []
    // Read again on every opening; the old list serves until then. One project that cannot be read does not hide the others.
    for (const r of roots) {
      try { got.push(...await this.need.host.endpoints(r)) } catch (e) { if (turn === this.pointsTurn) this.message = errorText(e) }
      if (turn !== this.pointsTurn) return
    }
    this.points = got
    this.pointsOf = of
    this.build()
  }
  /** All statements of the mappers, once for every opening. A search elsewhere may stop this one; then it is asked again. */
  private async loadStatements(turn: number) {
    const { findText } = this.need.host, roots = this.roots, of = roots.map(key).join('|')
    if (!findText || this.statementsOf === of) return
    const got: TextHit[] = []
    for (const r of roots) for (let i = 0; i < 3; i++) {
      const a = await findText(r, { text: STATEMENT, case: false, word: false, regex: true, files: '*.xml' }, MANY)
      if (turn !== this.turn) return
      if (a.more && a.hits.length < MANY && i < 2) continue
      got.push(...a.hits)
      break
    }
    this.statements = got
    this.statementsOf = of
  }
  private ask(wait = 80) {
    clearTimeout(this.timer)
    const turn = ++this.turn // an answer still on its way belongs to the old text
    this.waiting = this.enter = this.more = false
    const { text } = splitLine(this.input.value), roots = this.roots, on = (...p: Part[]) => this.part === 'all' || p.includes(this.part)
    if (!this.palette) this.text = this.input.value
    this.files = []
    const files = on('files', 'classes'), sql = on('sql')
    if (this.palette || !roots.length || !text || !files && !sql) {
      // A chosen kind also shows what there is before anything is typed.
      if (!this.palette && roots.length && this.part === 'sql') { this.waiting = true; this.timer = setTimeout(() => void this.steps(turn, [() => this.loadStatements(turn)]), 0) }
      this.build(); return
    }
    this.message = ''
    this.waiting = true
    this.build() // the others need no waiting
    const max = this.part === 'all' ? 60 : 500
    this.timer = setTimeout(() => void this.steps(turn, [
      async () => {
        if (!files) return
        const got: typeof this.files = []
        for (const root of roots) { const some = await this.need.host.findFiles(root, text, max); if (turn !== this.turn) return; if (some.length === max) this.more = true; got.push(...some.map(hit => ({ hit, root }))) }
        this.files = got
      },
      async () => { if (sql) await this.loadStatements(turn) },
      // The folder counts as well. Every file with a dot in its name comes once for every opening.
      async () => {
        if (!files || text.length < 2) return
        if (!this.paths) { const got: typeof this.files = []; for (const root of roots) { const some = await this.need.host.findFiles(root, '.', PATHS); if (turn !== this.turn) return; got.push(...some.map(hit => ({ hit, root }))) } this.paths = got }
        const have = new Set(this.files.map(f => key(f.hit.path))), words = wordsOf(text.replace(/\\/g, '/')), left = max * 2 - this.files.length
        const more = this.paths.filter(f => { if (have.has(key(f.hit.path))) return false; const dir = f.hit.folder.replace(/\\/g, '/'), s = `${f.hit.name} ${dir} ${dir.replace(/\//g, '.')}`.toLowerCase(); return words.every(w => s.includes(w)) })
        if (more.length > left) this.more = true
        this.files = [...this.files, ...more.slice(0, Math.max(0, left))]
      },
    ]), wait)
  }
  /** One question after the other: the program behind the window stops an older search when a new one comes. */
  private async steps(turn: number, all: (() => Promise<void>)[]) {
    for (const [i, step] of all.entries()) {
      try { await step() } catch (e) { if (turn === this.turn) this.message = errorText(e) }
      if (turn !== this.turn) return
      this.waiting = i < all.length - 1
      this.build()
      // Files found by name are what Enter waits for; the rest only when there is nothing yet.
      if (this.enter && i > 0 && (this.rows.length || !this.waiting) || this.enter && !this.waiting) { this.take(); return }
    }
  }
  private used() { return this.need.used?.() ?? this.mine }
  private commandRows(text: string): Found[] {
    const all = matching(this.need.commands, text, c => shownAs(c).all), used = this.used()
    const row = (c: Command, recent: boolean): Found => { const s = shownAs(c); return { kind: 'command', label: recent ? '최근' : s.group, name: s.name, side: recent ? s.group : s.note, key: c.keys, command: c } }
    // Opening this window is no use of a command worth showing.
    const recents = used.filter(id => id !== 'palette').map(id => all.find(c => c.id === id)).filter(c => c !== undefined).slice(0, 8)
    if (this.group === '최근') return recents.map(c => row(c, true))
    if (this.group !== '전체') return all.filter(c => shownAs(c).group === this.group).map(c => row(c, false))
    const rest = all.filter(c => !recents.includes(c)).map(c => ({ c, g: GROUPS.indexOf(shownAs(c).group) })).sort((a, b) => a.g - b.g).map(x => row(x.c, false))
    const first = (r: Found) => { const n = [r.name, r.command!.name].map(flat), t = flat(text); return !t ? 0 : n.some(x => x === t) ? 0 : n.some(x => x.startsWith(t)) ? 1 : 2 }
    return [...recents.map(c => row(c, true)), ...rest].map(r => ({ r, f: first(r) })).sort((a, b) => a.f - b.f).map(x => x.r)
  }
  private searchRows(typed: string): Found[] {
    const { text, line } = splitLine(typed), roots = this.roots, many = roots.length > 1, max = this.part === 'all' ? 30 : 2000
    const own = (path: string) => many ? roots.filter(r => inside(r, path)).sort((a, b) => b.length - a.length)[0] : undefined
    const at = (side: string, path: string) => { const r = own(path); return r ? `${side}${side ? ' · ' : ''}${base(r)}` : side }
    const file = (name: string, dir: string, path: string): Found => {
      const c = this.part === 'files' ? null : classOf(name, dir)
      return { kind: c ? 'class' : 'file', label: c ? labels.class : labels.file, name: c?.name ?? name, side: at(c?.side ?? dir.replace(/\\/g, '/'), path), key: '', place: { path, line, col: 0 } }
    }
    const named = (kind: Kind, all: Named[] = []): Found[] => all.map(n => ({ kind, label: labels[kind], name: n.name, side: n.side, key: '', open: () => n.open() }))
    const lists: Record<Kind, Found[]> = { class: [], url: [], sql: [], file: [], table: named('table', this.need.tables?.()), session: named('session', this.need.sessions?.()), command: [] }
    const seen = new Set<string>(), put = (f: Found) => { const k = key(f.place!.path); if (!seen.has(k)) { seen.add(k); lists[f.kind].push(f) } }
    if (text) for (const { hit } of this.files) put(file(hit.name, hit.folder, hit.path))
    else for (const p of this.need.recent()) put(file(base(p), below(roots.find(r => inside(r, p)) ?? this.need.root(), folder(p)), p))
    if (text || this.part === 'urls') lists.url = urls(this.points, text, max).map(e => ({ kind: 'url', label: labels.url, name: e.url, side: at(e.label, e.path), key: e.method, place: { path: e.path, line: e.line, col: 0 } }))
    if (text || this.part === 'sql') lists.sql = this.statements.map(s => ({ kind: 'sql', label: labels.sql, name: /["']([^"']+)["']$/.exec(s.text.slice(s.from, s.to))?.[1] ?? '', side: at(base(s.path), s.path), key: '', place: { path: s.path, line: s.line, col: 0 } }))
    lists.command = matching(this.need.commands, text, c => shownAs(c).all).map(c => { const s = shownAs(c); return { kind: 'command', label: labels.command, name: s.name, side: s.note, key: c.keys, command: c } })
    const out: { r: Found; k: number; f: number }[] = []
    for (const [k, [part, , kind]] of KINDS.entries()) {
      if (!kind || this.part !== 'all' && this.part !== part) continue
      // Files, URLs and commands have been sifted already; how the name fits only decides about the order.
      const sifted = ['class', 'file', 'url', 'command'].includes(kind)
      const some = lists[kind].map(r => ({ r, k, f: text ? fits(kind === 'class' ? base(r.place!.path) : r.name, r.side, text) : 0 })).filter(x => sifted || x.f >= 0).map(x => ({ ...x, f: x.f < 0 ? 3 : x.f }))
      if (some.length > max) this.more = true
      out.push(...some.sort((a, b) => a.f - b.f).slice(0, max))
    }
    // The very name first, then names, then what only stands beside a name.
    const tier = (f: number) => f === 0 ? 0 : f < 3 ? 1 : 2
    return out.sort((a, b) => tier(a.f) - tier(b.f) || a.k - b.k || a.f - b.f).map(x => x.r)
  }
  private build() {
    if (!this.close) return
    // Keep the chosen row while more results arrive around it.
    const was = this.at > 0 ? this.rows[this.at] : undefined, typed = this.input.value
    this.rows = this.palette ? this.commandRows(typed.trim()) : this.searchRows(typed)
    const again = was ? this.rows.findIndex(r => r.kind === was.kind && r.name === was.name && r.side === was.side && r.place?.line === was.place?.line && r.place?.path === was.place?.path) : -1
    this.at = again >= 0 ? again : this.rows.length ? 0 : -1
    const button = (name: string, on: boolean, run: () => void) => h('button', { class: on ? 'part on' : 'part', 'aria-pressed': String(on), tabindex: '-1', onclick: run }, name)
    this.tabs.replaceChildren(...this.palette ? GROUPS.map(g => button(g, g === this.group, () => this.turnTo(g))) : KINDS.map(([p, name]) => button(name, p === this.part, () => this.turnTo(p))))
    const n = this.rows.length
    this.count.textContent = !n && this.waiting ? '찾는 중…' : `${n.toLocaleString()}개${this.more ? ' 이상' : ''}`
    this.wrong.textContent = this.message.split('\n')[0]!; this.wrong.title = this.message
    this.none.hidden = !!n || this.waiting
    this.none.textContent = this.palette ? this.group === '최근' && !typed.trim() ? '아직 쓴 명령이 없습니다. 명령을 실행하면 여기에 나옵니다.' : NONE
      : !this.roots.length && !['commands', 'sessions', 'tables'].includes(this.part) ? '폴더를 먼저 여세요.'
      : this.part === 'tables' && !this.need.tables?.().length ? 'Database 화면에서 DB에 연결하면 테이블을 찾습니다.' : this.part === 'sessions' && !this.need.sessions?.().length ? '열린 에이전트 세션이 없습니다.'
      : typed.trim() ? NONE : '이름의 일부를 입력하세요.'
    this.list.host.scrollTop = 0
    this.show()
  }
  private turnTo(p: string) { if (this.palette) this.group = p; else this.part = p as Part; this.at = -1; this.input.focus(); this.ask(0) }
  private show() {
    if (this.at >= 0) this.list.into(this.at)
    this.list.update()
  }
  private row(i: number) {
    const r = this.rows[i]!
    return h('div', { class: i === this.at ? 'hit on' : 'hit', role: 'option', 'aria-selected': String(i === this.at), title: r.place?.path }, h('span', { class: 'slabel' }, r.label), h('span', { class: 'name' }, r.name), h('span', { class: 'side' }, r.side), h('span', { class: 'keys' }, r.key))
  }
  private press(e: KeyboardEvent) {
    if (e.isComposing) return // Enter that only ends a Korean syllable
    const move = { ArrowDown: 1, ArrowUp: -1, PageDown: this.list.page, PageUp: -this.list.page }[e.key]
    if (move) { e.preventDefault(); this.move(move) }
    else if (e.key === 'Enter') { e.preventDefault(); if (this.waiting && this.at <= 0) this.enter = true; else this.take() }
    else if (e.key === 'Tab') {
      e.preventDefault()
      const all = this.palette ? GROUPS : KINDS.map(k => k[0]), i = all.indexOf(this.palette ? this.group : this.part)
      this.turnTo(all[(i + (e.shiftKey ? all.length - 1 : 1)) % all.length]!)
    }
  }
  private move(by: number) {
    const n = this.rows.length, to = this.at + by
    if (!n) return
    this.at = Math.abs(by) === 1 ? (to + n) % n : Math.max(0, Math.min(n - 1, to))
    this.show()
  }
  private take() {
    const r = this.rows[this.at]
    if (!r) { this.enter = false; return }
    this.hide()
    if (r.command) this.start(r.command)
    else if (r.open) void (async () => { try { await r.open!() } catch (e) { tell(errorText(e)) } })()
    else if (r.place) this.need.go(r.place)
  }
  private start(c: Command) {
    this.mine = [c.id, ...this.mine.filter(id => id !== c.id)].slice(0, 20)
    if (this.need.run) this.need.run(c); else void (async () => { try { await c.run() } catch (e) { tell(errorText(e)) } })()
  }
}
