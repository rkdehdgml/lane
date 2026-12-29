import { h } from '../dom'
import { icon } from '../icons'
import { dots } from '../popup'
import { ask, askText } from '../layers'
import { base, folder, inside, key, same } from '../paths'
import { errorText, type Entry, type FileText } from '../types'
import type { Core } from './core'
import { button, sessionRow } from './marks'
import { boxed, front, markdown } from './md'
import type { Session } from './session'

interface Note { name: string; path: string; dir: string }
const MOST = 3000
/** Markdown files in a folder that the person chose; nothing else is ever looked for. */
export class Notes {
  private notes: Note[] = []
  private folders: string[] = []
  private shut = new Set<string>()
  private file: FileText | null = null
  private editing: HTMLTextAreaElement | null = null
  private read = ''
  /** the vault that is being read */
  private reading: string | null = null
  /** what is being written; everything else about the note waits for it */
  private saving: Promise<void> | null = null
  /** the note that was asked for last is being read */
  private opening: Promise<void> | null = null
  private turn = 0
  private wasEditing = false
  private wrong = ''
  private find = h('input', { type: 'text', class: 'field', placeholder: '노트 검색', 'aria-label': '노트 검색', spellcheck: 'false', oninput: () => this.drawTree() })
  private tree = h('div', { class: 'ag-list ag-notes' })
  private foot = h('div', { class: 'ag-foot ag-calm' })
  private head = h('div', { class: 'phead' })
  private body = h('article', { class: 'ag-article scroll' })
  private work = h('div', { class: 'ag-form ag-pad' })
  readonly el = h('div', { class: 'ag-page' },
    h('section', { class: 'panel ag-w280', 'aria-label': '옵시디언 보관함' }, h('div', { class: 'phead' }, icon('note'), '옵시디언 보관함', h('span', { class: 'gap' }), dots('보관함 메뉴', () => [{ text: '새 노트…', off: !this.vault, value: () => this.core.go(() => this.add()) }, { text: '다시 읽기', off: !this.vault, value: () => this.core.go(() => this.load()) }])), h('div', { class: 'ag-find' }, this.find), this.tree, this.foot),
    h('section', { class: 'panel ag-grow', 'aria-label': '노트' }, this.head, this.body),
    h('section', { class: 'panel ag-w270', 'aria-label': '이어진 작업' }, h('div', { class: 'phead' }, icon('link'), '이어진 작업', h('span', { class: 'gap' }), dots('이어진 작업 메뉴', () => [{ text: '세션 전체 보기', value: () => this.core.need.show('agents') }, { text: '워크플로 보기', value: () => this.core.need.show('workflow') }])), this.work))
  constructor(private core: Core, private to: { session(note: { name: string; path: string; text: string }): void; flow(about: { name: string; text: string }): void; open(s: Session): void }) {}
  private get vault() { return this.core.prefs.now.vault }
  get dirty() { return !!this.editing && !!this.file && this.editing.value !== this.file.text }
  shown() { this.core.go(() => this.load()); this.draw(true) }
  async load() {
    const vault = this.reading = this.vault, notes: Note[] = [], folders: string[] = []
    this.wrong = ''
    if (vault) {
      const walk = async (dir: string, deep: number): Promise<void> => {
        const all: Entry[] = await this.core.need.files.list(dir, true)
        for (const e of all) {
          if (notes.length >= MOST) return
          if (e.dir) { if (!e.name.startsWith('.') && deep < 8) { folders.push(e.path); await walk(e.path, deep + 1).catch(() => undefined) } } else if (/\.md$/i.test(e.name)) notes.push({ name: e.name.replace(/\.md$/i, ''), path: e.path, dir })
        }
      }
      try { await walk(vault, 0) } catch (e) { this.wrong = `보관함을 읽지 못했습니다. ${errorText(e)}` }
    }
    if (vault !== this.vault) return
    this.notes = notes; this.folders = folders; this.read = vault; this.reading = null
    this.draw(true)
  }
  /** The vault became known, or another window chose one. */
  follow() { if (this.el.isConnected && this.vault !== this.read && this.vault !== this.reading) this.core.go(() => this.load()) }
  /** False when the person stays, also because the note could not be saved. Says so itself, so that nobody has to catch anything. */
  private async leave(): Promise<boolean> {
    await this.saving?.catch(() => undefined)
    if (!this.dirty) return true
    const v = await ask('고치던 노트를 저장할까요?', base(this.file!.path), [{ text: '저장', value: 1, main: true }, { text: '저장 안 함', value: 2 }, { text: '취소', value: 0 }], 0)
    if (v !== 1) return v === 2
    try { await this.save() } catch (e) { this.core.need.tell(errorText(e)); return false }
    return !this.dirty
  }
  /** Asked before the window closes. */
  mayClose() { return this.leave() }
  private async show(path: string) {
    if (!await this.leave()) return
    const turn = ++this.turn, box = this.editing, text = box?.value
    const mine = (async () => {
      const file = await this.core.need.files.read(path)
      // Another note was asked for, or the person wrote on while this one was read.
      if (turn !== this.turn || this.editing !== box || box?.value !== text) return
      this.file = file; this.editing = null; this.draw(true)
    })()
    this.opening = mine
    try { await mine } finally { if (this.opening === mine) this.opening = null }
  }
  /** Runs one writing after the other. */
  private alone(job: () => Promise<void>): Promise<void> {
    const mine = (this.saving ?? Promise.resolve()).catch(() => undefined).then(job).finally(() => { if (this.saving === mine) this.saving = null })
    return this.saving = mine
  }
  private async write(f: FileText, text: string) {
    if (f.readOnly) throw new Error(f.readOnly)
    // Who changed it is only noted where the note tells its author.
    const { author, edited, body } = front(text), now = author && edited !== '나' ? (edited ? text.slice(0, body).replace(/^(edited|고친 사람):.*$/m, '$1: 나') : text.slice(0, body).replace(/\n---([ \t]*\n?)$/, '\nedited: 나\n---$1')) + text.slice(body) : text
    const stamp = await this.core.need.files.save({ ...f, text: now })
    // Another note may be open by now.
    if (this.file && same(this.file.path, f.path)) this.file = { ...f, text: now, stamp }
  }
  private save() {
    return this.alone(async () => {
      const box = this.editing, f = this.file
      if (!box || !f) return
      const text = box.value
      await this.write(f, text.replace(/\r\n?/g, '\n'))
      if (this.editing !== box) return
      // Written on meanwhile: the field stays open with all of it.
      if (box.value === text) this.editing = null
      this.draw(true)
    })
  }
  /** A note is on screen and being written. */
  get editable() { return !!this.editing && this.el.isConnected }
  /** Saves the note that is being written; false when there is none. */
  saveHere() { if (!this.editable) return false; this.core.go(() => this.save()); return true }
  private async choose(path: string) { if (!path || !await this.leave()) return; this.turn++; this.core.setPrefs({ vault: path }); this.file = null; this.editing = null; await this.load() }
  private async ownFolder() {
    const { need } = this.core, root = need.root()
    if (!root) { need.tell('먼저 프로젝트 폴더를 여세요.'); return }
    const there = (await need.files.list(root, true)).find(e => e.dir && e.name.toLowerCase() === 'notes')
    await this.choose(there?.path ?? await need.files.create(root, 'notes', true, ''))
  }
  private async add() {
    if (!await this.leave()) return
    const { need } = this.core, name = await askText('노트 이름', '', '만들기', t => /[\\/:*?"<>|]/.test(t) || t.endsWith('.') ? '파일 이름에 쓸 수 없는 글자가 있습니다.' : t.length > 80 ? '80자까지 쓸 수 있습니다.' : '')
    if (!name) return
    let dir = this.file && inside(this.vault, this.file.path) ? folder(this.file.path) : this.vault
    // Notes of a project lie together, unless the vault is inside that project already.
    if (!this.file && need.root() && !inside(need.root(), this.vault)) { const p = base(need.root()), all = await need.files.list(this.vault, true), at = all.find(e => e.dir && e.name.toLowerCase() === p.toLowerCase()); dir = at?.path ?? await need.files.create(this.vault, p, true, '') }
    const path = await need.files.create(dir, `${name}.md`, false, `---\nauthor: 나\n---\n# ${name}\n\n`)
    this.turn++
    const file = await need.files.read(path)
    this.file = file; this.editing = null
    await this.load()
    if (this.file === file) this.edit()
  }
  private edit() {
    if (this.opening || this.saving) { const wait = [this.opening, this.saving]; this.core.go(async () => { await Promise.allSettled(wait); this.edit() }); return }
    // Never a new field over one with text in it.
    if (!this.file || this.editing) return
    this.editing = h('textarea', { class: 'ag-edit', 'aria-label': '노트 고치기', spellcheck: 'false' }); this.editing.value = this.file.text; this.editing.addEventListener('keydown', e => { if (e.ctrlKey && e.code === 'KeyS') { e.preventDefault(); e.stopPropagation(); this.core.go(() => this.save()) } })
    this.draw(true); this.editing.focus()
  }

  /** A `[[link]]` names a note of the vault, with its folder or without. */
  private wiki(name: string) {
    const want = name.replace(/#.*$/, '').trim().replace(/\\/g, '/').toLowerCase(), hit = this.notes.find(n => n.path.replace(/\\/g, '/').toLowerCase().endsWith(`/${want}.md`))
    if (!want) return
    if (!hit) { this.core.need.tell(`보관함에 '${name}' 노트가 없습니다.`); return }
    this.core.go(() => this.show(hit.path))
  }
  /** Sessions move on more often than notes do; only what belongs to them is drawn again. */
  drawWork() {
    if (!this.el.isConnected) return
    const f = this.file, mine = f ? this.core.sessions.filter(s => s.note && same(s.note, f.path)) : []
    if (!f) { this.work.replaceChildren(h('p', { class: 'dim' }, '노트를 열면 그 노트로 시작한 세션이 여기에 나옵니다.')); return }
    const name = base(f.path).replace(/\.md$/i, ''), text = () => this.file!.text.slice(front(this.file!.text).body)
    this.work.replaceChildren(...mine.map(s => sessionRow(s, false, () => this.to.open(s))), ...mine.length ? [] : [h('p', { class: 'dim' }, '이 노트로 시작한 세션이 없습니다.')],
      button('이 노트로 세션 시작', () => this.to.session({ name, path: this.file!.path, text: text() }), { main: true }), button('워크플로로 보내기', () => this.to.flow({ name, text: text().slice(0, 3000) })))
  }
  private drawTree() {
    const vault = this.vault
    if (!vault) { this.tree.replaceChildren(h('p', { class: 'ag-empty' }, '노트를 둘 폴더를 고르세요. 고른 폴더의 Markdown 파일만 읽습니다.')); return }
    const t = this.find.value.trim().toLowerCase(), out: HTMLElement[] = []
    const row = (n: Note, deep: number) => h('button', { class: this.file && same(this.file.path, n.path) ? 'ag-row on' : 'ag-row', style: `padding-left:${24 + deep * 14}px`, title: n.path, onclick: () => this.core.go(() => this.show(n.path)) }, icon('doc'), h('span', { class: 'name' }, n.name))
    if (t) out.push(...this.notes.filter(n => n.name.toLowerCase().includes(t)).map(n => row(n, 0)))
    else {
      const some = (dir: string) => this.notes.some(n => inside(dir, n.path))
      const walk = (dir: string, deep: number) => {
        for (const f of this.folders.filter(f => key(folder(f)) === key(dir) && some(f))) {
          const open = !this.shut.has(key(f))
          out.push(h('button', { class: 'ag-row', style: `padding-left:${6 + deep * 14}px`, 'aria-expanded': String(open), onclick: () => { if (open) this.shut.add(key(f)); else this.shut.delete(key(f)); this.drawTree() } }, h('span', { class: open ? 'twist open' : 'twist' }, icon('chevron', 12)), icon('folder'), h('span', { class: 'name' }, base(f))))
          if (open) walk(f, deep + 1)
        }
        out.push(...this.notes.filter(n => key(n.dir) === key(dir)).map(n => row(n, deep)))
      }
      walk(vault, 0)
    }
    if (!out.length) out.push(h('p', { class: 'ag-empty' }, this.wrong || (this.read !== vault ? '읽는 중…' : t ? '이름이 맞는 노트가 없습니다.' : '노트가 없습니다. 아래 새 노트를 누르세요.')))
    if (this.notes.length >= MOST) out.push(h('p', { class: 'ag-empty' }, `노트가 많아 ${MOST}개까지만 보입니다.`))
    this.tree.replaceChildren(...out)
  }
  draw(force = false) {
    if (!force && !this.el.isConnected) return
    // The save button of the window follows.
    if (this.wasEditing !== this.editable) { this.wasEditing = this.editable; this.core.changed() }
    const { need } = this.core, f = this.file
    this.drawTree()
    this.foot.replaceChildren(...this.vault ? [button('새 노트', () => this.core.go(() => this.add()), { icon: 'plus' }), button('보관함 바꾸기', () => this.core.go(async () => this.choose(await need.files.pickFolder())), { title: this.vault })]
      : [button('폴더 고르기', () => this.core.go(async () => this.choose(await need.files.pickFolder())), { main: true }), button('프로젝트의 notes 폴더 쓰기', () => this.core.go(() => this.ownFolder()))])
    this.head.replaceChildren(icon('doc'), f ? base(f.path).replace(/\.md$/i, '') : '노트', h('span', { class: 'gap' }), ...!f ? [] : this.editing ? [button('취소', () => this.core.go(async () => { if (this.dirty && !await ask('고친 내용을 버릴까요?', base(f.path), [{ text: '버리기', value: true, main: true }, { text: '계속 고치기', value: false }], false)) return; this.editing = null; this.draw(true) })), button('저장', () => this.core.go(() => this.save()), { main: true })] : [h('button', { class: 'button ag-b ag-plain', disabled: !!f.readOnly, title: f.readOnly || null, onclick: () => this.edit() }, '고치기')], dots('노트 메뉴', () => [{ text: '경로 복사', off: !f, value: () => this.core.go(async () => { await navigator.clipboard.writeText(f!.path); this.core.need.tell('경로를 복사했습니다.') }) }, { text: '편집기에서 열기', off: !f, value: () => this.core.go(async () => { if (await this.leave()) await this.core.need.open({ path: f!.path, line: 0, col: 0 }) }) }]))
    if (this.editing) { if (this.editing.parentElement !== this.body) this.body.replaceChildren(this.editing) }
    else if (!f) this.body.replaceChildren(h('p', { class: 'ag-empty' }, '왼쪽에서 노트를 고르세요.'))
    else {
      const all = markdown(f.text, (n, l) => need.openNamed(n, l), (line, on) => this.core.go(async () => {
        try {
          await this.alone(async () => {
            const now = await need.files.read(f.path), text = now.text.split('\n')[line] === f.text.split('\n')[line] ? boxed(now.text, line, on) : null
            if (text !== null) { await this.write(now, text); return }
            if (this.file && same(this.file.path, f.path) && !this.editing) this.file = now
            throw new Error('노트가 밖에서 바뀌어 다시 읽었습니다. 한 번 더 눌러 주세요.')
          })
        } finally { this.draw(true) }
      }), n => this.wiki(n)), { author, edited } = front(f.text), who = [author && `${author} 작성`, edited && `${edited} 고침`].filter(Boolean).join(', ')
      const by = who ? h('p', { class: 'ag-by' }, who) : null, at = all[0]?.tagName === 'H1' ? 1 : 0
      if (by) all.splice(at, 0, by)
      // Written as a line of the note itself, right below its title.
      else { const line = all[at]; if (at && line?.tagName === 'P' && /^\S.{0,60} 작성(, .{1,60} 고침)?$/.test(line.textContent!.trim())) line.classList.add('ag-by') }
      this.body.replaceChildren(...all)
    }
    this.drawWork()
  }
}
