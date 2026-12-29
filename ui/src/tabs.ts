import type { EditorState, StateEffect, Text, TransactionSpec } from '@codemirror/state'
import { base, folder, key } from './paths'
import { OLD, Latest } from './latest'
import { errorText, type FileText, type Host } from './types'

export type FileInfo = Omit<FileText, 'text'>
export interface Doc {
  path: string; name: string; info: FileInfo
  state: EditorState
  /** The text as it is on disk; shares its memory with `state` until edited. */
  saved: Text
  dirty: boolean
  /** Set when the disk and the tab went different ways. */
  trouble: '' | 'gone' | 'changed'
  /** Must be compared with the disk before it is shown again. */
  stale: boolean
  busy: Promise<unknown> | null
  scroll?: StateEffect<unknown>
}
export interface TabsNeeds {
  host: Pick<Host, 'read' | 'save' | 'list'>
  /** Makes the editor state; loaded late, so that the start screen needs no editor. */
  makeState(file: FileText): Promise<EditorState>
  /** Applies a change through the view if the file is on screen, else on its state. */
  apply(doc: Doc, spec: TransactionSpec): void
  /** Extra parts of a reload: its own undo step, the read-only switch. */
  reloadParts(info: FileInfo): Pick<TransactionSpec, 'effects' | 'annotations'>
  /** `docs` are the unsaved ones about to close. */
  askUnsaved(docs: Doc[]): Promise<'save' | 'drop' | 'cancel'>
  askConflict(doc: Doc): Promise<'reload' | 'cancel'>
  /** The file was removed outside: make it again? Without this the text only stays in its tab. */
  askGone?(doc: Doc): Promise<boolean>
  create?(path: string): Promise<unknown>
  /** The encoding for a file that so far held English letters only and now gets others. */
  encodingFor?(path: string): Promise<string>
  tell(text: string): void
  changed(): void
}

const infoOf = ({ text: _, ...info }: FileText): FileInfo => info

