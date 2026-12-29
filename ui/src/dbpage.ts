import { josa } from './josa'
import './find.css'
import './dbpage.css'
import { closeCompletion } from '@codemirror/autocomplete'
import type { EditorView } from '@codemirror/view'
import { h, LongList } from './dom'
import { databaseIcon, icon, placeIcon, resumeIcon, tinted } from './icons'
import { askText, openLayer } from './layers'
import { mapperEdit, mapperId } from './mapperedit'
import { base } from './paths'
import { dots, popup } from './popup'
import { Rpc } from './rpc'
import { looks, reshapes, statementAt } from './sqltext'
import type { Ask } from './tools'
import { errorText, type Host } from './types'

export interface Table { schema: string; name: string; view: boolean; note: string }
export interface Column { name: string; type: string; jdbc: number; size: number; scale: number; must: boolean; key: boolean; note: string }
export interface Result { table: boolean; columns: { name: string; type: string; number: boolean }[]; rows: (string | null)[][]; more: boolean; updated: number; ms: number }
export interface DbSaved { url: string; user: string; jar: string; name?: string }
export interface DbNeeds {
  host: Pick<Host, 'db'>
  root(): string
  maven(): string
  saved(): DbSaved[]
  keep(all: DbSaved[]): void
  /** `jdbc:` addresses written in the project. */
  hints(): Promise<string[]>
  sql(parent: HTMLElement, text: string, names: () => string[], run: () => void): Promise<EditorView>
  /** Shows a text with colours. */
  show?(parent: HTMLElement, name: string, text: string): Promise<EditorView>
  pickFile(title: string, ext: string): Promise<string>
  ask(title: string, text: string, yes: string): Promise<boolean>
  tell(text: string): void
  /** Code for a table; `all` are the tables to choose from. */
  crud?(table: Table, ask: Ask, all: Table[]): void
  /** The mapper files, and a change in one of them: it is opened in the editor with the text put in, not yet saved. */
  mapper?: { files(): Promise<string[]>; read(path: string): Promise<string>; insert(path: string, at: number, text: string, line: number): Promise<unknown> }
}
const MAX = 1000
type Row = { kind: 'db'; s: DbSaved } | { kind: 'folder'; views: boolean } | { kind: 'table'; t: Table } | { kind: 'column'; t: Table; c: Column } | { kind: 'say'; text: string }
/** An address may carry a password of its own; that one is not kept. */
export const carriesSecret = (url: string) => /password|pwd/i.test(url) || /\/\/[^/@]*:[^/@]*@|:[^:/@]+\/[^@]+@/.test(url)
export const typeText = (c: Pick<Column, 'type' | 'size' | 'scale'>) => c.type + (/char|num|dec/i.test(c.type) && !c.type.includes('(') ? `(${c.size}${c.scale > 0 ? ',' + c.scale : ''})` : '')
const nameOf = (s: DbSaved) => s.name || `${s.user ? s.user + ' · ' : ''}${s.url.replace(/^jdbc:/, '').replace(/\?.*$/, '')}`
const sameDb = (a: DbSaved | null, b: DbSaved) => !!a && a.url === b.url && a.user === b.user

/** Connections and tables on the left, SQL above, its rows below. One connection at a time: each one is a program of its own. */
export class DbPage {
  private rpc: Rpc | null = null
  connected = ''
  private current: DbSaved | null = null
  private tables: Table[] = []
  private columns = new Map<string, Column[]>()
  private opened = new Set<string>()
  private shut = new Set<string>()
  private chosen: Table | null = null
  /** A table asked for before there was a connection. */
  private wanted = ''
  private result: Result | null = null
  private widths: number[] = []
  private cell: [number, number] | null = null
  private view: EditorView | null = null
  private made: Promise<EditorView | null>
  private gone = false
  private busy = false
  private tab: 'rows' | 'ddl' = 'rows'
  private ddlView: EditorView | null = null
  private ddlTurn = 0

