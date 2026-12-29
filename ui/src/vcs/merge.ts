import { josa } from '../josa'
import { h } from '../dom'
import { icon, testIcon, warnIcon } from '../icons'
import { OLD, Latest } from '../latest'
import { base, folder, key, same } from '../paths'
import { errorText } from '../types'
import type { Clash, EditPane, Panes, Part } from './host'
import { fullPath, type Model, type State } from './model'
import { button, dots, few, savedFirst, sure } from './parts'
import { cut, leftMark, settle, type Side } from './text'

/** A file in work. `how` is what was chosen last; "" once the text was typed in or has no marks. */
interface Work {
  root: string; path: string; conflict: Clash; how: Side | ''; text: string; marks: [number, number][]
  /** what the choices are made from; null when mine and theirs cannot be told apart */
  parts: Part[] | null
  /** a person wrote in the result, and it is nowhere else */
  typed: boolean
  /** what has to be known about the result */
  note: string
  /** no text to put together: one side is taken whole */
  whole: boolean; gone: '' | 'mine' | 'theirs' | 'both'; tree: boolean
}
const names: [Side, string][] = [['mine', '내 것 적용'], ['both', '둘 다 적용'], ['theirs', '상대 것 적용']]

/** Three texts beside each other: mine, the result, theirs. */
export class Merge {
  private root = ''
  private path = ''
  /** the file whose text is in the result; not yet `path` while that one is read */
  private filled = ''
  private loading = false
  private files: string[] = []
  private done = new Map<string, string>()
  private works = new Map<string, Work>()
  private latest = new Latest()
  private panes: Panes | null = null
  private views: { destroy(): void }[] = []
  private result: EditPane | null = null
  private setting = false
  private working = false
  /** the row that was pressed while something was under way */
  private next = ''
  private sign = h('span', { class: 'vc-sign' })
  private info = h('div', { class: 'vc-says', role: 'status' })
  private why = h('div', { class: 'vc-why red', role: 'alert', hidden: true })
  private stop = button('병합 취소', () => void this.abort())
  private go = button('해결 완료', () => void this.finish(), { main: true })
  private heads = [h('div', { class: 'phead' }), h('div', { class: 'phead' }), h('div', { class: 'phead' })]
  private bodies = [h('div', { class: 'vc-text' }), h('div', { class: 'vc-text' }), h('div', { class: 'vc-text' })]
  private hows = names.map(([how, text]) => h('button', { class: 'vc-how', 'data-how': how, onclick: () => this.choose(how) }, text))
  private table = h('div', { class: 'vc-table vc-merged', role: 'listbox', 'aria-label': '충돌 파일' })
  readonly el = h('div', { class: 'vc-merge' },
    h('div', { class: 'panel vc-bar' }, this.sign, this.info, h('span', { class: 'gap' }), this.stop, this.go), this.why,
    h('div', { class: 'vc-three' }, ...this.heads.map((head, i) => h('section', { class: i === 1 ? 'panel vc-result' : 'panel', 'aria-label': ['내 브랜치', '결과', '상대 브랜치'][i] }, head, i === 1 ? h('div', { class: 'vc-hows', role: 'group', 'aria-label': '결과 고르기' }, ...this.hows) : null, this.bodies[i]!))),
    h('section', { class: 'panel vc-below', 'aria-label': '충돌 파일' }, h('div', { class: 'phead' }, icon('branch'), h('span', { class: 'name vc-h' }, '충돌 파일'), h('span', { class: 'gap' }), dots('충돌 파일 메뉴', () => this.menu())),
      h('div', { class: 'vc-scroll' }, h('div', { class: 'vc-tr vc-th' }, h('span', null, '파일'), h('span', null, '위치'), h('span', null, '상태')), this.table)))
  /** `leave`: back to the changes. */
  constructor(private model: Model, private loadPanes: () => Promise<Panes>, private leave: (say: string) => void) {}

