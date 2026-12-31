import { josa } from '../josa'
import { h, LongList } from '../dom'
import { fileIcon, folderIcon, icon } from '../icons'
import { OLD, Latest } from '../latest'
import { askText } from '../layers'
import { base, below, folder, inside, key, same } from '../paths'
import { type Item, popup } from '../popup'
import { type Change, errorText, type Sides } from '../types'
import type { Logged, Panes, Past, Ran, Revision } from './host'
import { fullPath, type Model, type State, type Way, wayNames } from './model'
import { button, dots, few, savedFirst, sure } from './parts'
import { exact, filled, sizeOf, stamp, statusOf, unpatch, when, wrongBranch } from './text'

interface Dir { dir: string; name: string; deep: number; files: Change[] }
/** `still`: only the server has it so far. `both`: changed here and there. */
interface Changed { change: Change; still?: boolean; both?: Change; deep?: number }
type Row = { head: string } | Dir | Changed | { past: string; n: number }
type Old = { commit: Logged; id: string } | { rev: Revision; id: string } | { past: Past; id: string } | { change: Change; of: Old; id: string } | { say: string; id: string }
const PAGE = 100
/** What Synchronize of Eclipse can be narrowed to. */
type Mode = 'in' | 'out' | 'all' | 'clash'
const isDir = (r: Row): r is Dir => 'dir' in r
const kindNames: Record<string, string> = { added: '추가한 파일', modified: '바뀐 파일', deleted: '지운 파일', renamed: '이름을 바꾼 파일', conflict: '충돌, 해결 필요', untracked: '새 파일, 커밋할 때 Add', dropped: '추적에서 뺀 파일, 디스크에는 남음' }
const columns: Record<Way, string[]> = { git: ['메시지', '브랜치', '작성자', '시점'], svn: ['Revision', 'Date', 'Changes', 'Author', 'Comment'], cmd: ['번호', '메시지', '작성자', '시점'], none: ['저장 시각', '파일', '크기'] }
/** Another repository inside of this one; Git gives it a slash at the end. */
const nested = (c: Change) => c.kind === 'untracked' && c.path.endsWith('/')
const listed = (files: Change[]) => files.flatMap(f => f.old ? [f.path, f.old] : [f.path])

/** What a person did in one project; kept while other projects are looked at. */
class Desk {
  message = ''
  /** new files that go into the commit */
  into = new Set<string>()
  /** the file or commit on screen */
  picked = ''
  past: Past[] = []
  ticked = new Set<string>()
  log: (Logged | Revision)[] = []
  more = false
  /** what stands instead of a history that was not asked for */
  logSays = ''
  files = new Map<string, Change[]>()
  /** of this project alone: a question of another one must not make an answer old */
  logging = new Latest()
  incoming: Change[] | null = null
  mode: Mode = 'all'
  /** folders of the tree that are shut */
  shut = new Set<string>()
  /** the file or folder whose history is shown, by its path in `changes`; "" is the project */
  of = ''
  asked = false
  /** the tool the history belongs to */
  way: Way | '' = ''
  said = ''
  bad = false
}

/** Two texts beside each other. */
const sidesIcon = () => { const i = icon('panel'); i.firstElementChild!.setAttribute('d', 'M2.500 3h11v10h-11zM8 3v10'); return i }
const drawn = (d: string) => { const i = icon('panel', 15); i.firstElementChild!.setAttribute('d', d); return i }
const arrows: Record<Mode, [string, string]> = { in: ['Incoming Mode: 저장소에서 받을 것만', 'M13.500 8h-10M7.500 4 3.500 8l4 4'], out: ['Outgoing Mode: 내가 바꾼 것만', 'M2.500 8h10M8.500 4l4 4-4 4'], all: ['Incoming/Outgoing Mode: 모두', 'M3 5.500h10M10 2.500l3 3-3 3M13 10.500H3M6 7.500l-3 3 3 3'], clash: ['Conflicts Mode: 양쪽에서 바뀐 것만', 'M8 2.200 14.200 13H1.800zM8 6.200v3.300M8 11.300v.2'] }
/** Projects at the top, changes on the left, the comparison and the history on the right. */
export class View {
  root = ''
  private desks = new Map<string, Desk>()
  private rows: Row[] = []
  private olds: Old[] = []
  private at = -1
  private oldAt = -1
  private working = ''
  private workRoot = ''
  private looking = new Latest()
  private outOf: string[] = []
  private outSet = new Set<string>()
  private shown: { destroy(): void } | null = null
  private file = ''
  /** what the comparison shows now: looking again must not move it when nothing changed */
  private seenNow = ''
  private bar = h('div', { class: 'panel vc-projects', role: 'tablist', 'aria-label': '프로젝트' })
  private tool = h('div', { class: 'vc-tool-line' })
  private acts = h('div', { class: 'vc-acts' })
  private note = h('div', { class: 'vc-info', role: 'status' })
  private box = h('div', { class: 'vc-files', role: 'listbox', tabindex: '0', 'aria-label': '바뀐 파일' })
  private list = new LongList(this.box, 46, () => this.rows.length, i => this.row(i))
  private title = h('h3', null)
  private message = h('textarea', { rows: '3', 'aria-label': 'Commit Message', spellcheck: 'false', oninput: () => { this.desk.message = this.message.value; this.unsaved.add(this.root); clearTimeout(this.saving); this.saving = setTimeout(() => this.flush(), 600); this.drawFoot() }, onkeydown: (e: KeyboardEvent) => { if (e.ctrlKey && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if (!this.commitButton.disabled) this.commit(false) } } })
  private commitButton = button('Commit', () => this.commit(false), { main: true, title: '고른 파일만 커밋 (Ctrl+Enter)' })
  private pushButton = button('Commit and Push…', () => this.commit(true), { title: '고른 파일을 커밋한 뒤 원격으로 올리기' })
  private line = h('p', { class: 'vc-line' })
  private foot = h('div', { class: 'vc-foot' }, this.title, this.message, this.line, h('div', { class: 'vc-acts' }, this.commitButton, this.pushButton))
  private lone = h('div', { class: 'vc-foot vc-lone' })
  private leftSide = h('span', null); private rightSide = h('span', null)
  private compareTool = h('span', null)
  private says = h('div', { class: 'banner', hidden: true })
  private body = h('div', { class: 'vc-diff' })
  private heads = h('div', { class: 'vc-tr vc-th' })
  private logBox = h('div', { class: 'vc-table', role: 'listbox', tabindex: '0', 'aria-label': 'History' })
  private logList = new LongList(this.logBox, 34, () => this.olds.length, i => this.oldRow(i))
  private modes = h('div', { class: 'vc-modes', role: 'toolbar', 'aria-label': 'Synchronize' })
  private histName = h('span', { class: 'side vc-of' })
  private histAll = button('프로젝트 전체 이력', () => void this.historyOf(''), { title: '이 프로젝트의 모든 이력 보기' })
  readonly el = h('div', { class: 'vc-git' }, this.bar, h('div', { class: 'vc-row' },
    h('section', { class: 'panel vc-left', 'aria-label': 'Synchronize' }, h('div', { class: 'phead' }, icon('branch'), h('span', { class: 'name vc-h' }, 'Synchronize'), h('span', { class: 'gap' }), this.modes, dots('Synchronize 메뉴', () => this.leftMenu())), this.tool, this.acts, this.note, this.box, this.foot, this.lone),
    h('div', { class: 'vc-right' },
      h('section', { class: 'panel vc-compare', 'aria-label': '비교' }, h('div', { class: 'phead' }, sidesIcon(), h('span', { class: 'name vc-h' }, '비교'), h('span', { class: 'gap' }), this.compareTool, dots('비교 메뉴', () => [{ text: this.file ? `${base(this.file)} 열기` : '파일 열기', value: () => this.model.need.open(this.file), off: !this.file }])), h('div', { class: 'vc-sides' }, this.leftSide, this.rightSide), this.says, this.body),
      h('section', { class: 'panel vc-below', 'aria-label': 'History' }, h('div', { class: 'phead' }, icon('refresh'), h('span', { class: 'name vc-h' }, 'History'), this.histName, h('span', { class: 'gap' }), this.histAll, h('button', { class: 'tool small', title: '이력 불러오기 / 새로 고침', 'aria-label': '이력 새로 고침', onclick: () => void this.history(true) }, icon('refresh', 15))), this.heads, this.logBox))))