  private filter = h('input', { type: 'text', placeholder: '테이블 찾기', 'aria-label': '테이블 찾기', spellcheck: 'false', oninput: () => this.draw() })
  private sift = h('label', { class: 'sift', hidden: true }, icon('search', 14), this.filter)
  private tree = h('div', { class: 'requests', role: 'tree', 'aria-label': 'DB 연결과 테이블' })
  private rows: Row[] = []
  private at = -1
  private list = new LongList(this.tree, 26, () => this.rows.length, i => this.row(i))
  private addButton = h('button', { class: 'button', onclick: () => this.login() }, icon('plus', 14), '연결 추가')
  private refreshButton = h('button', { class: 'button', disabled: true, title: '테이블 목록을 다시 읽기', onclick: () => void this.refresh() }, icon('refresh', 14), '새로 고침')
  private crudButton = h('button', { class: 'button main wide', disabled: true, onclick: () => { const rpc = this.rpc; if (rpc && this.chosen) this.need.crud?.(this.chosen, (m, p) => rpc.ask(m, p), this.tables.filter(t => !t.view)) } }, '이 테이블로 코드 만들기')
  private runButton = h('button', { class: 'button main', title: '커서가 있는 문장이나 고른 부분을 실행 (Ctrl+Enter)', onclick: () => void this.run() })
  private planButton = h('button', { class: 'button', title: '커서가 있는 문장을 실행하지 않고 어떻게 읽을지 보기', onclick: () => void this.run('plan') }, '실행 계획')
  private info = h('span', { class: 'side dbinfo', role: 'status' }, '')
  private editor = h('div', { class: 'dbsql' })
  private head = h('div', { class: 'ghead' })
  private grid = h('div', { class: 'grid', tabindex: '0', 'aria-label': '결과' }, this.head)
  private ddl = h('div', { class: 'dbddl', hidden: true })
  private none = h('p', { class: 'cnone' }, '왼쪽에서 DB에 연결하면 SQL을 실행할 수 있습니다.')
  private tabs = h('div', { class: 'vtabs', role: 'tablist', 'aria-label': '결과' })
  private lines = new LongList(this.grid, 34, () => this.result?.rows.length ?? 0, i => this.line(i))
  readonly el: HTMLElement

  constructor(private need: DbNeeds) {
    this.el = h('div', { class: 'page cards dbpage' },
      h('section', { class: 'panel dbleft', 'aria-label': 'Data Source Explorer' }, h('div', { class: 'phead' }, databaseIcon(), h('span', { class: 'name' }, 'Data Source Explorer'), h('span', { class: 'gap' }), dots('Data Source Explorer 메뉴', () => [{ text: '연결 추가…', value: () => this.addButton.click() }, { text: '새로 고침', off: this.refreshButton.disabled, value: () => this.refreshButton.click() }])), h('div', { class: 'cbar' }, this.addButton, this.refreshButton), this.sift, this.tree, need.crud ? h('div', { class: 'dbfoot' }, this.crudButton) : null),
      h('div', { class: 'cardcol' },
        h('section', { class: 'panel dbtop', 'aria-label': 'SQL' }, h('div', { class: 'phead' }, databaseIcon(), h('span', { class: 'name' }, 'SQL'), h('span', { class: 'gap' }), dots('SQL 메뉴', () => [{ text: '실행', off: this.runButton.disabled, value: () => this.runButton.click() }, { text: '실행 계획', off: this.planButton.disabled, value: () => this.planButton.click() }])), h('div', { class: 'cbar dbbar' }, this.runButton, this.planButton, need.mapper ? h('button', { class: 'button', title: '커서가 있는 문장을 매퍼 XML에 넣기', onclick: () => void this.toMapper().catch(e => this.need.tell(errorText(e))) }, '매퍼 XML로 보내기') : null, this.info), this.editor),
        h('section', { class: 'panel dbres', 'aria-label': '결과' }, h('div', { class: 'phead' }, this.tabs, h('span', { class: 'gap' }), dots('결과 메뉴', () => [{ text: '결과 복사', value: () => void this.copy() }])), this.none, this.grid, this.ddl)))
    this.idle()
    this.tree.addEventListener('click', e => {
      const target = e.target as Element, i = Number(target.closest<HTMLElement>('[data-i]')?.dataset.i ?? this.list.at(e)), r = this.rows[i]
      if (!r) return
      this.at = i
      if (r.kind === 'column') { this.insert(r.c.name); this.list.update(); return }
      if (r.kind === 'say') return
      if (target.closest('.rsend') && r.kind === 'db') { if (sameDb(this.current, r.s)) this.disconnect(); else void this.forget(r.s); return }
      if (r.kind === 'db') { if (sameDb(this.current, r.s)) this.fold('db'); else if (e.detail < 2) this.login(r.s); return }
      if (r.kind === 'folder') { this.fold(r.views ? 'views' : 'tables'); return }
      if (e.detail === 2) { this.choose(r.t); this.insert(`SELECT * FROM ${this.full(r.t)}`, true); return }
      if (e.detail < 2) { this.choose(r.t); void this.toggle(r.t) }
    })
    this.grid.addEventListener('click', e => { const c = (e.target as Element).closest<HTMLElement>('[data-c]'); if (c) { this.cell = [Number(c.dataset.r), Number(c.dataset.c)]; this.lines.update() } })
    this.grid.addEventListener('dblclick', () => { if (this.cell) { const v = this.result?.rows[this.cell[0]]?.[this.cell[1]]; if (v) this.need.tell(v) } })
    this.grid.addEventListener('keydown', e => {
      if (!this.cell || !this.result) return
      const d = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[e.key]
      if (d) { e.preventDefault(); this.cell = [Math.max(0, Math.min(this.result.rows.length - 1, this.cell[0] + d[0])), Math.max(0, Math.min(this.result.columns.length - 1, this.cell[1] + d[1]))]; this.lines.into(this.cell[0]); this.lines.update() }
      if (e.ctrlKey && e.code === 'KeyC') { e.preventDefault(); void navigator.clipboard.writeText(this.result.rows[this.cell[0]]?.[this.cell[1]] ?? '') }
    })
    this.made = need.sql(this.editor, '', () => [...this.tables.map(t => t.name), ...[...this.columns.values()].flat().map(c => c.name)], () => void this.run()).then(v => { if (this.gone) { v.destroy(); return null } return this.view = v }, e => { this.say(errorText(e), true); return null })
    this.draw()
    this.showTab('rows')
  }
  focus() { if (this.connected) void this.made.then(v => v?.focus()); else this.addButton.focus() }
  private say(text: string, bad = false) { this.info.className = bad ? 'side dbinfo red' : 'side dbinfo'; this.info.textContent = text.split('\n')[0]!; this.info.title = text }
  private idle() { this.busy = false; this.runButton.replaceChildren(resumeIcon(14), '실행') }

