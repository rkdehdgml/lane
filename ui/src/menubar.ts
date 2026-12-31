import type { Command } from './commands'
import { h } from './dom'

/** A line of a menu: the text of the mockup and the command behind it; null draws a line between groups. */
export type MenuLine = [text: string, command: string] | null
/** The menus of the mockup, in its words and its order. */
export const MENUS: [name: string, lines: MenuLine[]][] = [
  ['File', [['New Project…', 'newProject'], null, ['Open File…', 'openFile'], ['폴더 또는 프로젝트 열기…', 'folder'], ['Open Projects from File System…', 'openProjects'], ['Switch Workspace…', 'workspace'], null, ['Save', 'save'], ['Save All', 'saveAll'], null, ['Exit', 'exit']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], null, ['Find/Replace…', 'findHere'], ['Content Assist', 'assist'], ['Quick Fix', 'fix']]],
  ['Source', [['Toggle Comment', 'comment'], ['Format', 'format'], ['Organize Imports', 'imports'], ['Generate Getters and Setters…', 'accessors']]],
  ['Refactor', [['Rename…', 'rename'], ['Move…', 'move'], ['Extract Method…', 'extract']]],
  ['Navigate', [['통합 검색', 'everywhere'], ['명령 실행', 'palette'], null, ['Open Type…', 'openType'], ['Open Resource…', 'openResource'], ['컨트롤러·매퍼·JSP 함께 열기', 'chain']]],
  ['Search', [['전체 내용 검색', 'find'], ['References in Workspace', 'uses']]],
  ['Project', [['Clean…', 'clean'], ['Build Automatically', 'autoBuild'], ['형상관리에 연결…', 'share'], ['변경과 커밋', 'changes'], ['이 파일의 형상관리 이력', 'fileHistory'], null, ['테이블로 코드 만들기…', 'crud'], ['Properties', 'properties']]],
  ['Run', [['Run on Server', 'runServer'], ['Debug on Server', 'debugServer'], ['JUnit Test', 'junit'], null, ['HTTP 요청 보내기', 'http'], ['Run Configurations…', 'runConfig']]],
  ['Agent', [['새 세션…', 'newSession'], ['세션 나눠 보기', 'agents'], ['지금 파일을 세션에 보내기', 'sendFile'], null, ['워크플로 시작…', 'workflow'], ['진행 중인 흐름', 'flows'], ['대화방', 'chat'], null, ['계정과 사용량', 'accounts']]],
  ['Window', [['Appearance: 밝은 화면', 'light'], ['Appearance: 어두운 화면', 'dark'], null, ['성능 관리', 'performance'], ['Preferences', 'settings']]],
  ['Help', [['Welcome', 'welcome'], ['플러그인 관리…', 'plugins'], ['팀 설정 적용…', 'teamSetup'], null, ['About', 'about']]],
]
/** Menu lines that have no command yet. A finished program has none. */
export const missing = (commands: Pick<Command, 'id'>[]) => MENUS.flatMap(([m, lines]) => lines.flatMap(l => l && !commands.some(c => c.id === l[1]) ? [`${m} > ${l[0]}`] : []))