  constructor(readonly model: Model, private loadPanes: () => Promise<Panes>, private go: { share(): void; merge(path?: string): void }) {
    this.box.addEventListener('click', e => {
      const i = this.list.at(e), r = this.rows[i]
      if (!r || 'head' in r) return
      if ((e.target as Element).closest('.tick') && !('change' in r && r.still)) { void this.toggle(r); return }
      this.at = i
      if (isDir(r)) { if ((e.target as Element).closest('.twist') || e.detail === 2) this.fold(r); else this.list.update(); return }
      if (e.detail === 2 && 'change' in r) { if (r.change.kind !== 'deleted') model.need.open(this.full(r.change)); return }
      this.pick(r)
    })
    this.box.addEventListener('contextmenu', e => {
      const i = this.list.at(e), r = this.rows[i]
      e.preventDefault()
      if (!r || 'head' in r || 'past' in r) return
      this.at = i; this.list.update()
      void popup(isDir(r) ? r.name : base(r.change.path), this.rowMenu(r), { x: e.clientX, y: e.clientY }).then(f => f?.())
    })
    this.box.addEventListener('keydown', e => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], r = this.rows[this.at]
      if (step) { e.preventDefault(); let i = this.at + step; while (this.rows[i] && 'head' in this.rows[i]!) i += step; if (this.rows[i]) { this.at = i; this.list.into(i); this.list.update() } }
      else if (r && isDir(r) && (e.key === 'Enter' || e.key === (this.desk.shut.has(r.dir) ? 'ArrowRight' : 'ArrowLeft'))) { e.preventDefault(); this.fold(r) }
      else if (e.key === 'Enter' && r && !('head' in r)) { e.preventDefault(); this.pick(r) }
      else if (e.key === ' ' && r && !('head' in r) && !('change' in r && r.still)) { e.preventDefault(); void this.toggle(r) }
    })
    this.logBox.addEventListener('click', e => { const i = this.logList.at(e); if (this.olds[i]) { this.oldAt = i; void this.pickOld(this.olds[i]!) } })
    this.logBox.addEventListener('keydown', e => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], r = this.olds[this.oldAt]
      if (step) { e.preventDefault(); this.oldAt = Math.max(0, Math.min(this.olds.length - 1, this.oldAt + step)); this.logList.into(this.oldAt); this.logList.update() }
      else if (e.key === 'Enter' && r) { e.preventDefault(); void this.pickOld(r) }
    })
  }
  private get desk() { const k = key(this.root); let d = this.desks.get(k); if (!d) { this.desks.set(k, d = new Desk()); d.message = this.model.project(this.root).message ?? '' } return d }
  private saving: ReturnType<typeof setTimeout> | undefined
  /** projects whose message is not yet kept */
  private unsaved = new Set<string>()
  /** Keeps the messages that were begun, so that they are there after the next start. */
  flush() {
    clearTimeout(this.saving)
    for (const r of this.unsaved) { const d = this.desks.get(key(r)); if (d && d.message !== (this.model.project(r).message ?? '')) this.model.keep(r, { message: d.message || undefined }) }
    this.unsaved.clear()
  }
  /** The message went into a commit. What was typed since then belongs to the next one. */
  private sent(root: string, desk: Desk, text: string) {
    if (desk.message.trim() !== text) return
    desk.message = ''; if (same(root, this.root)) this.message.value = ''
    this.unsaved.add(root); this.flush()
  }
  private get state(): State | undefined { return this.model.of(this.root) }
  private get way(): Way { return this.state?.way ?? 'none' }
  private full(c: Change) { return fullPath(this.state?.top ?? this.root, c.path) }

  /** Brings a project to the screen, and a file of it when one is named. */
  async open(root: string, path = '') {
    if (!same(root, this.root)) { this.flush(); this.root = root; this.at = this.oldAt = -1; this.box.scrollTop = this.logBox.scrollTop = 0; this.blank(); this.message.value = this.desk.message }
    this.draw()
    await this.refresh(path)
  }
  /** Reads the changes anew. For a tool behind commands nothing runs. */
  async refresh(path = '') {
    const root = this.root
    if (!root) { this.draw(); return }
    const state = await this.model.look(root), desk = this.desk
    if (!same(root, this.root)) return
    if (state.way === 'none') try { const past = await this.model.need.vcs.past(root); if (!same(root, this.root)) return; desk.past = past } catch (e) { this.say(errorText(e), true) }
    const there = new Set(state.changes.map(c => c.path))
    desk.into = new Set([...desk.into].filter(p => there.has(p)))
    // The conflict that was spoken of is gone.
    if (!this.working && !state.error && !state.busy && /충돌한 파일이 있습니다|충돌이 남아 있습니다/.test(desk.said) && !state.changes.some(c => c.kind === 'conflict')) desk.said = ''
    this.draw()
    void this.history(false)
    // A branch may have been made outside.
    if (state.way === 'git' && !state.error && this.otherFor === state.root + '\n' + state.branch) void this.findOther(state)
    const want = path ? state.changes.find(c => same(this.full(c), path)) : state.changes.find(c => c.path === desk.picked) ?? (this.file ? undefined : state.changes[0])
    if (want && state.way !== 'cmd') { this.at = this.rows.findIndex(r => 'change' in r && r.change === want); if (this.at >= 0) this.list.into(this.at); this.list.update(); await this.compare(want) }
    else if (!want && desk.picked && !this.olds.some(o => o.id === desk.picked)) { desk.picked = ''; this.blank() }
  }
  say(text: string, bad = false) { this.desk.said = text; this.desk.bad = bad; this.drawNote() }

  // ---- What is chosen ----
  private inside(c: Change) { return c.kind !== 'conflict' && (c.kind === 'untracked' ? this.desk.into.has(c.path) : !this.outs.has(c.path)) }
  private get outs() { const { out } = this.model.project(this.root); if (this.outOf !== out) { this.outOf = out; this.outSet = new Set(out) } return this.outSet }
  private get chosen() { return (this.state?.changes ?? []).filter(c => this.inside(c)) }
  private put(files: Change[], on: boolean) {
    const out = new Set(this.model.project(this.root).out)
    for (const c of files) if (c.kind === 'untracked') { if (on) this.desk.into.add(c.path); else this.desk.into.delete(c.path) } else if (on) out.delete(c.path); else out.add(c.path)
    // Names of files without changes are kept for a while only; what is left out now stays out, however much it is.
    const now = new Set((this.state?.changes ?? []).map(c => c.path)), all = [...out]
    this.model.keep(this.root, { out: [...all.filter(p => !now.has(p)).slice(-500), ...all.filter(p => now.has(p))] })
  }
  /** The row that is looked at stays so, wherever it goes in the list. */
  private async toggle(r: Row) {
    if ('change' in r && nested(r.change) && !this.inside(r.change)) {
      const root = this.root
      if (!await sure('다른 Git 저장소를 넣을까요?', `${josa(r.change.path, '은')} 이 저장소 안에 있는 다른 Git 저장소입니다. 커밋에 넣어도 안의 파일은 들어가지 않고 그 저장소의 커밋 번호만 남아, 다른 사람은 내용을 받을 수 없습니다.\n\n보통은 .gitignore에 적어 빼 둡니다.`, '번호만 넣기') || !same(root, this.root)) return
    }
    const on = this.rows[this.at]
    if (isDir(r)) { const all = r.files.filter(c => c.kind !== 'conflict' && !nested(c)); this.put(all, all.some(c => !this.inside(c))); this.draw(); return }
    if ('past' in r) { const t = this.desk.ticked; if (!t.delete(r.past)) t.add(r.past) } else if ('change' in r) { if (r.change.kind === 'conflict') { this.go.merge(r.change.path); return } this.put([r.change], !this.inside(r.change)) }
    this.draw()
    if (on && 'change' in on) this.at = this.rows.findIndex(x => 'change' in x && x.change === on.change)
    this.list.update()
  }

  // ---- Drawing ----
  draw() {
    const { model } = this, s = this.state, way = this.way, desk = this.desk, roots = model.need.projects()
    this.bar.replaceChildren(...roots.map(r => { const w = model.of(r)?.way; return h('button', { class: same(r, this.root) ? 'vc-project on' : 'vc-project', role: 'tab', 'aria-selected': String(same(r, this.root)), title: r, onclick: () => void this.open(r) }, folderIcon(), h('b', null, base(r)), h('span', null, w ? wayNames[w] : '')) }),
      ...roots.length ? [] : [h('span', { class: 'vc-info' }, '열린 프로젝트가 없습니다. File 메뉴에서 폴더를 여세요.')], h('span', { class: 'gap' }), button('형상관리에 연결…', () => this.go.share(), { icon: 'plus', off: !this.root }))
    this.tool.replaceChildren(...!s ? [h('span', null, this.root ? '읽는 중…' : '')] : way === 'git' ? [h('b', null, 'Git'), h('span', null, s.branch || (s.error ? '' : '브랜치 없음'))] : way === 'svn' ? [h('b', null, 'SVN'), h('span', null, s.url ? `${s.branch || '/'}, 리비전 ${s.revision}` : '')] : way === 'cmd' ? [h('b', null, '명령줄로 연결'), h('span', null, '도구는 프로젝트마다 지정')] : [h('b', null, '형상관리 없음'), h('span', null, 'Local History 사용')])
    this.drawActs()
    const change = (c: Change): Row => ({ change: c })
    const head = (t: string, all: Row[], always = false): Row[] => all.length || always ? [{ head: t }, ...all] : []
    const all = s?.changes ?? [], stuck = all.filter(c => c.kind === 'conflict'), rest = all.filter(c => c.kind !== 'conflict')
    const tree = !model.saved.list && way !== 'none'
    this.list.high = tree ? 26 : 46
    this.drawModes()
    this.rows = !s ? [] : tree ? this.tree(all) : way === 'none' ? head('오늘 바뀐 파일', this.today().map(([past, n]) => ({ past, n })), true)
      : [...head('충돌한 파일', stuck.map(change)), ...head(way === 'cmd' ? '바뀐 파일' : '커밋할 파일', rest.filter(c => this.inside(c)).map(change), true), ...head('제외한 파일', rest.filter(c => !this.inside(c)).map(change)), ...head('Update로 받을 파일', (desk.incoming ?? []).map(c => ({ change: c, still: true })))]
    this.at = Math.min(this.at, this.rows.length - 1)
    this.box.setAttribute('aria-label', way === 'none' ? '오늘 바뀐 파일' : '바뀐 파일')
    this.drawNote(); this.drawFoot(); this.drawLog()
    this.list.update()
  }
  /** Changes of both sides in the folders they lie in, the project at the top. Folders with nothing but one folder in them share a line. */
  private tree(mine: Change[]): Row[] {
    const desk = this.desk, theirs = new Map((desk.incoming ?? []).map(c => [c.path, c])), entries: Changed[] = mine.map(change => ({ change, both: theirs.get(change.path) }))
    const own = new Set(mine.map(c => c.path))
    for (const c of theirs.values()) if (!own.has(c.path)) entries.push({ change: c, still: true })
    const seen = entries.filter(r => ({ all: true, in: !!r.still || !!r.both, out: !r.still, clash: !!r.both || r.change.kind === 'conflict' })[desk.mode])
    if (!seen.length) return desk.mode !== 'all' && entries.length ? [{ head: '이 보기에 해당하는 파일이 없습니다.' }] : []
    interface Node { name: string; path: string; dirs: Map<string, Node>; files: Changed[] }
    const node = (name: string, path: string): Node => ({ name, path, dirs: new Map(), files: [] }), top = node(base(this.root), '')
    for (const r of seen) {
      const parts = r.change.path.split('/').filter(Boolean)
      let at = top
      for (const [i, p] of parts.slice(0, -1).entries()) { let next = at.dirs.get(p); if (!next) at.dirs.set(p, next = node(p, parts.slice(0, i + 1).join('/'))); at = next }
      at.files.push(r)
    }
    const under = (n: Node): Change[] => [...[...n.dirs.values()].flatMap(under), ...n.files.filter(r => !r.still).map(r => r.change)], order = new Intl.Collator('ko', { numeric: true }).compare, out: Row[] = []
    const walk = (n: Node, deep: number) => {
      let name = n.name
      while (n !== top && !n.files.length && n.dirs.size === 1) { n = [...n.dirs.values()][0]!; name += '/' + n.name }
      out.push({ dir: n.path, name, deep, files: under(n) })
      if (desk.shut.has(n.path)) return
      for (const d of [...n.dirs.values()].sort((a, b) => order(a.name, b.name))) walk(d, deep + 1)
      for (const r of n.files.sort((a, b) => order(base(a.change.path), base(b.change.path)))) out.push({ ...r, deep: deep + 1 })
    }
    walk(top, 0)
    return out
  }
  private fold(r: Dir) { const { shut } = this.desk; if (!shut.delete(r.dir)) shut.add(r.dir); this.draw() }
  private foldAll(on: boolean) { const { shut } = this.desk; shut.clear(); this.draw(); if (on) { for (const r of this.rows) if (isDir(r) && r.dir) shut.add(r.dir); this.draw() } }
  private drawModes() {
    const way = this.way, desk = this.desk, tree = !this.model.saved.list, tool = (title: string, d: string, run: () => void, on?: boolean) => h('button', { class: on ? 'tool small on' : 'tool small', title, 'aria-label': title, 'aria-pressed': on === undefined ? null : String(on), onclick: run }, drawn(d))
    this.modes.replaceChildren(...way === 'none' ? [] : [
      ...way === 'svn' && tree ? (['in', 'out', 'all', 'clash'] as const).map(m => tool(arrows[m][0], arrows[m][1], () => { desk.mode = m; this.draw(); if (!desk.incoming && m !== 'out' && !this.working && !this.state?.error) this.synchronize() }, desk.mode === m)) : [],
      ...tree ? [tool('모두 펼치기', 'M2.500 2.500h11v11h-11zM8 5v6M5 8h6', () => this.foldAll(false)), tool('모두 접기', 'M2.500 2.500h11v11h-11zM5 8h6', () => this.foldAll(true))] : [],
      tool(tree ? '목록으로 보기' : '폴더 트리로 보기', tree ? 'M2.500 4h11M2.500 8h11M2.500 12h11' : 'M3 2.500v9.500h4M3 6.500h4M9 6.500h4.500M9 12h4.500M5.500 2.500h8', () => { this.model.setList(tree); this.at = -1; this.draw() })])
  }
  /** The menu of a line in the tree, like the one of Synchronize. */
  private rowMenu(r: Dir | Changed): Item<() => unknown>[] {
    const svn = this.way === 'svn', off = !!this.working
    if (!('change' in r)) {
      const undo = r.files.filter(c => c.kind !== 'untracked' && c.kind !== 'conflict')
      return [{ text: 'Show History', value: () => this.historyOf(r.dir), off: this.way === 'cmd' }, { text: '모두 커밋에 넣기', value: () => { this.put(r.files.filter(c => !nested(c)), true); this.draw() }, off: !r.files.length, cut: true }, { text: '모두 제외하기', value: () => { this.put(r.files, false); this.draw() }, off: !r.files.length }, ...this.way === 'cmd' ? [] : [{ text: 'Revert…', value: () => this.revert(undo), off: off || !undo.length, cut: true }]]
    }
    const c = r.change, fresh = c.kind === 'untracked' || c.kind === 'added'
    return [
      { text: '열기', value: () => this.model.need.open(this.full(c)), off: r.still || c.kind === 'deleted' || nested(c) }, { text: svn ? 'BASE와 비교' : '비교', value: () => this.pick({ change: c }), off: !!r.still || c.kind === 'conflict' },
      ...svn ? [{ text: '저장소 최신과 비교', value: () => this.compareTheirs(r.both ?? (r.still ? c : { ...c, kind: 'modified' })), off: !r.still && fresh && !r.both }] : [],
      { text: 'Show History', value: () => this.historyOf(c.path), off: this.way === 'cmd' || fresh && !r.still && !r.both, cut: true },
      ...r.still || c.kind === 'conflict' ? [] : [{ text: this.inside(c) ? '커밋에서 제외' : '커밋에 넣기', value: () => this.toggle(r), cut: true }],
      ...r.still || c.kind === 'untracked' || c.kind === 'conflict' || this.way === 'cmd' ? [] : [{ text: 'Revert…', value: () => this.revert([c]), off }],
      ...svn ? [{ text: 'Update (프로젝트 전체)', value: () => this.update(), off, cut: true }] : [],
    ]
  }
  private today(): [string, number][] {
    const from = new Date().setHours(0, 0, 0, 0), n = new Map<string, number>()
    for (const p of this.desk.past) if (p.at >= from) n.set(p.path, (n.get(p.path) ?? 0) + 1)
    return [...n]
  }
  private drawNote() {
    const s = this.state, d = this.desk, n = s?.changes.length ?? 0, parts: (Node | string)[] = []
    if (this.working) { parts.push(h('p', null, this.working)); if (this.model.need.vcs.stop && ['svn', 'cmd'].includes(this.model.of(this.workRoot)?.way ?? '')) parts.push(h('div', { class: 'vc-acts' }, this.stopButton)) }
    else if (d.said) parts.push(h('p', { class: d.bad ? 'red' : null }, d.said))
    if (s?.error) parts.push(h('p', { class: 'red' }, s.error))
    else if (s?.way === 'git' && s.busy) parts.push(h('p', null, s.busy === '병합' ? '병합이 진행 중입니다. 마치거나 취소해야 커밋할 수 있습니다.' : `${s.busy} 작업이 진행 중입니다. 명령줄에서 마친 뒤 커밋할 수 있습니다.`), ...s.busy === '병합' ? [h('div', { class: 'vc-acts' }, button('병합 이어서 하기', () => this.go.merge(), { main: true, off: !!this.working }))] : [])
    else if (s?.changes.some(c => c.kind === 'conflict')) parts.push(h('p', null, '충돌한 파일이 있습니다. 해결해야 커밋할 수 있습니다.'), h('div', { class: 'vc-acts' }, button('충돌 해결', () => this.go.merge(), { main: true, off: !!this.working })))
    else if (s && !n && !d.said && !this.working) parts.push(...s.way === 'cmd' ? [h('p', null, d.asked ? '상태 확인 명령의 답에서 바뀐 파일을 찾지 못했습니다. 답은 비교 칸에 있습니다.' : '상태 새로 고침을 누르면 등록한 명령으로 바뀐 파일을 찾습니다.')] : s.way === 'none' ? [h('p', null, '저장할 때마다 남은 이전 내용과 비교하고 되돌릴 수 있습니다.')] : [h('p', null, '바뀐 파일이 없습니다.')])
    if (s?.way === 'svn' && d.incoming && !d.incoming.length) parts.push(h('p', null, '저장소에서 새로 받을 내용이 없습니다.'))
    if (s?.way === 'cmd') parts.push(h('p', { class: 'vc-dim' }, '전용 화면이 없는 도구도 상태, 비교, 받기, 커밋은 이 화면에서 합니다.'))
    this.note.replaceChildren(...parts)
  }
  private stopButton = button('멈추기', () => void this.stop(), { title: '실행 중인 명령을 끝냅니다.' })
  private async stop() {
    const root = this.workRoot
    this.stopButton.disabled = true
    try { if (!await this.model.need.vcs.stop?.(root)) this.model.need.tell('지금 실행 중인 명령이 없습니다.') } catch (e) { this.model.need.tell(errorText(e)) } finally { this.stopButton.disabled = false }
  }
  private lines() { return this.model.project(this.root).lines ?? { status: '', diff: '', pull: '', commit: '' } }
  private drawActs() {
    const s = this.state, off = !!this.working, b = (t: string, run: () => void, title = '', no = off) => button(t, run, { off: no, title })
    if (!s || s.way === 'none') { this.acts.replaceChildren(); return }
    if (s.way === 'cmd') {
      const l = this.lines()
      this.acts.replaceChildren(b('받기', () => this.pullLine(), l.pull ? `실행할 명령: ${l.pull}` : '받기 명령이 없습니다. 연결 설정에서 적으세요.', off || !l.pull), b('상태 새로 고침', () => this.statusLine(), l.status ? `실행할 명령: ${l.status}` : '상태 확인 명령이 없습니다. 연결 설정에서 적으세요.', off || !l.status), b('연결 설정…', () => this.go.share()),
        h('p', { class: 'vc-line' }, `받기: ${l.pull || '없음'}\n상태: ${l.status || '없음'}`))
      return
    }
    if (s.error) { this.acts.replaceChildren(); return }
    if (s.way === 'svn') { this.acts.replaceChildren(b('Update', () => this.update(), '저장소의 새 내용 받기'), b('Synchronize', () => this.synchronize(), '받을 내용이 있는지 저장소에 물어보기'), b('Lock…', () => void this.lock()), b('Switch…', () => this.svnSwitch(), '다른 브랜치나 태그로 바꾸기'), b('Revert…', () => this.revert(), '고른 파일을 BASE로 되돌리기', off || !this.undoable.length)); return }
    this.acts.replaceChildren(b('Pull', () => this.pull(), '원격에서 받아 합치기'), b(this.other ? `${this.other} 병합` : '병합…', () => this.other ? this.merge(this.other) : void this.pickMerge(), this.other ? `${josa(this.other, '을')} ${s.branch}에 합치기` : '합칠 브랜치 고르기'), b('브랜치 전환…', () => void this.pickBranch()))
    if (this.otherFor !== s.root + '\n' + s.branch) void this.findOther(s)
  }
  /** The branch that is merged most often: develop, or the main one. */
  private other = ''
  private otherFor = ''
  private async findOther(s: State) {
    const id = s.root + '\n' + s.branch
    if (this.otherFor !== id) this.other = ''
    this.otherFor = id
    const all = await this.model.need.host.git.branches(s.root).catch(() => []), names = all.filter(b => !b.current).map(b => b.name)
    if (id !== this.otherFor || !s.branch) return
    const was = this.other
    this.other = ['develop', 'main', 'master', 'origin/develop', 'origin/main', 'origin/master'].find(n => names.includes(n)) ?? ''
    if (this.other !== was && this.way === 'git') this.drawActs()
  }
  private drawFoot() {
    const s = this.state, way = this.way, lines = this.lines(), n = this.chosen.length, files = this.chosen.map(c => c.path)
    this.foot.hidden = !s || way === 'none' || !!s.error
    this.lone.hidden = !s || way !== 'none'
    this.title.textContent = way === 'cmd' ? '커밋 메시지' : 'Commit Message'
    this.commitButton.textContent = way === 'cmd' ? '커밋' : 'Commit'
    this.pushButton.hidden = way !== 'git'
    const stop = this.working ? '하던 일이 끝나야 합니다.' : s?.busy ? `${s.busy} 작업을 먼저 마치세요.` : s?.changes.some(c => c.kind === 'conflict') ? '충돌을 먼저 해결하세요.' : way === 'cmd' && !lines.commit ? '커밋 명령이 없습니다. 연결 설정에서 적으세요.' : !n ? '커밋할 파일을 고르세요.' : !this.message.value.trim() ? '커밋 메시지를 입력하세요.' : ''
    this.commitButton.disabled = this.pushButton.disabled = !!stop
    this.commitButton.title = stop || `${n.toLocaleString()}개 파일 커밋 (Ctrl+Enter)`
    this.line.hidden = way !== 'cmd' || !lines.commit
    this.line.textContent = this.line.hidden ? '' : `커밋: ${filled(lines.commit, '', files.slice(0, 5), this.message.value.trim() || '(메시지)')}${files.length > 5 ? ' …' : ''}`
    if (!this.lone.hidden) this.lone.replaceChildren(button('고른 파일을 이전 내용으로 되돌리기…', () => this.goBack(), { off: !!this.working || !this.desk.ticked.size, title: this.desk.ticked.size ? '' : '위에서 파일을 고르세요.' }), button('형상관리에 연결…', () => this.go.share(), { main: true }))
  }
  private noteOf(c: Change) {
    const path = this.full(c), who = this.model.need.who?.(path) ?? ''
    if (c.kind === 'conflict') return inside(this.root, path) ? kindNames.conflict! : '충돌, 이 프로젝트 폴더 밖의 파일'
    if (nested(c)) return '다른 Git 저장소, 안의 파일은 들어가지 않음'
    const by = who ? `${who} 세션이 수정` : this.wrote.has(key(path)) ? '내가 수정' : ''
    return c.kind === 'untracked' ? this.way === 'cmd' ? '새 파일' : kindNames.untracked! : c.kind === 'renamed' ? `이름 바꿈: ${base(c.old)}` : by && c.kind === 'modified' ? by : [kindNames[c.kind] ?? c.kind, by].filter(Boolean).join(', ')
  }
  /** Files saved in the editor of this window, by key. */
  readonly wrote = new Set<string>()
  private row(i: number) {
    const r = this.rows[i]!, on = i === this.at ? ' on' : ''
    if ('head' in r) return h('div', { class: 'vc-group', role: 'presentation' }, h('span', null, r.head), r.head === '커밋할 파일' || r.head === '바뀐 파일' ? h('span', { class: 'side' }, this.chosen.length ? `${this.chosen.length.toLocaleString()}개` : '없음') : r.head === '오늘 바뀐 파일' && this.rows.length === 1 ? h('span', { class: 'side' }, '없음') : null)
    const tick = (yes: boolean, name: string) => h('span', { class: 'tick', role: 'checkbox', 'aria-checked': String(yes), 'aria-label': `${name} 고르기` }, yes && '✓')
    if ('past' in r) return h('div', { class: 'vc-file' + on, role: 'option', title: r.past }, tick(this.desk.ticked.has(r.past), base(r.past)), h('span', { class: 'vc-two' }, h('span', { class: 'name' }, base(r.past)), h('small', null, `${r.n}번 저장`)), h('span', { class: 'side' }, h('bdi', null, folder(below(this.root, r.past)) === below(this.root, r.past) ? '' : folder(below(this.root, r.past)))))
    if (isDir(r)) {
      const all = r.files.filter(c => c.kind !== 'conflict' && !nested(c)), n = all.filter(c => this.inside(c)).length
      return h('div', { class: 'vc-file vc-node' + on, role: 'option', title: r.dir || this.root, style: `padding-left:${r.deep * 16 + 6}px` }, h('span', { class: this.desk.shut.has(r.dir) ? 'twist' : 'twist open' }, icon('chevron', 12)),
        all.length ? h('span', { class: 'tick', role: 'checkbox', 'aria-checked': n === all.length ? 'true' : n ? 'mixed' : 'false', 'aria-label': `${r.name} 고르기` }, n === all.length ? '✓' : n ? '–' : '') : null, folderIcon(), h('span', { class: r.deep ? 'name' : 'name vc-top' }, r.name), !r.deep && all.length ? h('span', { class: 'side' }, `${n.toLocaleString()} / ${all.length.toLocaleString()}개 커밋`) : null)
    }
    if (r.deep !== undefined) {
      const c = r.change, clash = c.kind === 'conflict', name = base(c.path)
      const [sign, way, what] = clash || r.both ? ['↔', 'both', clash ? '충돌, 해결 필요' : '양쪽에서 바뀜'] : r.still ? ['←', 'in', { added: '받을 새 파일', deleted: '저장소에서 지움' }[c.kind] ?? '받을 변경'] : ['→', 'out', { added: '추가', deleted: '삭제', renamed: `이름 바꿈: ${base(c.old)}`, untracked: nested(c) ? '다른 Git 저장소' : '새 파일', dropped: '추적에서 뺌' }[c.kind] ?? '수정']
      const who = r.still ? '' : this.model.need.who?.(this.full(c)) ?? ''
      return h('div', { class: 'vc-file vc-node' + on, role: 'option', title: (c.old ? c.old + ' → ' : '') + c.path, style: `padding-left:${r.deep * 16 + 6}px` }, h('span', { class: 'twist' }),
        r.still || clash ? h('span', { class: 'vc-notick' }) : tick(this.inside(c), name), h('span', { class: 'vc-way ' + way, 'aria-hidden': 'true' }, sign), fileIcon(c.path), h('span', { class: 'name' }, name), h('span', { class: 'side' }, who ? `${what}, ${who} 세션` : what))
    }
    const c = r.change, name = base(c.path), up = c.path.includes('/') ? folder(c.path) : ''
    return h('div', { class: 'vc-file' + on, role: 'option', title: (c.old ? c.old + ' → ' : '') + c.path }, r.still ? h('span', { class: 'vc-notick' }) : c.kind === 'conflict' ? h('span', { class: 'vc-notick red' }, icon('warn', 15)) : tick(this.inside(c), name),
      h('span', { class: 'vc-two' }, h('span', { class: 'name' }, name), h('small', { class: c.kind === 'conflict' ? 'red' : null }, r.still ? { added: '저장소에 새로 생김', deleted: '저장소에서 지움' }[c.kind] ?? '저장소에서 바뀜' : this.noteOf(c))), h('span', { class: 'side' }, h('bdi', null, up)))
  }
  private leftMenu(): Item<() => void>[] {
    const s = this.state, off = !!this.working || !s, way = this.way, all = (s?.changes ?? []).filter(c => c.kind !== 'conflict')
    return [
      { text: '프로젝트 전체 이력 (Show History)', value: () => void this.historyOf(''), off: !s || way === 'cmd' },
      way === 'cmd' ? { text: '상태 새로 고침', value: () => this.statusLine(), off: off || !this.lines().status } : { text: '새로 고침', value: () => { this.say(''); void this.refresh() }, off },
      { text: '모두 커밋에 넣기', value: () => { this.put(all.filter(c => !nested(c)), true); this.draw() }, off: off || !all.length }, { text: '모두 제외하기', value: () => { this.put(all, false); this.draw() }, off: off || !all.length },
      ...way === 'git' ? [{ text: '고른 파일 되돌리기…', value: () => this.revert(), off: off || !this.undoable.length }, { text: '새 브랜치…', value: () => void this.newBranch(), off: off || !!s?.error }, { text: '다른 브랜치 병합…', value: () => void this.pickMerge(), off: off || !!s?.error }, { text: '커밋한 것 올리기 (Push)…', value: () => this.push(), off: off || !s?.branch }] : [],
      { text: '형상관리에 연결…', value: () => this.go.share(), off: !this.root },
    ]
  }

  // ---- Comparison ----
  private blank(text = '파일이나 이력을 고르면 바뀐 내용이 나옵니다.') { this.looking.cancel(); this.seenNow = ''; this.shown?.destroy(); this.shown = null; this.file = ''; this.compareTool.replaceChildren(); this.leftSide.textContent = this.rightSide.textContent = ''; this.says.hidden = true; this.body.replaceChildren(h('p', { class: 'vc-empty' }, text)) }
  private async put2(path: string, left: string, right: string, ask: () => Promise<Sides | string>) {
    try {
      const got = await this.looking.run(async () => ({ panes: await this.loadPanes(), it: await ask() }))
      if (got === OLD) return
      const id = JSON.stringify([path, left, right, got.it])
      if (id === this.seenNow) return
      this.blank(); this.file = path; this.seenNow = id
      this.body.replaceChildren()
      const { it, panes } = got
      this.leftSide.textContent = left; this.rightSide.textContent = right
      if (typeof it === 'string') { this.shown = panes.read(this.body, 'output.txt', it); return }
      this.says.textContent = it.note; this.says.hidden = !it.note
      if (it.note && it.old === it.new) { this.body.replaceChildren(h('p', { class: 'vc-empty' }, base(path))); return }
      this.shown = panes.diff(this.body, path, it.old, it.new)
    } catch (e) { this.blank(errorText(e)) }
  }
  private pick(r: Row) { this.list.update(); if ('past' in r) { const p = this.desk.past.find(p => p.path === r.past); if (p) { this.desk.picked = 'past ' + p.at; this.showPast(p) } } else if ('change' in r) { if (r.still) { void this.compareTheirs(r.change); return } if (r.change.kind === 'conflict') { this.go.merge(r.change.path); return } void this.compare(r.change) } }
  /** What Update would do to a file. Asks the server, for the person pressed it. */
  private compareTheirs(c: Change) { this.desk.picked = ''; this.oldAt = -1; this.logList.update(); return this.put2(this.full(c), '내 작업본', '저장소 최신 (HEAD)', () => this.model.need.vcs.svn.incomingDiff(this.root, c.path, c.kind)) }
  private showPast(p: Past) { return this.put2(p.path, `${exact(p.at)} 저장`, '지금', () => this.model.need.vcs.pastDiff(p.path, p.at)) }
  private compare(c: Change) {
    const { need } = this.model, s = this.state, root = this.root
    this.desk.picked = c.path; this.oldAt = -1; this.logList.update()
    if (!s) return
    if (s.way === 'git') return this.put2(this.full(c), '마지막 커밋', '내 작업본', async () => c.kind !== 'dropped' ? need.host.git.diff(root, c.path, c.old) : { old: '', new: '', note: '더는 추적하지 않는 파일입니다. 커밋하면 저장소에서 지워지고, 디스크의 파일은 그대로 남습니다. 이전 커밋에 들어 있던 내용은 이력에 남습니다.' })
    if (s.way === 'svn') return this.put2(this.full(c), `BASE ${s.revision}`, '내 작업본', () => need.vcs.svn.diff(root, c.path, c.kind))
    // A command runs only when its own button is pressed.
    this.blank(); this.file = this.full(c)
    const l = this.lines().diff
    if (!l) { this.body.replaceChildren(h('p', { class: 'vc-empty' }, '비교 명령이 없습니다. 연결 설정에서 적으면 여기에서 비교합니다.')); return }
    const run = button('비교하기', () => void this.compareLine(c), { main: true, title: `실행할 명령: ${filled(l, c.path, [c.path], '')}` })
    this.compareTool.replaceChildren(run)
    this.body.replaceChildren(h('p', { class: 'vc-empty' }, `비교하기를 누르면 이 명령을 실행합니다.\n${filled(l, c.path, [c.path], '')}`))
  }

  // ---- History ----
  /** Shows the history of a file or folder; `path` as in `changes`, "" for the whole project. */
  private async historyOf(path: string) {
    const d = this.desk
    if (d.of !== path) { d.logging.cancel(); d.of = path; d.log = []; d.files.clear(); d.more = false; this.oldAt = -1; this.logBox.scrollTop = 0 }
    await this.history(true)
  }
  /** The same for a file by its full path, from the tree or the editor. */
  async showHistory(root: string, full: string) {
    await this.open(root)
    if (!same(root, this.root)) return
    const s = this.state, top = s?.top ?? root, path = same(top, full) || !inside(top, full) ? '' : below(top, full).replace(/\\/g, '/')
    // The history of a project that is a part of a larger repository is the one of its folder.
    await this.historyOf(same(root, full) ? '' : path)
  }
  private async history(force: boolean) {
    const s = this.state, d = this.desk, { need } = this.model, root = this.root
    if (!s) return
    if (d.way !== s.way) { d.way = s.way; d.of = d.way && s.way !== 'none' ? d.of : ''; d.log = []; d.files.clear(); d.more = false; d.incoming = null }
    const max = Math.max(PAGE, force ? 0 : d.log.length)
    if (s.way === 'git' && !s.error) {
      try {
        const got = await d.logging.run(() => need.host.git.log(root, 0, max, d.of))
        if (got === OLD) return
        d.log = got; d.more = got.length === max; d.logSays = got.length ? '' : d.of ? '이 파일이 들어간 커밋이 없습니다.' : '아직 커밋이 없습니다.'
      } catch (e) { d.log = []; d.logSays = errorText(e) }
    } else if (s.way === 'svn' && !s.error) {
      // The history lies on the server, so it is only asked for when somebody wants it.
      if (!force) { if (!d.log.length) d.logSays = '이력은 SVN 서버에 있습니다. 여기를 누르면 불러옵니다.' }
      else if (d.of && s.changes.some(c => c.path === d.of && ['untracked', 'added'].includes(c.kind))) { d.log = []; d.logSays = '아직 커밋하지 않은 파일이라 이력이 없습니다.' }
      else try {
        d.logSays = '불러오는 중…'; d.log = []; this.drawLog()
        const got = await d.logging.run(() => need.vcs.svn.log(root, 0, PAGE, d.of))
        if (got === OLD) return
        d.log = got; d.more = got.length === PAGE; d.logSays = got.length ? '' : '이력이 없습니다.'
      } catch (e) { d.logSays = errorText(e) }
    } else if (s.way === 'cmd') d.logSays = '등록하는 명령에는 이력이 없어 여기에서는 볼 수 없습니다. 이력은 그 도구에서 보세요.'
    else if (s.way === 'none') { if (force) try { d.past = await need.vcs.past(root) } catch (e) { d.logSays = errorText(e) } d.logSays = d.past.length ? '' : '아직 남은 이전 내용이 없습니다. Lane에서 파일을 저장하면 저장하기 전 내용이 남습니다.' }
    else { d.log = []; d.logSays = '이력을 읽을 수 없습니다.' }
    if (same(root, this.root)) this.drawLog()
  }
  private async further() {
    const d = this.desk, root = this.root, { need } = this.model, n = d.log.length, last = d.log.at(-1)
    d.more = false
    if (!last) return
    try {
      const got = await d.logging.run<(Logged | Revision)[]>(() => 'revision' in last ? last.revision > 1 ? need.vcs.svn.log(root, last.revision - 1, PAGE, d.of) : Promise.resolve([]) : need.host.git.log(root, n, PAGE, d.of))
      if (got === OLD || d.log.length !== n || d.log.at(-1) !== last) return
      d.log.push(...got); d.more = got.length === PAGE
      if (same(root, this.root)) this.drawLog()
    } catch (e) { this.say(errorText(e), true) }
  }
  private drawLog() {
    const d = this.desk, way = this.way
    this.histName.textContent = way === 'none' || way === 'cmd' ? '' : d.of || (this.root && base(this.root)); this.histName.title = d.of
    this.histAll.hidden = !d.of
    this.heads.className = `vc-tr vc-th ${way}`
    this.heads.replaceChildren(...columns[way].map(c => h('span', null, c)))
    const kids = (o: Old): Old[] => [o, ...(d.files.get(o.id) ?? []).map((change): Old => ({ change, of: o, id: `${o.id} ${change.path}` }))]
    const all: Old[] = way === 'none' ? d.past.map(past => ({ past, id: 'past ' + past.at + past.path })) : d.log.flatMap(c => 'revision' in c ? kids({ rev: c, id: 'r' + c.revision }) : kids({ commit: c, id: c.id }))
    this.olds = all.length ? all : d.logSays ? [{ say: d.logSays, id: '' }] : []
    this.logList.update()
  }
  private oldRow(i: number): HTMLElement {
    const o = this.olds[i]!, on = i === this.oldAt ? ' on' : '', way = this.way
    if ('say' in o) return h('div', { class: 'vc-tr vc-say', role: 'option', title: o.say }, o.say)
    if (i === this.olds.length - 1 && this.desk.more) void this.further()
    const ring = () => h('i', { class: 'vc-ring' }), cell = (t: string) => h('span', { title: t }, t), date = (at: string | number) => h('span', { title: new Date(at).toLocaleString('ko-KR') }, when(at))
    if ('change' in o) return h('div', { class: 'vc-tr vc-deep' + on, role: 'option', title: o.change.path }, fileIcon(o.change.path), h('span', { class: 'name' }, base(o.change.path)), h('span', { class: 'side' }, folder(o.change.path)), h('span', { class: 'kind ' + o.change.kind }, { added: '추가', deleted: '삭제', renamed: '이름' }[o.change.kind] ?? '수정'))
    const cells = 'commit' in o ? [h('span', { class: 'vc-cell', title: `${o.commit.title}\n${o.commit.short}` }, ring(), h('span', { class: 'name' }, o.commit.title)), cell(o.commit.branch ?? ''), cell(o.commit.author), date(o.commit.date)]
      : 'rev' in o ? [h('span', { class: 'vc-cell' }, ring(), String(o.rev.revision)), h('span', { title: new Date(o.rev.date).toLocaleString('ko-KR') }, stamp(o.rev.date)), h('span', { title: o.rev.path }, o.rev.files.length.toLocaleString()), cell(o.rev.author), h('span', { title: o.rev.message || o.rev.title }, o.rev.title)]
      : [h('span', { class: 'vc-cell', title: new Date(o.past.at).toLocaleString('ko-KR') }, ring(), exact(o.past.at)), cell(base(o.past.path)), cell(sizeOf(o.past.size))]
    return h('div', { class: `vc-tr ${way}${on}`, role: 'option' }, ...cells)
  }
  /** The name that the file of this history had in a commit or revision. */
  private nameIn(o: Old) {
    const d = this.desk
    let name = d.of
    if ('commit' in o) return o.commit.path || name
    // ponytail: follows a renamed file, not a renamed folder above it; then the person picks from the list.
    if ('rev' in o && name) for (const r of d.log) { if (!('revision' in r) || r.revision <= o.rev.revision) break; name = r.files.find(f => f.old && (f.path === name || f.path.endsWith('/' + name)))?.old || name }
    return name
  }
  private async pickOld(o: Old) {
    const d = this.desk, root = this.root, { need } = this.model
    if ('say' in o) { if (this.way === 'svn' && !this.state?.error) await this.history(true); return }
    this.at = -1; this.list.update(); this.logList.update()
    d.picked = o.id
    if ('past' in o) { await this.showPast(o.past); return }
    if ('change' in o) {
      const c = o.change, from = o.of
      if ('commit' in from) await this.put2(fullPath(this.state?.top ?? root, c.path), `${from.commit.short} 이전`, `${from.commit.short} ${from.commit.title}`, () => need.host.git.fileDiff(root, from.id, c.path, c.old))
      else if ('rev' in from) { await this.put2(c.path, `리비전 ${from.rev.revision - 1}`, `리비전 ${from.rev.revision}`, () => need.vcs.svn.fileDiff(root, from.rev.revision, c.path, c.old, c.kind)); this.file = '' }
      return
    }
    if (d.files.delete(o.id)) { this.drawLog(); return }
    const of = this.nameIn(o), asked = d.of, gone = () => this.desk !== d || d.picked !== o.id || d.of !== asked
    try {
      const files = 'rev' in o ? o.rev.files : await need.host.git.files(root, o.id)
      if (gone()) return
      d.files.set(o.id, files)
      this.drawLog()
      const i = this.olds.findIndex(x => x.id === o.id)
      if (i < 0) return
      // Of the files of a revision, the one whose history this is.
      const own = of ? [files.findIndex(f => f.path === of || f.path.endsWith('/' + of)), files.findIndex(f => ('/' + f.path).includes(`/${of}/`))].find(n => n >= 0) ?? -1 : 0
      this.oldAt = files.length && own >= 0 ? i + 1 + own : i
      this.logList.into(this.oldAt); this.logList.update()
      if (files.length && own >= 0) await this.pickOld(this.olds[i + 1 + own]!); else this.blank(files.length ? '그때의 파일 이름을 찾지 못했습니다. 목록에서 파일을 고르세요.' : '이 커밋에서 바뀐 파일이 없습니다.')
    } catch (e) { if (!gone()) this.blank(errorText(e)) }
  }

  // ---- Work ----
  /** One thing at a time. `what` is shown while it runs; the changes are read anew afterwards. */
  private work(what: string, job: (root: string, desk: Desk) => Promise<string | void>) {
    if (this.working || !this.root) return
    const root = this.root, desk = this.desk
    this.working = what; this.workRoot = root; desk.said = ''; this.otherFor = ''
    this.draw()
    void (async () => {
      try { const said = await job(root, desk); desk.said = said || ''; desk.bad = false } catch (e) { desk.said = errorText(e); desk.bad = true; void this.model.need.touched() } finally { this.working = '' }
      if (same(root, this.root)) await this.refresh(); else { await this.model.look(root); this.draw() }
    })()
  }
  /** After the disk changed: the editor and the tree look again, and conflicts are brought to the screen. */
  private changed(desk: Desk, conflicts = false) { desk.files.clear(); void this.model.need.touched(); if (conflicts && desk === this.desk) this.go.merge() }

  private commit(push: boolean) {
    this.work('커밋하는 중…', async root => {
      const { need } = this.model, desk = this.desk, files = this.chosen, text = this.message.value.trim(), way = this.way
      if (!files.length || !text) return
      const open = new Set(need.unsaved().map(key)), dirty = files.filter(f => open.has(key(this.full(f))))
      if (dirty.length && !await sure('저장하지 않은 내용이 있습니다', `${few(dirty.map(f => base(f.path)))}\n\n디스크에 저장된 내용만 커밋됩니다. 계속할까요?`, '저장된 내용만 커밋')) return
      if (push && !await sure('커밋하고 올릴까요?', `${files.length.toLocaleString()}개 파일을 커밋한 뒤, ${this.state?.branch} 브랜치에서 아직 올리지 않은 커밋을 모두 원격 저장소로 올립니다.`, '커밋하고 올리기', false)) return
      if (way === 'cmd') return this.commitLine(root, files, text)
      const [id, ...more] = (way === 'svn' ? await need.vcs.svn.commit(root, listed(files), text) : await need.host.git.commit(root, listed(files), text)).split('\n')
      this.sent(root, desk, text)
      for (const f of files) this.wrote.delete(key(this.full(f)))
      const said = `${files.length.toLocaleString()}개 파일을 커밋했습니다. (${way === 'svn' ? '리비전 ' : ''}${id})${more.length ? '\n' + more.join('\n') : ''}`
      if (way === 'svn') { desk.log = []; return said }
      if (push) try { await need.host.git.push(root); return `${said} 원격 저장소로 올렸습니다.` } catch (e) { throw new Error(`${said} 그러나 올리지는 못했습니다. 커밋은 이 PC에 남아 있습니다.\n${errorText(e)}`) }
      return said
    })
  }
  private push() { this.work('올리는 중…', async root => { if (!await sure('원격으로 올릴까요?', `${this.state?.branch} 브랜치의 커밋을 원격 저장소로 올립니다.`, '올리기', false)) return; await this.model.need.host.git.push(root); return '원격 저장소로 올렸습니다.' }) }
  private get undoable() { return this.chosen.filter(c => c.kind !== 'untracked') }
  private revert(some?: Change[]) {
    this.work('되돌리는 중…', async (root, desk) => {
      const { need } = this.model, files = some ?? this.undoable, svn = this.way === 'svn'
      if (!files.length || !await sure('변경 내용을 버릴까요?', `${few(files.map(f => f.path))}\n\n${svn ? 'BASE' : '마지막 커밋'}의 내용으로 되돌립니다. 버린 내용은 다시 살릴 수 없습니다. 새로 추가한 파일은 지우지 않습니다.${files.some(f => f.kind === 'dropped') ? ' 추적에서 뺀 파일은 다시 추적하고, 디스크의 내용은 그대로 둡니다.' : ''}`, svn ? 'Revert' : '되돌리기')) return
      if (svn) await need.vcs.svn.revert(root, listed(files)); else await need.host.git.restore(root, listed(files))
      this.changed(desk)
      return `${files.length.toLocaleString()}개 파일을 되돌렸습니다.`
    })
  }
  private pull() { this.work('받는 중…', async (root, desk) => { const { need } = this.model; if (!await savedFirst(need, root, 'Pull')) return; const c = await need.host.git.pull(root); this.changed(desk, c); return c ? '받은 내용과 충돌한 파일이 있습니다.' : '원격의 새 내용을 받았습니다.' }) }
  private merge(name: string) { this.work(`${josa(name, '을')} 병합하는 중…`, async (root, desk) => { const { need } = this.model; if (!await savedFirst(need, root, '병합')) return; const c = await need.host.git.merge(root, name); this.changed(desk, c); return c ? '충돌한 파일이 있습니다.' : `${josa(name, '을')} 병합했습니다.` }) }
  private under() { const r = (this.acts.firstChild ? this.acts : this.tool).getBoundingClientRect(); return { x: r.left, y: r.bottom + 4 } }
  private async branches() { try { return await this.model.need.host.git.branches(this.root) } catch (e) { this.say(errorText(e), true); return null } }
  private async pickMerge() {
    const all = await this.branches()
    if (!all) return
    const items = all.filter(b => !b.current).map((b): Item<string> => ({ text: b.name, side: b.remote ? '원격' : '', value: b.name }))
    if (!items.length) { this.say('합칠 다른 브랜치가 없습니다.'); return }
    const name = await popup('병합할 브랜치', items, this.under())
    if (name) this.merge(name)
  }
  toMessage() { this.message.focus() }
  async pickBranch() {
    const all = await this.branches()
    if (!all) return
    const name = await popup<string>('브랜치 전환', [{ text: '새 브랜치…', icon: icon('plus'), value: '' }, ...all.map(b => ({ text: b.name, side: b.current ? '지금' : b.remote ? '원격' : '', value: b.name, off: b.current }))], this.under())
    if (name === '') await this.newBranch()
    else if (name) this.work(`${josa(name, '으로')} 바꾸는 중…`, async (root, desk) => { const { need } = this.model; if (!await savedFirst(need, root, '브랜치 전환')) return; await need.host.git.switch(root, name); this.changed(desk); return `${name} 브랜치로 바꿨습니다.` })
  }
  private async newBranch() {
    const all = await this.branches()
    if (!all) return
    const name = await askText('새 브랜치', '', '만들고 전환', t => wrongBranch(t, all.filter(b => !b.remote).map(b => b.name)))
    if (name) this.work('브랜치를 만드는 중…', async root => { await this.model.need.host.git.createBranch(root, name); return `${name} 브랜치를 만들고 전환했습니다. 고치던 내용은 그대로 있습니다.` })
  }

  private update() { this.work('Update 중…', async (root, desk) => { const { need } = this.model; if (!await savedFirst(need, root, 'Update')) return; const c = await need.vcs.svn.update(root); desk.incoming = null; desk.log = []; this.changed(desk, c); return c ? '받은 내용과 충돌한 파일이 있습니다.' : '저장소의 새 내용을 받았습니다.' }) }
  private synchronize() { this.work('저장소와 견주는 중…', async root => { const desk = this.desk; desk.incoming = await this.model.need.vcs.svn.incoming(root); return desk.incoming.length ? `Update로 받을 파일이 ${desk.incoming.length.toLocaleString()}개 있습니다.` : '' }) }
  private svnSwitch() {
    this.work('Switch 중…', async (root, desk) => {
      const { need } = this.model, url = await askText('Switch: 옮겨 갈 저장소 URL', this.state?.url ?? '', 'Switch', t => /^(svn(\+ssh)?|https?|file):\/\//.test(t) ? '' : 'svn://, http://, https://, file:///로 시작하는 주소를 입력하세요.')
      if (!url || !await savedFirst(need, root, 'Switch')) return
      const c = await need.vcs.svn.switch(root, url)
      desk.log = []; this.changed(desk, c)
      return c ? '바꾼 위치의 내용과 충돌한 파일이 있습니다.' : '위치를 바꿨습니다.'
    })
  }
  private async lock() {
    const s = this.state, here = this.model.need.here(), root = this.root, r = this.rows[this.at], files: string[] = []
    if (r && 'change' in r && !r.still && r.change.kind !== 'untracked' && r.change.kind !== 'added') files.push(r.change.path)
    const at = here && below(root, here) !== here ? below(root, here).replace(/\\/g, '/') : ''
    if (at && !files.includes(at) && !s?.changes.some(c => c.path === at && ['untracked', 'added'].includes(c.kind))) files.push(at)
    if (!files.length) { this.say('잠글 파일이 없습니다. 목록에서 파일을 고르거나 편집기에 파일을 여세요.'); return }
    const what = await popup('Lock', files.flatMap((f): Item<[string, boolean]>[] => [{ text: `Lock  ${f}`, value: [f, true] }, { text: `Unlock  ${f}`, value: [f, false] }]), this.under())
    if (what) this.work(what[1] ? '잠그는 중…' : '잠금을 푸는 중…', async root => { await this.model.need.vcs.svn.lock(root, [what[0]], what[1]); return what[1] ? `${josa(base(what[0]), '을')} 잠갔습니다. 다른 사람은 커밋할 수 없습니다.` : `${base(what[0])}의 잠금을 풀었습니다.` })
  }

  // Commands of the user. Each runs once, for the button that was pressed.
  private showRan(r: Ran, title: string) { this.desk.picked = ''; return this.put2('', `${title}  ${r.shown}`, r.code ? `끝난 코드 ${r.code}` : '', async () => r.out.trim() || '(출력 없음)') }
  private statusLine() {
    this.work(`실행 중: ${this.lines().status}`, async root => {
      const r = await this.model.need.vcs.run(root, this.lines().status, '', [], ''), files = r.code ? [] : statusOf(r.out)
      if (!same(root, this.root)) return
      this.desk.asked = true
      if (!r.code) this.model.heard(root, files)
      if (r.code || !files.length) await this.showRan(r, '상태'); else this.blank()
      if (r.code) throw new Error(`상태 확인 명령이 실패했습니다 (코드 ${r.code}). 답은 비교 칸에 있습니다.`)
      return `실행했습니다: ${r.shown}`
    })
  }
  private pullLine() {
    this.work(`실행 중: ${this.lines().pull}`, async (root, desk) => {
      const { need } = this.model, line = this.lines().pull
      if (!await savedFirst(need, root, '받기')) return
      const r = await need.vcs.run(root, line, '', [], '')
      this.changed(desk)
      if (same(root, this.root)) await this.showRan(r, '받기')
      if (r.code) throw new Error(`받기 명령이 실패했습니다 (코드 ${r.code}). 답은 비교 칸에 있습니다.`)
      return `실행했습니다: ${r.shown}\n상태 새로 고침을 누르면 목록을 다시 읽습니다.`
    })
  }
  private async commitLine(root: string, files: Change[], text: string) {
    const { need } = this.model, desk = this.desk, line = this.lines().commit, names = files.map(f => f.path)
    if (!line.includes('{files}') && !await sure('고른 파일만 커밋되지 않을 수 있습니다', `커밋 명령에 {files}가 없습니다. 무엇이 커밋되는지는 도구가 정합니다.\n\n${filled(line, '', [], text)}`, '그대로 실행')) return
    if (!line.includes('{message}') && !await sure('메시지가 들어가지 않습니다', `커밋 명령에 {message}가 없어 입력한 메시지가 전해지지 않습니다.\n\n${filled(line, '', names, text)}`, '그대로 실행')) return
    const r = await need.vcs.run(root, line, '', names, text)
    if (same(root, this.root)) await this.showRan(r, '커밋')
    if (r.code) throw new Error(`커밋 명령이 실패했습니다 (코드 ${r.code}). 답은 비교 칸에 있습니다.`)
    this.model.heard(root, []); this.sent(root, desk, text)
    return `실행했습니다: ${r.shown}\n상태 새로 고침을 누르면 남은 파일을 다시 읽습니다.`
  }
  private async compareLine(c: Change) {
    const { need } = this.model, root = this.root, path = this.full(c), line = this.lines().diff
    if (this.working) return
    let ran = ''
    await this.put2(path, '저장소 내용', '내 작업본', async () => {
      const r = await need.vcs.run(root, line, c.path, [c.path], '')
      ran = r.shown
      const now = c.kind === 'deleted' ? '' : await need.host.read(path).then(f => f.text, () => null), old = now === null ? null : unpatch(now, r.out)
      return old === null ? r.out.trim() || `(출력 없음, 코드 ${r.code})` : { old, new: now!, note: '' }
    })
    if (ran && same(root, this.root)) this.say(`실행했습니다: ${ran}`)
  }

  // Local History
  private goBack() {
    this.work('되돌리는 중…', async (root, desk) => {
      const { need } = this.model, todo: Past[] = []
      for (const path of desk.ticked) {
        const all = desk.past.filter(p => p.path === path)
        const p = await popup(`${josa(base(path), '을')} 되돌릴 때`, all.map((p): Item<Past> => ({ text: `${base(path)}  ${exact(p.at)} 저장 전`, side: sizeOf(p.size), value: p })), this.under())
        if (!p) return
        todo.push(p)
      }
      if (!todo.length || !await savedFirst(need, root, '되돌리기') || !await sure('이전 내용으로 되돌릴까요?', `${few(todo.map(p => `${base(p.path)}  ${exact(p.at)}`))}\n\n지금 내용도 저장 이력에 남으므로 다시 돌아올 수 있습니다.`, '되돌리기', false)) return
      for (const p of todo) await need.vcs.pastRestore(p.path, p.at)
      desk.ticked.clear()
      this.blank()
      this.changed(desk)
      return `${todo.length}개 파일을 이전 내용으로 되돌렸습니다.`
    })
  }

  /** Another tool may have been chosen: what was said and shown before means nothing now. The message stays. */
  fresh(root: string) { const k = key(root), old = this.desks.get(k), d = new Desk(); if (old) d.message = old.message; this.desks.set(k, d); if (same(root, this.root)) this.blank() }
  /** Forgets projects that are closed. */
  only(roots: string[]) { this.flush(); const on = new Set(roots.map(key)); for (const k of this.desks.keys()) if (!on.has(k)) this.desks.delete(k) }
  seen() { this.list.update(); this.logList.update() }
  dispose() { for (const d of this.desks.values()) d.logging.cancel(); this.blank(); this.root = ''; this.desks.clear() }
}