  // ---- what other screens ask for
  /** Adds a statement behind what is there, and runs it or shows its plan. */
  async put(sql: string, act: 'run' | 'plan' | ''): Promise<void> {
    const v = await this.made, text = sql.trim()
    if (!v || !text) return
    const old = v.state.doc.toString(), before = !old.trim() ? '' : old.replace(/\s*$/, '').replace(/([^;])$/, '$1;') + '\n\n', insert = before + text + (/;$/.test(text) ? '' : ';') + '\n'
    v.dispatch({ changes: { from: 0, to: old.length, insert }, selection: { anchor: before.length, head: before.length + text.length }, scrollIntoView: true, userEvent: 'input' })
    v.focus()
    if (!this.connected) { this.say('SQL을 넣었습니다. 왼쪽에서 DB에 연결한 뒤 실행하세요.'); return }
    if (act) await this.run(act)
  }
  /** Chooses a table by its name and opens it in the tree; without a connection as soon as there is one. */
  async pick(table: string): Promise<void> {
    const name = table.trim().replace(/^.*\./, '').replace(/["`]/g, '').toLowerCase()
    if (!this.connected || !this.loaded) { this.wanted = name; if (!this.connected) this.say(`DB에 연결하면 ${table} 테이블을 보여 줍니다. 왼쪽에서 연결하세요.`); return }
    this.wanted = ''
    const t = this.tables.find(t => t.name.toLowerCase() === name)
    if (!t) { this.say(`연결한 DB에 ${table} 테이블이 없습니다.`, true); return }
    this.filter.value = ''
    this.shut.delete('db'); this.shut.delete(t.view ? 'views' : 'tables')
    this.choose(t)
    try { await this.cols(t); this.opened.add(this.id(t)) } catch (e) { this.need.tell(errorText(e)) }
    this.draw()
    const i = this.rows.findIndex(r => r.kind === 'table' && r.t === t)
    if (i >= 0) { this.at = i; this.list.into(Math.min(this.rows.length - 1, i + (this.columns.get(this.id(t))?.length ?? 0))); this.list.into(i); this.list.update() }
  }
  /** The tables of the connection, for the search. */
  names() { const db = this.current && nameOf(this.current); return this.tables.map(t => ({ name: t.name, side: [t.note, db].filter(Boolean).join(' · '), open: () => this.pick(t.name) })) }

  // ---- connections
  /** A connection of the list; asks for the password unless it is the one in use. */
  open(s: DbSaved) { if (!sameDb(this.current, s)) this.login(s) }
  private login(s?: DbSaved) {
    let jars: string[] = [], rpc: Rpc | null = null, closed = false
    const field = (label: string, more = {}) => h('input', { type: 'text', class: 'field', 'aria-label': label, spellcheck: 'false', autocomplete: 'off', ...more })
    const title = field('이름', { placeholder: '비워 두면 주소로 보입니다' }), url = field('주소', { list: 'db-urls', placeholder: 'jdbc:oracle:thin:@서버:1521:SID', onchange: () => guess() }), user = field('사용자'), password = field('비밀번호', { type: 'password', autocomplete: 'new-password' })
    const urls = h('datalist', { id: 'db-urls' }), jar = h('select', { class: 'field', 'aria-label': '드라이버' }), wrong = h('div', { class: 'red wrong', role: 'alert' })
    const drawJars = (now = jar.value) => { jar.replaceChildren(...jars.length ? jars.map(j => h('option', { value: j }, base(j))) : [h('option', { value: '' }, '찾은 드라이버가 없습니다. 파일을 고르세요.')]); if (jars.includes(now)) jar.value = now }
    const addJar = (p: string) => { if (!p) return; if (!jars.includes(p)) jars.unshift(p); drawJars(p) }
    const guess = () => {
      const kind = /^jdbc:(?:log4jdbc:)?(\w+)/i.exec(url.value)?.[1]?.toLowerCase() ?? '', names: Record<string, RegExp> = { oracle: /ojdbc/i, sqlserver: /mssql|sqljdbc/i, db2: /db2|jcc/i, mysql: /mysql/i, mariadb: /maria/i }
      const hit = kind && jars.find(j => (names[kind] ?? new RegExp(kind, 'i')).test(base(j)))
      if (hit) jar.value = hit
    }
    const read = (): DbSaved | null => {
      const name = title.value.trim(), d = { url: url.value.trim().replace(/^jdbc:log4jdbc:/i, 'jdbc:'), user: user.value.trim(), jar: jar.value, ...name && { name } }
      wrong.textContent = !/^jdbc:/i.test(d.url) ? '주소는 jdbc: 로 시작해야 합니다.' : !d.jar ? '드라이버를 고르세요.' : ''
      return wrong.textContent ? null : d
    }
    const keep = (d: DbSaved) => { if (!carriesSecret(d.url)) this.need.keep([d, ...this.need.saved().filter(o => !sameDb(o, d) && !(s && sameDb(o, s)))].slice(0, 10)) }
    const stop = () => { rpc?.stop(); rpc = null; go.textContent = '연결' }
    const end = () => { closed = true; stop(); close() }
    const connect = async () => {
      if (rpc) { stop(); wrong.textContent = '취소했습니다.'; return }
      const d = read()
      if (!d) return
      const mine = rpc = new Rpc()
      go.textContent = '연결 취소'
      try {
        mine.ended = why => { if (rpc === mine) { stop(); wrong.textContent = 'DB 연결 프로그램이 끝났습니다.' + (why ? '\n' + why.slice(-400) : '') } }
        await mine.open((hear, over) => this.need.host.db.start(hear, over))
        const got = await mine.ask<{ product: string }>('connect', { jars: [d.jar], url: d.url, user: d.user, password: password.value })
        if (rpc !== mine) { mine.stop(); return }
        password.value = ''
        keep(d)
        rpc = null // it belongs to the page now
        end()
        await this.take(mine, d, got.product)
      } catch (e) { if (rpc === mine) { stop(); wrong.textContent = errorText(e) } }
    }
    const go = h('button', { type: 'button', class: 'button main', onclick: () => void connect() }, '연결')
    const save = h('button', { type: 'button', class: 'button', title: '연결하지 않고 목록에만 넣기', onclick: () => { const d = read(); if (!d) return; if (carriesSecret(d.url)) { wrong.textContent = '주소에 비밀번호가 들어 있어 저장하지 않습니다. 주소에서 빼고, 연결할 때 비밀번호 칸에 적으세요.'; return } keep(d); end(); this.draw() } }, '저장만')
    const box = h('div', { class: 'shade center' }, h('form', { class: 'dialog wide dblogin', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'DB 연결', onsubmit: (e: Event) => e.preventDefault(), onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.isComposing && e.target instanceof HTMLInputElement) { e.preventDefault(); void connect() } } }, h('h2', null, s ? nameOf(s) : 'DB 연결 추가'),
      h('label', null, '이름 (선택)', title), h('label', null, '주소', url), urls, h('div', { class: 'two' }, h('label', null, '사용자', user), h('label', null, '비밀번호 (저장하지 않습니다)', password)),
      h('label', null, '드라이버', h('div', { class: 'two' }, jar, h('button', { type: 'button', class: 'button', onclick: async () => { try { addJar(await this.need.pickFile('JDBC 드라이버 고르기', 'jar')) } catch (e) { wrong.textContent = errorText(e) } } }, '파일 고르기'))), wrong, h('div', { class: 'buttons' }, go, save, h('button', { type: 'button', class: 'button', onclick: () => end() }, '취소'))))
    const close = openLayer(box, end)
    if (s) { title.value = s.name ?? ''; url.value = s.url; user.value = s.user; addJar(s.jar); password.focus() } else { drawJars(); url.focus() }
    void (async () => {
      try {
        const found = this.need.root() ? await this.need.host.db.drivers(this.need.root(), this.need.maven()) : []
        const now = jar.value
        jars = [...new Set([...jars, ...found, ...this.need.saved().map(x => x.jar).filter(Boolean)])]
        drawJars(now)
        if (!now) guess()
        const hints = await this.need.hints()
        if (closed) return
        urls.replaceChildren(...[...new Set([...this.need.saved().map(x => x.url), ...hints])].map(value => h('option', { value })))
        if (!s && !url.value && hints[0]) { url.value = hints[0]; guess() }
      } catch (e) { if (!closed) wrong.textContent = errorText(e) }
    })()
  }
  private loaded = false
  /** Takes over a connection that stands; the one before ends. */
  private async take(rpc: Rpc, s: DbSaved, product: string) {
    const wanted = this.wanted
    this.disconnect()
    this.wanted = wanted
    this.rpc = rpc; this.current = s; this.connected = product
    rpc.ended = why => { if (this.rpc === rpc) { this.disconnect(); this.say('DB 연결 프로그램이 끝났습니다.' + (why ? '\n' + why.slice(-400) : ''), true) } }
    this.none.textContent = 'SQL을 실행하면 결과가 여기에 나옵니다.'
    await this.refresh()
    if (this.rpc !== rpc) return
    if (this.wanted) await this.pick(this.wanted); else this.focus()
  }
  private async refresh() {
    const rpc = this.rpc
    if (!rpc) return
    this.say('테이블을 읽는 중…')
    this.refreshButton.disabled = true
    try {
      const tables = await rpc.ask<Table[]>('tables', { text: '' })
      if (this.rpc !== rpc) return
      this.tables = tables
      this.loaded = true
      this.columns.clear()
      const was = this.chosen
      this.chosen = tables.find(t => was && this.id(t) === this.id(was)) ?? null
      // What was open stays open, with its columns read anew.
      for (const t of tables) if (this.opened.has(this.id(t))) await this.cols(t)
      if (this.rpc !== rpc) return
      this.say(`${this.connected} · 실행: Ctrl+Enter`)
      if (this.tab === 'ddl') void this.drawDdl()
    } catch (e) { if (this.rpc === rpc) this.say(errorText(e), true) }
    this.draw()
  }
  disconnect() {
    const r = this.rpc
    this.rpc = null; this.connected = ''; this.current = null; this.loaded = false; this.wanted = ''
    this.tables = []; this.columns.clear(); this.opened.clear(); this.shut.clear(); this.chosen = null; this.result = null; this.cell = null
    r?.stop()
    this.idle()
    this.say('')
    this.none.textContent = '왼쪽에서 DB에 연결하면 SQL을 실행할 수 있습니다.'
    this.drawResult()
    if (this.tab === 'ddl') void this.drawDdl()
    this.draw()
  }
  private async forget(s: DbSaved) { if (await this.need.ask('연결을 목록에서 뺄까요?', `${nameOf(s)}\n\nDB의 내용은 그대로입니다.`, '빼기')) { this.need.keep(this.need.saved().filter(o => !sameDb(o, s))); this.draw() } }