  private menu() {
    const file = this.path && this.task()?.gone !== 'both' ? this.path : ''
    return [
      { text: '다시 읽기', off: this.working, value: () => void this.again() },
      { text: file ? `${base(file)} 편집기에서 열기` : '편집기에서 열기', off: !file, value: () => this.model.need.open(fullPath(this.model.of(this.root)?.top ?? this.root, file)) },
      { text: this.stop.textContent!, off: this.working, cut: true, value: () => void this.abort() },
    ]
  }
  /** the project on screen */
  get at() { return this.root }
  private id(path: string, root = this.root) { return key(root) + '\n' + path }
  private task(path = this.path) { return this.works.get(this.id(path)) }
  /** Typed text of a file that is in conflict no longer: something outside of Lane ended that. */
  private stale(path = this.path) { return !!path && !this.files.includes(path) && !!this.task(path)?.typed }
  /** The files with typed text that is saved nowhere, of all projects. */
  typed() { this.keep(); return [...this.works.values()].filter(w => w.typed).map(w => fullPath(this.model.of(w.root)?.top ?? w.root, w.path)) }
  private get svn() { return this.model.of(this.root)?.way === 'svn' }
  async open(root: string, path = '') {
    // What was typed for another project stays, until that one is looked at again.
    if (!same(root, this.root)) { this.keep(); this.reset(); this.root = root }
    await this.refresh(path)
  }
  /** Whether typed text of a project is kept here. */
  left(root: string) { this.keep(); return [...this.works.values()].some(w => w.typed && same(w.root, root)) }
  /** Shows what was typed for a merge that is over. */
  async rest(root: string) { await this.seeing; if (!same(root, this.root)) { this.keep(); this.reset(); this.root = root } await this.again() }
  private seeing: Promise<void> | null = null
  /** Something may have happened outside: the merge given up, a file solved or changed. Asked twice at once, it looks once. */
  again() { return this.seeing ??= this.lookAgain().finally(() => { this.seeing = null }) }
  private async lookAgain() {
    const root = this.root
    if (!root || this.working) return
    const state = await this.model.look(root)
    if (this.working || !same(root, this.root)) return
    if (state.error) { this.say(state.error); return }
    if (state.changes.some(c => c.kind === 'conflict') || state.busy) { await this.refresh('', state); return }
    this.keep()
    const mine = [...this.works.values()].filter(w => same(w.root, root) && w.typed)
    if (!mine.length) { this.over(); this.leave('밖에서 병합이 끝났거나 취소되어 변경 화면으로 돌아왔습니다.'); return }
    this.files = []
    await this.show(mine.find(w => w.path === this.path)?.path ?? mine[0]!.path)
  }
  /** Something failed: the conflict may have ended outside meanwhile. While it is there still, the reason stays on screen. */
  private async recheck() {
    const { root, path } = this, state = await this.model.look(root).catch(() => null)
    if (state && !state.error && same(root, this.root) && path === this.path && !state.changes.some(c => c.kind === 'conflict' && c.path === path)) await this.again()
  }
  /** Reads which files are left, and shows one of them. */
  private async refresh(path = '', known?: State) {
    const root = this.root, state = known ?? await this.model.look(root)
    if (!same(root, this.root)) return
    if (state.error) { this.say(state.error); return }
    const left = state.changes.filter(c => c.kind === 'conflict').map(c => c.path)
    // A file that is in conflict again is a new case.
    for (const p of left) if (this.done.delete(p)) this.works.delete(this.id(p))
    for (const p of this.files) if (!left.includes(p) && !this.done.has(p)) this.done.set(p, '해결됨')
    if (state.way === 'git' && state.busy) try { for (const p of await this.model.need.vcs.merged(root)) if (!this.done.has(p) && !left.includes(p)) this.done.set(p, '자동 병합됨') } catch (e) { this.say(errorText(e)) }
    if (!same(root, this.root)) return
    this.files = left
    this.keep()
    await this.show(left.includes(path) ? path : left.includes(this.path) || this.stale() ? this.path : left[0] ?? '')
  }
  /** Takes over what is in the result, for the file it was filled with. */
  private keep() { const w = this.filled ? this.task(this.filled) : undefined; if (w && this.result && !w.whole) w.text = this.result.text() }
  private async show(path: string) {
    this.keep()
    this.path = path
    this.say('')
    // Never the text of one file below the name of another.
    if (this.filled !== path) this.wipe()
    this.loading = !!path && this.filled !== path
    this.draw()
    if (!path) { this.latest.cancel(); return }
    let failed = false
    try {
      const old = this.task(path), stale = this.stale(path)
      const got = await this.latest.run(async () => {
        const panes = this.panes ??= await this.loadPanes()
        return { panes, c: stale && old ? old.conflict : await (this.svn ? this.model.need.vcs.svn : this.model.need.host.git).conflict(this.root, path) as Clash }
      })
      if (got === OLD) return
      this.keep()
      const { panes, c } = got, had = this.task(path)
      let work = had
      if (stale && had) had.note = '이 파일의 충돌은 밖에서 끝났습니다. 결과에 직접 쓴 내용은 아직 어디에도 저장되지 않았습니다. 필요하면 복사해 두세요.'
      else if (had?.typed) {
        // Typed text is never thrown away unasked, whatever became of the file meanwhile.
        const { ours, theirs, disk, state } = had.conflict
        if (ours !== c.ours || theirs !== c.theirs) work = { ...this.start(path, c), how: '', text: had.text, typed: true, marks: [], note: '양쪽 내용이 그 사이에 바뀌었습니다. 결과에는 전에 직접 쓴 내용이 그대로 있습니다. 새로 합치려면 위에서 적용할 쪽을 고르세요.' }
        else if (disk !== c.disk || (state ?? '') !== (c.state ?? '')) { had.conflict = c; had.note = '디스크의 파일이 밖에서 바뀌었습니다. 결과에는 여기서 직접 쓴 내용이 그대로 있습니다. 해결 완료를 누르면 이 내용이 디스크의 파일을 대신합니다.' }
      } else if (!had || had.conflict.ours !== c.ours || had.conflict.theirs !== c.theirs || had.conflict.disk !== c.disk || (had.conflict.state ?? '') !== (c.state ?? '')) work = this.start(path, c)
      if (!work) return
      this.works.set(this.id(path), work)
      if (work !== had || this.filled !== path) this.fill(panes, work)
      this.say(work.note)
    } catch (e) { if (!this.task(path)?.typed || this.filled !== path) this.wipe(); this.say(errorText(e)); failed = true }
    this.loading = false
    this.draw()
    if (failed && !this.working) await this.recheck()
  }
  private start(path: string, c: Clash): Work {
    const mine = c.note.includes('내 브랜치') && c.note.includes('지운'), theirs = c.note.includes('상대 브랜치') && c.note.includes('지운'), gone = mine && theirs ? 'both' : mine ? 'mine' : theirs ? 'theirs' : ''
    const whole = !!c.note, given = c.parts?.length ? c.parts : null, state = c.state ?? 'typed'
    // The marks on disk count only when the merge's own are not there any more, and only when neither side has such lines itself.
    const own = whole || given && state !== 'typed' || leftMark(c.ours) || leftMark(c.theirs) ? null : cut(c.disk), ready = whole ? null : given && state !== 'typed' ? given : own
    const both = ready && settle(ready, 'both')
    const note = whole || !state ? ''
      : state === 'gone' ? given ? '디스크에서 이 파일이 지워져 있어 양쪽 내용으로 결과를 다시 만들었습니다. 해결 완료를 누르면 파일도 다시 만듭니다.' : '디스크에서 이 파일이 지워져 있고 결과를 저절로 만들 수도 없습니다. 양쪽을 보고 결과를 직접 쓰세요.'
      : state === 'broken' ? given ? '디스크의 파일에 읽을 수 없는 글자가 있어 양쪽 내용으로 결과를 다시 만들었습니다. 파일에 직접 고친 것이 있었다면 여기에는 없으니 확인하세요.' : '디스크의 파일에 읽을 수 없는 글자가 있습니다. 양쪽을 보고 결과를 직접 쓰세요.'
      : ready ? '' : leftMark(c.disk, c.ours, c.theirs) ? `파일의 표시만으로는 어디까지가 내 것인지 가를 수 없어 저절로 적용하지 않았습니다. ${given ? '위에서 적용할 쪽을 고르면 양쪽 내용으로 새로 만듭니다.' : '결과를 직접 고치세요.'}`
      : '디스크의 파일에 충돌 표시가 없습니다. 결과는 지금 디스크에 있는 내용입니다. 상대 쪽 내용이 빠지지 않았는지 견주어 보세요.'
    return { root: this.root, path, conflict: c, how: both ? 'both' : '', text: both ? both.text : c.disk, marks: both ? both.marks : [], parts: ready ?? given, typed: false, note, whole, gone, tree: this.svn && whole && !c.ours && !c.theirs && c.note.includes('이동이나 삭제') }
  }
  private wipe() { for (const v of this.views) v.destroy(); this.views = []; this.result = null; this.filled = ''; for (const b of this.bodies) b.replaceChildren() }
  private fill(panes: Panes, w: Work) {
    this.wipe()
    this.filled = w.path
    const c = w.conflict, file = fullPath(this.model.of(this.root)?.top ?? this.root, w.path), says = (i: number, text: string) => this.bodies[i]!.append(h('p', { class: 'vc-empty' }, text))
    const gone = (who: 'mine' | 'theirs') => w.gone === who || w.gone === 'both'
    const unread = w.whole && !w.gone, differ = w.whole ? { a: [], b: [] } : panes.differ(c.ours, c.theirs)
    const side = (i: number, who: 'mine' | 'theirs', label: string, text: string, marks: [number, number][]) => { if (gone(who)) says(i, '이쪽에서는 이 파일을 지웠습니다.'); else if (unread) says(i, c.note); else this.views.push(panes.pane(this.bodies[i]!, file, label, text, marks)) }
    side(0, 'mine', '내 브랜치', c.ours, differ.a)
    side(2, 'theirs', '상대 브랜치', c.theirs, differ.b)
    if (w.whole) this.drawWhole(w)
    else { this.result = panes.pane(this.bodies[1]!, file, '결과', w.text, w.marks, () => this.written(w)); this.views.push(this.result) }
  }
  private drawWhole(w: Work) {
    const taken = w.how === 'mine' ? '내 것' : '상대 것', gone = w.gone === 'both' || w.gone === w.how
    this.bodies[1]!.replaceChildren(h('p', { class: 'vc-empty' }, w.tree ? '파일 내용이 아니라 이동이나 삭제가 부딪혔습니다. 폴더를 원하는 상태로 만든 뒤 해결 완료를 누르면 그대로 해결됩니다.'
      : w.gone === 'both' ? '양쪽에서 모두 지우거나 옮긴 파일입니다. 해결 완료를 누르면 이 이름의 파일은 지워집니다.' : !w.how ? '줄 단위로 합칠 수 없는 파일입니다. 위에서 어느 쪽을 쓸지 고르세요.' : gone ? `${taken}을 씁니다. 해결 완료를 누르면 이 파일이 지워집니다.` : `${taken}을 씁니다. 해결 완료를 누르면 그쪽 파일이 그대로 남습니다.`))
  }
  private written(w: Work) { if (this.setting) return; const first = !w.typed; w.typed = true; if (w.how || first) { w.how = ''; this.draw() } }
  /** Settles all conflicts of the file one way. Text that was typed in is asked about first. */
  private choose(how: Side) { void (async () => {
    const path = this.path, w = this.task()
    if (!w || this.filled !== path || this.loading || w.how === how || this.working) return
    if (w.whole) { w.how = how; this.drawWhole(w); this.say(''); this.draw(); return }
    const { parts } = w
    if (!parts) { this.say('어디까지가 내 것이고 상대 것인지 가를 수 없어 한 번에 적용할 수 없습니다. 결과를 직접 고치세요.'); return }
    if (w.typed && !await sure('직접 고친 결과를 버릴까요?', `${base(path)}의 결과를 직접 고쳤습니다. 새로 적용하면 그 내용이 사라집니다.`, '새로 적용')) return
    if (!w.typed && !w.how && !await sure('결과를 새로 만들까요?', `${base(path)}의 결과를 양쪽 내용으로 새로 만듭니다. 디스크의 파일에 직접 고쳐 둔 것이 있으면 결과에서 빠집니다.`, '새로 적용')) return
    if (this.filled !== path || this.path !== path || this.task() !== w || !this.result) return
    const s = settle(parts, how)
    this.setting = true
    try { this.result.set(s.text, s.marks) } finally { this.setting = false }
    w.how = how; w.text = s.text; w.marks = s.marks; w.typed = false; w.note = ''
    this.say(''); this.draw()
  })() }
  private say(text: string) { this.why.textContent = text; this.why.hidden = !text }
  private draw() {
    const w = this.task(), c = w?.conflict, n = this.files.length, state = this.model.of(this.root), stale = this.stale(), over = stale && !n && !state?.busy
    this.info.replaceChildren(...over ? [h('b', null, base(this.path)), h('span', null, '밖에서 병합이 끝났거나 취소되었습니다. 저장하지 않은 결과만 남아 있습니다.')]
      : this.path ? [h('b', null, base(this.path)), h('span', null, `${c ? `${josa(c.theirName, '을')} ${c.ourName}에 합치는 중입니다. ` : this.loading ? '읽는 중… ' : ''}충돌한 파일 ${n}개가 남았습니다.`)] : [h('span', null, state?.busy ? '남은 충돌이 없습니다. 해결 완료를 누르면 병합 커밋을 만듭니다.' : '남은 충돌이 없습니다.')])
    this.sign.replaceChildren(n || over ? warnIcon() : testIcon())
    this.stop.textContent = over ? '돌아가기' : this.later ? '나중에 하기' : '병합 취소'
    this.stop.title = over ? '변경 화면으로 돌아갑니다.' : this.svn ? 'SVN은 받은 내용을 한 번에 되돌리지 못합니다. 충돌을 남겨 둔 채 돌아갑니다.' : this.later ? '충돌을 남겨 둔 채 돌아갑니다.' : '병합하기 전으로 돌아갑니다.'
    this.go.textContent = '해결 완료'
    this.go.title = this.loading ? '파일을 읽는 중입니다.' : over || stale && n ? '충돌이 남아 있지 않은 파일입니다.' : this.svn ? '이 파일을 Mark Resolved로 처리합니다.' : n > 1 ? '이 파일을 해결한 것으로 표시하고 다음 파일로 갑니다.' : '이 파일을 해결한 것으로 표시하고 병합을 마칩니다.'
    this.stop.disabled = this.working
    // Only the file that is on screen can be done with, never the one that was there a moment ago.
    this.go.disabled = this.working || this.loading || over || stale && n > 0 || !!this.path && this.filled !== this.path
    this.bodies[1]!.inert = this.working
    const head = (i: number, name: string, who: string) => this.heads[i]!.replaceChildren(name, h('span', { class: 'side vc-who', title: who }, who))
    head(0, '내 브랜치', c?.ourName ?? ''); head(1, '결과', w && !w.whole ? '바로 편집할 수 있음' : ''); head(2, '상대 브랜치', c?.theirName ?? '')
    this.hows.forEach((b, i) => {
      const how = names[i]![0]
      b.classList.toggle('on', w?.how === how); b.setAttribute('aria-pressed', String(w?.how === how))
      b.disabled = this.working || this.loading || stale || !w || !w.whole && !w.parts || w.tree || w.gone === 'both' || w.whole && how === 'both'
      b.title = w?.whole && how === 'both' ? '지웠거나 텍스트가 아닌 파일은 한쪽만 고를 수 있습니다.' : w && !w.whole && !w.parts ? '어디까지가 내 것인지 가를 수 없어 적용할 수 없습니다.' : ''
    })
    const row = (p: string, state: string, open: boolean) => h('div', { class: p === this.path ? 'vc-tr on' : 'vc-tr', role: 'option', tabindex: open ? '0' : null, 'aria-selected': String(p === this.path), title: p,
      onclick: () => { if (open && this.working) this.next = p; else if (open && p !== this.path) void this.show(p); else if (!open) this.say(`${base(p)}: ${state === '자동 병합됨' ? '충돌 없이 합쳐져' : '이미 해결해'} 고를 것이 없습니다. 바뀐 내용은 형상관리의 변경 목록에서 봅니다.`) }, onkeydown: (e: KeyboardEvent) => { if (open && e.key === 'Enter') { if (this.working) this.next = p; else if (p !== this.path) void this.show(p) } } },
      h('span', { class: 'name' }, base(p)), h('span', null, p.includes('/') ? folder(p) : '/'), h('span', { class: 'vc-state' }, open ? warnIcon(14) : testIcon(14), state))
    this.table.replaceChildren(...this.files.map(p => row(p, p === this.path ? '해결 중' : '충돌', true)), ...[...this.done].slice(0, 300).map(([p, s]) => this.stale(p) ? row(p, '밖에서 끝남, 쓴 내용 있음', true) : row(p, s, false)),
      ...this.path && stale && !this.done.has(this.path) ? [row(this.path, '밖에서 끝남, 쓴 내용 있음', true)] : [])
  }

