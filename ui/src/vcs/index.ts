import './vcs.css'
import { h } from '../dom'
import { key, same } from '../paths'
import type { VcsNeeds } from './host'
import { Merge } from './merge'
import { Model, type State, wayNames } from './model'
import { few, sure } from './parts'
import { share } from './share'
import { View } from './view'
export type { VcsHost, VcsNeeds } from './host'
export { readVcs, type VcsSaved, type Way } from './model'

export type VcsCommand = 'changes' | 'share'
/** What a tree or a status line shows of a project. */
export interface Shown { way: State['way']; /** Git, SVN, 다른 형상관리, 연결 안 함 */ name: string; branch: string; changes: number; conflicts: number; error: string }

/** Version control behind one door: changes and commits, solving conflicts, and tying a project to a tool. Nothing is asked before `look` or `open`. */
export class Vcs {
  private model: Model
  private view: View
  private merge: Merge
  /** the page; it fills the window */
  readonly el = h('div', { class: 'vc-page' })
  readonly commands: Record<VcsCommand, () => void> = { changes: () => void this.open(), share: () => void this.share() }
  /** Called when the tool, the branch or the changed files of a project are known anew. */
  onchange: () => void = () => undefined
  private sharing = false
  constructor(private need: VcsNeeds) {
    const panes = need.panes ?? (async () => (await import('./panes')).panes)
    this.model = new Model(need)
    this.view = new View(this.model, panes, { share: () => void this.share(), merge: path => void this.solve(path) })
    this.merge = new Merge(this.model, panes, say => { this.put(this.view.el); this.view.say(say); this.passing = true; void this.view.refresh() })
    // Not behind the questions about files that changed on disk: the merge may be over.
    window.addEventListener('focus', () => { if (this.el.isConnected && this.el.firstChild === this.merge.el) void this.merge.again().catch(e => console.warn('merge', e)) })
    this.model.onchange = () => this.onchange()
    this.put(this.view.el)
  }
  /** What the merge said when it left has been read once the person comes back to the page. */
  private passing = false
  private forget() { if (this.passing) { this.passing = false; this.view.say('') } }
  /** Only the part in use is in the document. */
  private put(el: HTMLElement) { if (this.el.firstChild !== el) this.el.replaceChildren(el); if (el === this.view.el) this.view.seen() }
  private pick() { const all = this.need.projects(); return all.find(r => same(r, this.view.root)) ?? all[0] ?? '' }

  /** Shows the changes of a project (the last one looked at when none is named), and one of its files. */
  async open(root = this.pick(), path = '') {
    this.forget()
    this.put(this.view.el)
    this.skip = true
    try { this.need.show() } finally { this.skip = false }
    await this.enter(root, path)
    this.others()
  }
  /** Show History of Team: who changed a file or folder, and what. */
  async history(root: string, path: string) {
    this.forget(); this.put(this.view.el); this.skip = true
    try { this.need.show() } finally { this.skip = false }
    await this.view.showHistory(root, path)
    this.others()
  }
  /** The place to write the message of a commit. */
  async commit() { await this.open(); this.view.toMessage() }
  async switchBranch() { await this.open(); if (this.model.of(this.view.root)?.way !== 'git') { this.need.tell('브랜치 전환은 Git 프로젝트에서 합니다. SVN은 형상관리 화면의 Switch를 쓰세요.'); return } await this.view.pickBranch() }
  private skip = false
  /** The page came to the front. */
  shown() { if (this.skip) return; this.forget(); if (this.el.firstChild === this.merge.el) void this.merge.again(); else { void this.enter(this.pick()); this.others() } }
  /** Brings the changes to the screen. What was typed for a merge that ended outside is shown instead: nothing else leads to it. */
  private async enter(root: string, path = '') {
    await this.view.open(root, path)
    const at = this.view.root, s = this.model.of(at)
    if (!same(at, root) || this.el.firstChild !== this.view.el || !s || s.error || s.busy || s.changes.some(c => c.kind === 'conflict') || !this.merge.left(at)) return
    this.put(this.merge.el); await this.merge.rest(at)
  }
  /** The other projects get their names of the tool too. */
  private others() { for (const r of this.need.projects()) if (!same(r, this.view.root) && !this.model.of(r)) void this.model.look(r).then(() => this.view.draw()) }
  /** Conflicts of the project on screen. */
  private async solve(path?: string) { this.put(this.merge.el); await this.merge.open(this.view.root, path) }

  /** Files were saved, projects opened or closed, or the window got the focus. Asks no server and runs no command of the user. */
  async refresh() {
    const roots = this.need.projects()
    this.model.only(roots); this.view.only(roots)
    if (this.el.isConnected && this.el.firstChild === this.view.el) { await this.enter(this.pick()); for (const r of roots) if (!same(r, this.view.root)) await this.model.look(r); this.view.draw() }
    else { if (this.el.firstChild === this.merge.el) await this.merge.again(); for (const r of roots) if (this.el.firstChild !== this.merge.el || !same(r, this.merge.at)) await this.model.look(r) }
  }
  /** The person saved this file in the editor. */
  wrote(path: string) { this.view.wrote.add(key(path)) }
  /** null until the project was looked at. */
  of(root: string): Shown | null { const s = this.model.of(root); return s ? { way: s.way, name: wayNames[s.way], branch: s.branch, changes: s.changes.length, conflicts: s.changes.filter(c => c.kind === 'conflict').length, error: s.error } : null }
  /** M, A, D, R, C or ? for a changed file, else "" */
  mark(path: string) { return this.model.mark(path) }
  /** the project on the page of changes */
  get shownRoot() { return this.view.root }
  branch(root: string) { return this.model.of(root)?.branch ?? '' }

  /** Asks for the tool of a project; afterwards its changes are shown. */
  async share(root = this.pick()) {
    if (!root) { this.need.tell('먼저 프로젝트 폴더를 여세요.'); return }
    if (this.sharing) return
    this.sharing = true
    try { if (await share(this.model, root)) { this.view.fresh(root); await this.open(root); this.onchange() } } finally { this.sharing = false }
  }
  /** To be asked before the window closes or starts anew. Commit messages are kept for the next start; what was typed into the result of a merge would be lost. */
  async mayEnd(): Promise<boolean> {
    this.view.flush()
    const typed = this.merge.typed()
    return !typed.length || await sure('저장하지 않은 병합 결과가 있습니다', `${few(typed)}\n\n결과 칸에 직접 쓴 내용은 해결 완료를 눌러야 파일에 저장됩니다. 지금 닫으면 그 내용이 사라집니다. 병합은 끝나지 않은 채로 남습니다.`, '버리고 닫기')
  }
  /** Takes the texts off the screen and gives their memory back. The page can be opened again. */
  dispose() { this.view.flush(); this.view.dispose(); this.merge.dispose(); this.put(this.view.el) }
}