/** The smallest single change that turns one text into the other, so cursor, folds and undo survive a reload. */
export function difference(a: string, b: string) {
  if (a === b) return null
  const max = Math.min(a.length, b.length)
  let from = 0, end = 0
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++
  while (end < max - from && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++
  // Never cut a pair of surrogates in half.
  if (from > 0 && /[\uD800-\uDBFF]/.test(a[from - 1]!)) from--
  if (end > 0 && /[\uDC00-\uDFFF]/.test(a[a.length - end]!)) end--
  return { from, to: a.length - end, insert: b.slice(from, b.length - end) }
}

export class Tabs {
  docs: Doc[] = []
  active: Doc | null = null
  private opening = new Map<string, Promise<Doc | null>>()
  private wanted = new Latest()
  /** Changes when all tabs are thrown away; an answer from before is then ignored. */
  private round = 0
  constructor(private need: TabsNeeds) {}

  find(path: string) { const k = key(path); return this.docs.find(d => key(d.path) === k) }
  get unsaved() { return this.docs.filter(d => d.dirty) }

  /** Opens a file, or finds its tab. Throws the back end's text. Null when overtaken: then something newer is on screen. */
  async open(path: string, show = true): Promise<Doc | null> {
    const doc = this.find(path)
    if (doc) { if (show) { this.wanted.cancel(); this.show(doc) } return doc }
    if (!show) return this.load(path)
    const got = await this.wanted.run(() => this.load(path))
    if (got === OLD || !got) return null
    if (this.docs.includes(got)) this.show(got)
    return got
  }
  private load(path: string): Promise<Doc | null> {
    const k = key(path)
    let job = this.opening.get(k)
    if (!job) {
      const round = this.round
      job = (async () => {
        const file = await this.need.host.read(path)
        const state = await this.need.makeState(file)
        if (round !== this.round) return null
        const there = this.find(file.path || path)
        if (there) return there
        const doc: Doc = { path: file.path || path, name: base(file.path || path), info: infoOf(file), state, saved: state.doc, dirty: false, trouble: '', stale: false, busy: null }
        const at = this.active ? this.docs.indexOf(this.active) + 1 : this.docs.length
        this.docs.splice(at, 0, doc)
        this.need.changed()
        return doc
      })().finally(() => { if (this.opening.get(k) === job) this.opening.delete(k) })
      this.opening.set(k, job)
    }
    return job
  }
  show(doc: Doc) {
    this.active = doc
    this.need.changed()
    if (doc.stale) void this.check(doc)
  }
  step(by: number) {
    if (!this.docs.length) return
    this.wanted.cancel()
    const i = this.active ? this.docs.indexOf(this.active) : 0
    this.show(this.docs[(i + by + this.docs.length) % this.docs.length]!)
  }
  /** A file or folder has another name now. */
  moved(from: string, to: string) {
    const f = key(from)
    for (const d of this.docs) {
      const k = key(d.path)
      if (k !== f && !k.startsWith(f + '\\')) continue
      d.path = to + d.path.slice(from.length)
      d.name = base(d.path)
      d.info = { ...d.info, path: d.path }
    }
    this.need.changed()
  }
  /** After every change of a document. */
  touched(doc: Doc) {
    const dirty = doc.state.doc !== doc.saved && !doc.state.doc.eq(doc.saved)
    if (dirty !== doc.dirty) { doc.dirty = dirty; this.need.changed() }
  }

  /** Runs jobs on one file one after another. */
  private async alone<T>(doc: Doc, job: () => Promise<T>): Promise<T> {
    while (doc.busy) await doc.busy.catch(() => undefined)
    const p = job()
    doc.busy = p
    try { return await p } finally { doc.busy = null }
  }
  /** True when the text on screen at the time is on disk. */
  save(doc: Doc): Promise<boolean> {
    return this.alone(doc, async () => {
      if (!doc.dirty && doc.trouble !== 'gone') return true
      if (doc.info.readOnly) { this.need.tell(`${doc.name}: ${doc.info.readOnly}`); return false }
      const write = async () => {
        // Undo stops at the saved text instead of taking typing from before and after in one step.
        this.need.apply(doc, this.need.reloadParts(doc.info))
        const text = doc.state.doc, plain = /^[\x00-\x7f]*$/
        if (this.need.encodingFor && doc.info.encoding === 'UTF-8' && !doc.info.bom && plain.test(doc.saved.toString()) && !plain.test(text.toString())) { const encoding = await this.need.encodingFor(doc.path).catch(() => ''); if (encoding) doc.info = { ...doc.info, encoding } }
        const stamp = await this.need.host.save({ ...doc.info, text: text.toString() })
        doc.info = { ...doc.info, stamp }
        doc.saved = text
        doc.trouble = ''
        this.touched(doc)
        this.need.changed()
      }
      try { await write(); return true } catch (first) {
        // The reason decides, not the wording: look at the disk.
        let disk: FileText
        try { disk = await this.need.host.read(doc.path) } catch {
          if (!await this.isGone(doc)) { this.need.tell(errorText(first)); return false }
          this.trouble(doc, 'gone')
          if (!this.need.askGone || !this.need.create) { this.need.tell(errorText(first)); return false }
          if (!await this.need.askGone(doc)) return false
          try { await this.need.create(doc.path); doc.info = { ...doc.info, stamp: (await this.need.host.read(doc.path)).stamp }; await write(); return true } catch (e) { this.need.tell(errorText(e)); return false }
        }
        if (disk.stamp === doc.info.stamp) { this.need.tell(errorText(first)); return false }
        if (disk.text === doc.saved.toString() && this.sameForm(doc, disk)) {
          // Only the time stamp moved, nobody's work is lost by writing.
          doc.info = infoOf(disk)
          try { await write(); return true } catch (e) { this.need.tell(errorText(e)); return false }
        }
        this.trouble(doc, 'changed')
        if (await this.need.askConflict(doc) === 'reload') await this.reload(doc)
        return false
      }
    })
  }
  async saveAll(docs = this.unsaved) {
    let ok = true
    for (const d of docs) ok = await this.save(d) && ok
    return ok
  }
  private trouble(doc: Doc, what: Doc['trouble']) { if (doc.trouble !== what) { doc.trouble = what; this.need.changed() } }
  private sameForm(doc: Doc, f: FileText) { return f.encoding === doc.info.encoding && f.bom === doc.info.bom && f.eol === doc.info.eol && f.readOnly === doc.info.readOnly }

  /** Takes the text from the disk; the old text stays reachable with undo. */
  private async reload(doc: Doc, file?: FileText) {
    try { file ??= await this.need.host.read(doc.path) } catch (e) { this.need.tell(errorText(e)); return }
    this.take(doc, file)
  }
  private take(doc: Doc, file: FileText) {
    const changes = difference(doc.state.doc.toString(), file.text)
    doc.info = infoOf(file)
    this.need.apply(doc, { ...changes && { changes }, ...this.need.reloadParts(doc.info) })
    doc.saved = doc.state.doc
    doc.trouble = ''
    this.touched(doc)
    this.need.changed()
  }
  reloadNow(doc: Doc) { return this.alone(doc, () => this.reload(doc)) }

  private async isGone(doc: Doc) {
    try { return !(await this.need.host.list(folder(doc.path), true)).some(e => !e.dir && key(e.path) === key(doc.path)) } catch { return true }
  }
  /** Compares one file with the disk. */
  check(doc: Doc): Promise<void> {
    return this.alone(doc, async () => {
      doc.stale = false
      if (!this.docs.includes(doc)) return
      let disk: FileText
      try { disk = await this.need.host.read(doc.path) } catch {
        // Locked for a moment is not gone: then look again next time.
        if (await this.isGone(doc)) this.trouble(doc, 'gone'); else doc.stale = true
        return
      }
      if (!this.docs.includes(doc)) return
      if (disk.stamp === doc.info.stamp) {
        // The stamp only follows the contents; the read-only attribute can change without it.
        if (disk.readOnly !== doc.info.readOnly) { doc.info = infoOf(disk); this.need.apply(doc, this.need.reloadParts(doc.info)); this.need.changed() }
        this.trouble(doc, '')
        return
      }
      const sameText = disk.text === doc.saved.toString() && this.sameForm(doc, disk)
      if (sameText) { doc.info = infoOf(disk); this.trouble(doc, ''); return }
      if (!doc.dirty) { this.take(doc, disk); return }
      // Ask once; after "cancel" the note above the text stays.
      if (doc.trouble === 'changed') return
      this.trouble(doc, 'changed')
      if (await this.need.askConflict(doc) === 'reload') await this.reload(doc)
    })
  }
  /** On window focus: the file on screen and unsaved ones now, the others when they are shown. */
  async checkAll() {
    for (const d of this.docs) d.stale = true
    for (const d of this.docs.filter(d => d === this.active || d.dirty)) if (d.stale) await this.check(d)
  }

  private asking = false
  /** Closes the tabs, asking about unsaved ones. False when the user stayed or a file could not be saved. */
  async close(docs: Doc[]): Promise<boolean> {
    if (this.asking) return false
    this.asking = true
    try { if (!await this.settle(docs)) return false } finally { this.asking = false }
    for (const d of docs) this.remove(d)
    this.need.changed()
    return true
  }
  /** Asks and saves, closes nothing. */
  private async settle(docs: Doc[]) {
    const unsaved = docs.filter(d => d.dirty)
    if (!unsaved.length) return true
    const answer = await this.need.askUnsaved(unsaved)
    if (answer === 'cancel') return false
    if (answer === 'drop') return true
    // Text typed while it was being saved is unsaved again.
    return await this.saveAll(unsaved) && unsaved.every(d => !d.dirty)
  }
  private remove(doc: Doc) {
    const i = this.docs.indexOf(doc)
    if (i < 0) return
    this.docs.splice(i, 1)
    if (this.active === doc) {
      this.active = this.docs.at(-1) ?? null
      if (this.active?.stale) void this.check(this.active)
    }
  }
  /** Before the program ends. */
  async mayEnd() {
    if (this.asking) return false
    this.asking = true
    try { return await this.settle([...this.docs]) } finally { this.asking = false }
  }
  /** For another folder: asks, then closes everything and drops files still being read. */
  async closeAll() {
    if (!await this.close([...this.docs])) return false
    this.round++
    this.wanted.cancel()
    this.opening.clear()
    return true
  }
}