  // ---- tree
  private id(t: Table) { return t.schema + '.' + t.name }
  private get many() { return new Set(this.tables.map(t => t.schema)).size > 1 }
  private full(t: Table) { const q = (s: string) => /^[A-Za-z_가-힣][\w$#가-힣]*$/.test(s) ? s : `"${s}"`; return this.many && t.schema ? `${q(t.schema)}.${q(t.name)}` : q(t.name) }
  private fold(id: string) { if (!this.shut.delete(id)) this.shut.add(id); this.draw() }
  private choose(t: Table) { this.chosen = t; if (this.tab === 'ddl') void this.drawDdl(); this.draw() }
  private draw() {
    const w = this.filter.value.trim().toLowerCase(), rows: Row[] = [], saved = this.need.saved(), all = this.current && !saved.some(s => sameDb(this.current, s)) ? [this.current, ...saved] : saved
    for (const s of all) {
      rows.push({ kind: 'db', s })
      if (!sameDb(this.current, s) || this.shut.has('db')) continue
      for (const views of [false, true]) {
        rows.push({ kind: 'folder', views })
        if (this.shut.has(views ? 'views' : 'tables')) continue
        const some = this.tables.filter(t => t.view === views && (!w || (t.name + ' ' + t.note).toLowerCase().includes(w)))
        for (const t of some) { rows.push({ kind: 'table', t }); if (this.opened.has(this.id(t))) rows.push(...(this.columns.get(this.id(t)) ?? []).map((c): Row => ({ kind: 'column', t, c }))) }
        if (!some.length && this.loaded) rows.push({ kind: 'say', text: w ? '맞는 것이 없습니다.' : views ? '뷰가 없습니다.' : '테이블이 없습니다.' })
      }
    }
    if (!all.length) rows.push({ kind: 'say', text: "'연결 추가'를 눌러 DB 주소를 넣으세요." })
    this.rows = rows
    this.at = Math.min(this.at, rows.length - 1)
    this.sift.hidden = !this.connected
    this.refreshButton.disabled = !this.connected
    this.crudButton.disabled = !this.chosen || this.chosen.view || !this.need.root()
    this.crudButton.title = !this.need.root() ? '코드를 넣을 폴더를 먼저 여세요.' : !this.chosen ? '위에서 테이블을 고르세요.' : this.chosen.view ? '뷰로는 만들 수 없습니다. 테이블을 고르세요.' : `${this.chosen.name}`
    this.list.update()
  }
  /** Names of tables and columns for an agent, never any rows. */
  async summary(most = 60) {
    if (!this.connected || !this.rpc) return ''
    const out: string[] = []
    for (const t of this.tables.slice(0, most)) out.push(`${this.full(t)}(${(await this.cols(t)).map(c => c.name).join(', ')})`)
    return out.join('\n') + (this.tables.length > most ? `\n외 ${this.tables.length - most}개` : '')
  }
  async cols(t: Table) {
    let c = this.columns.get(this.id(t))
    if (!c) { c = await this.rpc!.ask<Column[]>('columns', { schema: t.schema, table: t.name }); this.columns.set(this.id(t), c) }
    return c
  }
  private async toggle(t: Table) {
    if (this.opened.delete(this.id(t))) { this.draw(); return }
    try { await this.cols(t); this.opened.add(this.id(t)); this.draw() } catch (e) { if (this.rpc) this.need.tell(errorText(e)) }
  }
  private row(i: number) {
    const r = this.rows[i]!, twist = (open: boolean) => h('span', { class: open ? 'twist open' : 'twist' }, icon('chevron', 12)), line = (more: string, open: boolean | null, title: string, ...kids: Parameters<typeof h>[2][]) => h('div', { class: 'crow ' + more, role: 'treeitem', 'aria-expanded': open === null ? null : String(open), 'data-i': i, title }, open === null ? null : twist(open), ...kids)
    if (r.kind === 'say') return h('div', { class: 'crow d2 say' }, r.text)
    if (r.kind === 'db') {
      const on = sameDb(this.current, r.s), text = on ? '연결 끊기' : '목록에서 빼기'
      return line(on ? 'dbc live' : 'dbc', on && !this.shut.has('db'), `${r.s.url}${on ? '\n' + this.connected : '\n누르면 연결합니다.'}`, databaseIcon(), h('span', { class: 'name' }, nameOf(r.s)), h('span', { class: 'side path' }, on ? '연결됨' : ''), h('button', { class: 'rsend', tabindex: '-1', title: text, 'aria-label': text }, icon('close', 12)))
    }
    if (r.kind === 'folder') return line('d1', !this.shut.has(r.views ? 'views' : 'tables'), '', placeIcon('folder'), h('span', { class: 'name' }, r.views ? 'Views' : 'Tables'), h('span', { class: 'side path' }, String(this.tables.filter(t => t.view === r.views).length)))
    if (r.kind === 'column') return line('d4', null, `${r.c.name} ${typeText(r.c)}${r.c.note ? '\n' + r.c.note : ''}`, h('span', { class: 'dotmark fieldmark' }), h('span', { class: 'name' }, r.c.name), h('span', { class: 'side path' }, r.c.note), h('span', { class: 'side ctype' }, typeText(r.c) + (r.c.key ? ', 기본 키' : '')))
    return line(this.chosen === r.t ? 'dbt d2 on' : 'dbt d2', this.opened.has(this.id(r.t)), `${this.full(r.t)}${r.t.note ? '\n' + r.t.note : ''}\n두 번 누르면 조회 문장을 만듭니다.`, tableIcon(), h('span', { class: 'name' }, r.t.name), h('span', { class: 'side path' }, r.t.note || (this.many ? r.t.schema : '')))
  }

  // ---- SQL
  private insert(text: string, whole = false) {
    const v = this.view
    if (!v) return
    const { from, to } = v.state.selection.main, end = v.state.doc.length, before = whole && end && !/\n$/.test(v.state.doc.toString()) ? '\n' : ''
    const at = whole ? end : from, insert = before + text + (whole ? ';\n' : '')
    v.dispatch({ changes: { from: at, to: whole ? end : to, insert }, selection: { anchor: at + (whole ? before.length + text.length : insert.length) }, scrollIntoView: true, userEvent: 'input' })
    v.focus()
  }
  /** The statement with the cursor, or what is marked. */
  private statement() {
    const v = this.view
    if (!v) return ''
    const { from, to } = v.state.selection.main, text = v.state.doc.toString(), s = from !== to ? { from, to } : statementAt(text, from)
    const raw = s ? text.slice(s.from, s.to).trim() : ''
    return /end(\s+[\w$]+)?\s*;$/i.test(raw) ? raw : raw.replace(/;\s*$/, '')
  }
  async run(act: 'run' | 'plan' = 'run') {
    // Its list would lie over the statement while the result is read.
    if (this.view) closeCompletion(this.view)
    const rpc = this.rpc
    if (this.busy) { if (act === 'run') { rpc?.ask('cancel', {}).catch(e => this.need.tell(errorText(e))); this.say('멈추는 중…') } return }
    if (!rpc || !this.connected) { this.say('왼쪽에서 DB에 먼저 연결하세요.', true); return }
    const sql = this.statement(), plan = act === 'plan'
    if (!sql) { this.say('실행할 문장이 없습니다. SQL을 적고 커서를 그 문장에 두세요.'); return }
    if (!plan && !looks(sql) && !await this.need.ask('데이터나 구조를 바꾸는 문장입니다', `${sql.slice(0, 600)}\n\n${this.connected}\n바로 반영되며 되돌릴 수 없습니다. 실행할까요?`, '실행')) return
    if (this.busy || this.rpc !== rpc) return
    this.busy = true
    this.runButton.replaceChildren(icon('stop', 14), '멈추기')
    this.say(plan ? '실행 계획을 받는 중…' : '실행 중…')
    this.showTab('rows')
    try {
      const r = await rpc.ask<Result>(plan ? 'explain' : 'run', { sql, max: MAX })
      if (this.rpc !== rpc) return
      this.result = r
      const done = (plan ? '실행 계획입니다. SQL은 실행하지 않았습니다.' : r.table ? `${r.rows.length.toLocaleString()}행${r.more ? ' (더 있습니다. 여기까지만 보여 줍니다)' : ''}` : r.updated > 0 ? `${r.updated.toLocaleString()}행을 바꿨습니다.` : '실행했습니다.') + `   ${r.ms.toLocaleString()}ms`
      this.cell = null
      this.drawResult()
      if (!plan && reshapes(sql)) await this.refresh()
      if (this.rpc === rpc) this.say(done)
    } catch (e) { if (this.rpc === rpc) { this.say(errorText(e), true); this.result = null; this.drawResult(errorText(e)) } } finally { if (this.rpc === rpc) this.idle() }
  }
  private async toMapper() {
    const m = this.need.mapper!, sql = this.statement()
    if (!sql) { this.say('보낼 문장이 없습니다. SQL을 적고 커서를 그 문장에 두세요.'); return }
    const files = await m.files()
    if (!files.length) { this.need.tell('프로젝트에서 매퍼 XML을 찾지 못했습니다. <mapper> 파일을 먼저 만드세요.'); return }
    const path = files.length === 1 ? files[0]! : await popup('어느 매퍼에 넣을까요?', files.map(value => ({ text: base(value), side: base(value.replace(/[\\/][^\\/]*$/, '')), value })), { x: innerWidth / 2 - 220, y: 120 })
    if (!path) return
    const text = await m.read(path), wrong = (id: string) => { if (!/^[A-Za-z_][\w.-]*$/.test(id)) return '영문자로 시작하는 이름을 적으세요.'; try { mapperEdit(text, sql, id); return '' } catch (e) { return errorText(e) } }
    const id = await askText(`${base(path)}에 넣을 구문의 id`, mapperId(sql), '넣기', wrong)
    if (!id) return
    const e = mapperEdit(text, sql, id)
    await m.insert(path, e.at, e.insert, e.line)
  }

  // ---- results
  private showTab(tab: 'rows' | 'ddl') {
    this.tab = tab
    this.tabs.replaceChildren(...([['rows', '조회 결과'], ['ddl', '테이블 정의']] as const).map(([t, name]) => h('button', { class: t === tab ? 'vtab on' : 'vtab', role: 'tab', 'aria-selected': String(t === tab), onclick: () => this.showTab(t) }, t === 'rows' ? tableIcon() : icon('doc'), name)))
    this.ddl.hidden = tab !== 'ddl'
    this.drawNone()
    if (tab === 'ddl') void this.drawDdl(); else this.lines.update()
  }
  private drawNone() { const any = !!this.result?.table || !!this.head.firstChild; this.grid.hidden = this.tab !== 'rows' || !any; this.none.hidden = this.tab !== 'rows' || any }
  private async drawDdl() {
    const t = this.chosen, rpc = this.rpc, turn = ++this.ddlTurn
    this.ddlView?.destroy(); this.ddlView = null
    const say = (text: string, bad = false) => this.ddl.replaceChildren(h('p', { class: bad ? 'cnone red' : 'cnone' }, text))
    if (!t || !rpc) { say(rpc ? '왼쪽에서 테이블을 고르면 CREATE TABLE 문이 나옵니다.' : '왼쪽에서 DB에 연결하고 테이블을 고르세요.'); return }
    if (t.view) { say(`${josa(t.name, '은')} 뷰라서 CREATE TABLE 문이 없습니다.`); return }
    say('읽는 중…')
    try {
      const got = await rpc.ask<{ text: string; note: string }>('ddl', { schema: t.schema, table: t.name })
      if (turn !== this.ddlTurn) return
      const paper = h('div', { class: 'paper' })
      this.ddl.replaceChildren(h('p', { class: 'ddlnote' }, got.note), paper)
      if (!this.need.show) { paper.append(h('pre', { class: 'code' }, got.text)); return }
      const v = await this.need.show(paper, 'table.sql', got.text)
      if (turn === this.ddlTurn && !this.gone) this.ddlView = v; else v.destroy()
    } catch (e) { if (turn === this.ddlTurn) say(errorText(e), true) }
  }
  private drawResult(error = '') {
    const r = this.result
    this.widths = r ? r.columns.map((c, i) => Math.min(360, 36 + 8 * Math.max(wide(c.name), ...r.rows.slice(0, 100).map(x => wide((x[i] ?? 'NULL').slice(0, 60)))))) : []
    this.head.replaceChildren(...error ? [h('div', { class: 'red dberr' }, error)] : r?.table ? [...r.columns.map((c, i) => h('span', { style: this.space(i), title: c.type }, c.name))] : [])
    this.head.className = error ? '' : 'ghead'
    this.grid.style.setProperty('--w', this.widths.reduce((a, b) => a + b, 0) + 'px')
    this.grid.scrollTop = 0
    this.drawNone()
    this.lines.update()
  }
  /** Wide columns take more of the room that is left. */
  private space(c: number) { return `flex:${this.widths[c]} 0 ${this.widths[c]}px` }
  private line(i: number) {
    const r = this.result!
    return h('div', { class: (this.cell?.[0] ?? 0) === i ? 'gline first' : 'gline' }, ...r.rows[i]!.map((v, c) => h('span', { style: this.space(c), class: [v === null && 'null', r.columns[c]!.number && 'num', this.cell?.[0] === i && this.cell[1] === c && 'on'].filter(Boolean).join(' '), 'data-r': i, 'data-c': c, title: v === null ? '' : v.slice(0, 1000) }, v === null ? 'NULL' : v.slice(0, 300).replace(/\s+/g, ' '))))
  }
  private async copy() {
    const r = this.result
    if (!r?.table) { this.need.tell('복사할 결과가 없습니다.'); return }
    const cell = (s: string | null) => s === null ? '' : /[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
    try { await navigator.clipboard.writeText([r.columns.map(c => c.name), ...r.rows].map(l => l.map(cell).join('\t')).join('\n')); this.need.tell(`${r.rows.length.toLocaleString()}행을 복사했습니다. 엑셀에 붙여 넣을 수 있습니다.`) } catch (e) { this.need.tell(errorText(e)) }
  }
  dispose() { this.gone = true; this.ddlTurn++; this.disconnect(); this.ddlView?.destroy(); this.view?.destroy(); this.view = null }
}
const tableIcon = () => tinted('sheet', '#C07A14')
/** Korean letters take two places. */
const wide = (s: string) => [...s].reduce((n, c) => n + (c > '\u1100' ? 1.7 : 1), 0)