  /** There is no merge that could be given up: only the conflicts are there. */
  private get later() { return this.svn || this.model.of(this.root)?.busy !== '병합' }
  private async work(job: () => Promise<void>) {
    if (this.working) return
    this.working = true; this.next = ''; this.draw()
    let why = ''
    try { await job() } catch (e) { this.say(why = errorText(e)) } finally { this.working = false; this.draw() }
    if (why) await this.recheck()
    else if (this.next && this.next !== this.path && this.files.includes(this.next) && this.el.isConnected) await this.show(this.next)
  }
  private finish() {
    return this.work(async () => {
      const { need } = this.model, path = this.stale() ? '' : this.path, root = this.root, w = this.task(path), svn = this.svn, side = svn ? need.vcs.svn : need.vcs
      if (path) {
        if (!w || this.loading || this.filled !== path) { this.say('이 파일의 충돌을 아직 읽지 못했습니다.'); return }
        this.keep()
        const at = w.whole ? 0 : leftMark(w.text, w.conflict.ours, w.conflict.theirs)
        if (at) { this.say(`결과 ${at}번째 줄에 충돌 표시가 남아 있어 완료할 수 없습니다. 표시를 지우거나 위에서 적용할 쪽을 고르세요.`); return }
        if (w.whole && !w.tree && w.gone !== 'both' && !w.how) { this.say('어느 쪽을 쓸지 고르지 않아 완료할 수 없습니다.'); return }
        if (!w.whole && !w.text.trim() && (w.conflict.ours.trim() || w.conflict.theirs.trim()) && !await sure('빈 파일로 저장할까요?', `${base(path)}의 결과가 비어 있습니다. 양쪽의 내용이 모두 사라진 파일이 남습니다.`, '빈 파일로 저장')) return
        if (!await savedFirst(need, fullPath(this.model.of(root)?.top ?? root, path), '충돌 해결')) return
        if (w.tree) await need.vcs.svn.resolve(root, path, null)
        else if (w.gone === 'both') await need.host.git.resolve(root, path, null)
        else if (w.whole) await side.take(root, path, w.how === 'theirs')
        else await (svn ? need.vcs.svn : need.host.git).resolve(root, path, w.text)
        this.done.set(path, '해결됨'); this.works.delete(this.id(path)); this.wipe()
        this.files = this.files.filter(p => p !== path)
        void need.touched()
        if (this.files.length) { await this.refresh(); need.tell(`${base(path)}의 충돌을 해결했습니다. ${this.files.length}개가 남았습니다.`); return }
      }
      const state = await this.model.look(root)
      if (state.changes.some(c => c.kind === 'conflict')) { await this.refresh(); this.say('아직 해결하지 않은 충돌이 있어 완료할 수 없습니다.'); return }
      const lost = [...this.works.values()].filter(x => same(x.root, root) && x.typed)
      if (lost.length && !await sure('저장하지 않은 결과를 버릴까요?', `${few(lost.map(x => x.path))}\n\n밖에서 충돌이 끝난 파일에 직접 쓴 내용이 있습니다. 병합을 마치면 그 내용이 사라집니다.`, '버리고 마치기')) { await this.refresh(); return }
      if (state.busy === '병합') { await need.host.git.finishMerge(root); await this.model.look(root) }
      this.over()
      this.leave(svn ? '충돌을 모두 해결했습니다 (Mark Resolved). 아직 커밋하지는 않았습니다.' : state.busy === '병합' ? '충돌을 해결하고 병합을 마쳤습니다.' : state.busy ? `충돌을 해결했습니다. ${state.busy} 작업은 명령줄에서 마치세요.` : '충돌을 해결했습니다.')
    })
  }
  private abort() {
    return this.work(async () => {
      const { need } = this.model, root = this.root
      this.keep()
      if (this.stale() && !this.files.length && !this.model.of(root)?.busy) {
        if (await sure('직접 쓴 결과를 버릴까요?', '저장하지 않은 병합 결과가 사라집니다. 필요하면 먼저 복사해 두세요.', '버리고 돌아가기')) { this.over(); this.leave('') }
        return
      }
      if (this.later) { this.leave('충돌이 남아 있습니다. 해결하기 전에는 커밋할 수 없습니다.'); return }
      if (!await sure('병합을 취소할까요?', '병합하기 전으로 돌아갑니다. 지금까지 해결한 내용과 결과에 직접 고친 내용이 사라집니다.', '되돌리기')) return
      if (!await savedFirst(need, root, '병합 취소')) return
      await need.host.git.abortMerge(root)
      void need.touched()
      this.over()
      this.leave('병합을 취소했습니다.')
    })
  }
  /** Takes the project off the screen; what was typed for it stays. */
  private reset() { this.latest.cancel(); this.loading = false; this.wipe(); this.path = ''; this.files = []; this.done.clear(); this.say('') }
  /** The conflicts of the project are done with. */
  private over() { const root = this.root; this.reset(); for (const [k, w] of this.works) if (same(w.root, root)) this.works.delete(k) }
  /** Gives the texts back. */
  dispose() { this.reset(); this.works.clear(); this.root = '' }
}