export class MenuBar {
  readonly el = h('nav', { class: 'menus', role: 'menubar', 'aria-label': '메뉴' })
  private buttons: HTMLButtonElement[]
  private at = -1
  /** The open list came by moving over its name, so the press that follows must not shut it. */
  private slid = false
  private box: HTMLElement | null = null
  private before: Element | null = null
  constructor(private commands: Command[], private run: (c: Command) => void) {
    this.buttons = MENUS.map(([name], i) => h('button', {
      class: 'menu', role: 'menuitem', 'aria-haspopup': 'menu', 'aria-expanded': 'false', tabindex: i ? '-1' : '0',
      // The editor keeps its place and selection while the mouse goes down here.
      onmousedown: (e: MouseEvent) => { if (e.button) return; e.preventDefault(); const slid = this.slid; this.slid = false; if (this.at === i && !slid) this.shut(); else if (this.at !== i) this.open(i) },
      onmouseenter: () => { if (this.at >= 0 && this.at !== i) { this.open(i); this.slid = true } },
      onclick: (e: MouseEvent) => { if (!e.detail) this.open(i, true) },
      onkeydown: (e: KeyboardEvent) => {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
        if (step) { e.preventDefault(); this.buttons[(i + step + MENUS.length) % MENUS.length]!.focus() }
        if (e.key === 'ArrowDown') { e.preventDefault(); this.open(i, true) }
      },
    }, name))
    this.el.append(...this.buttons)
    window.addEventListener('mousedown', e => { if (this.box && e.target instanceof Node && !this.box.contains(e.target) && !this.el.contains(e.target)) this.shut() }, true)
    window.addEventListener('blur', () => this.shut())
    // Opened with the mouse, the list has no focus: its keys come from wherever the focus still is.
    window.addEventListener('keydown', e => { if (this.box && !(e.target instanceof Node && (this.box.contains(e.target) || this.el.contains(e.target)))) this.press(e) }, true)
    window.addEventListener('resize', () => this.shut())
  }
  get isOpen() { return !!this.box }

  private open(i: number, keys = false) {
    if (this.at < 0) this.before = document.activeElement
    this.clear()
    this.at = i
    const from = this.buttons[i]!, spot = from.getBoundingClientRect(), rows: HTMLElement[] = []
    from.setAttribute('aria-expanded', 'true')
    for (const line of MENUS[i]![1]) {
      const c = line && this.commands.find(c => c.id === line[1])
      if (!line) { if (rows.length && rows.at(-1)!.role !== 'separator') rows.push(h('div', { class: 'mline', role: 'separator' })); continue }
      if (!c) continue
      const off = !!c.when && !c.when()
      rows.push(h('button', { class: 'mitem', role: c.on ? 'menuitemcheckbox' : 'menuitem', 'aria-checked': c.on ? String(c.on()) : null, 'aria-disabled': String(off), 'data-command': c.id, tabindex: '-1', onclick: () => { if (!off) { this.shut(); this.run(c) } }, onmousemove: (e: MouseEvent) => (e.currentTarget as HTMLElement).focus({ preventScroll: true }) },
        h('span', { class: 'mtick' }, c.on?.() ? '✓' : ''), h('span', { class: 'name' }, line[0]), (c.keys || c.shown) && h('kbd', null, c.keys || c.shown!)))
    }
    this.box = h('div', { class: 'menubox', role: 'menu', 'aria-label': MENUS[i]![0], style: `left:${Math.round(spot.left)}px;top:${Math.round(spot.bottom + 4)}px`, onkeydown: (e: KeyboardEvent) => this.press(e) }, ...rows)
    document.body.append(this.box)
    if (keys) this.items()[0]?.focus()
  }
  private items() { return [...this.box?.querySelectorAll<HTMLElement>('.mitem') ?? []] }
  private press(e: KeyboardEvent) {
    const all = this.items(), on = all.indexOf(document.activeElement as HTMLElement), n = all.length
    const to = e.key === 'ArrowDown' ? (on + 1) % n : e.key === 'ArrowUp' ? (on - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    const side = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (to >= 0) all[to]?.focus()
    else if (side) this.open((this.at + side + MENUS.length) % MENUS.length, true)
    else if (e.key === 'Escape' || e.key === 'Tab') this.shut()
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  private clear() { this.box?.remove(); this.box = null; if (this.at >= 0) this.buttons[this.at]!.setAttribute('aria-expanded', 'false') }
  shut() {
    if (this.at < 0) return
    this.clear()
    this.at = -1
    this.slid = false
    if (this.before instanceof HTMLElement && this.before.isConnected) this.before.focus({ preventScroll: true })
    this.before = null
  }
}
