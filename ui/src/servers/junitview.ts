import type { Panel } from '../bottom'
import { h } from '../dom'
import { badge, failIcon, runIcon, testIcon } from '../icons'
import { sign, openMenu, twist } from './parts'
import { shortTrace } from './scan'
import type { TestNode, Tests } from './tests'

export interface JunitNeeds { tests: Tests; fail(e: unknown): void; go(n: TestNode): void; /** a file by its name, as it stands in a trace */ open(name: string, line: number): void }
/** Results of tests: buttons, numbers, the tree, and what went wrong with the chosen one. */
export class JunitView implements Panel {
  readonly id = 'junit'
  readonly title = 'JUnit'
  private head = h('div', { class: 'ju-head' })
  private tree = h('div', { class: 'ju-tree', role: 'tree', 'aria-label': '테스트', tabindex: '0' })
  private trace = h('div', { class: 'ju-trace' })
  readonly el = h('div', { class: 'view ju' }, h('div', { class: 'ju-in' }, this.head, this.tree, this.trace))
  private frame = 0
  constructor(private need: JunitNeeds) {
    // Hundreds of results may come in one moment; they are drawn together.
    need.tests.watch.add(() => { this.frame ||= requestAnimationFrame(() => { this.frame = 0; this.draw() }) })
    this.tree.addEventListener('keydown', e => this.key(e))
    this.draw()
  }
  shown() { this.draw() }
  private do(run: () => unknown) { return () => void (async () => { try { await run() } catch (e) { this.need.fail(e) } })() }
  private rows() { const all: { n: TestNode; deep: number }[] = [], add = (n: TestNode, deep: number) => { all.push({ n, deep }); if (n.open) for (const k of n.kids) add(k, deep + 1) }; for (const n of this.need.tests.roots) add(n, 0); return all }
  private choose(n: TestNode) { this.need.tests.chosen = n; this.draw() }
  private key(e: KeyboardEvent) {
    const rows = this.rows(), i = rows.findIndex(r => r.n === this.need.tests.chosen), n = rows[i]?.n
    const to = e.key === 'ArrowDown' ? rows[i + 1] : e.key === 'ArrowUp' ? rows[i - 1] : undefined
    if (to) this.choose(to.n)
    else if (n?.kids.length && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { n.open = e.key === 'ArrowRight'; this.draw() }
    else if (n && e.key === 'Enter') this.need.go(n)
    else return
    e.preventDefault()
    this.tree.querySelector('.on')?.scrollIntoView?.({ block: 'nearest' })
  }
  private menu(n: TestNode, e: MouseEvent) {
    e.preventDefault(); this.choose(n)
    const t = this.need.tests, busy = t.running ? '테스트가 실행 중입니다.' : ''
    openMenu('테스트 메뉴', [{ text: '실행', icon: sign('play'), off: busy, run: () => t.runNode(n) }, { text: '디버그', icon: sign('bug'), off: busy, run: () => t.runNode(n, true) }, { text: '소스 열기', run: () => this.need.go(n) }, null, { text: '실패만 디버그', off: busy || (t.failed.length ? '' : '실패한 테스트가 없습니다.'), run: () => t.runFailed(true) }, { text: '모든 테스트 실행', off: busy, run: () => t.runAll() }], { x: e.clientX, y: e.clientY }, x => this.need.fail(x))
  }
  /** A parent is as good as the worst inside it. */
  private state(n: TestNode): TestNode['state'] { if (n.state === 'error' || n.state === 'fail' || !n.suite) return n.state; const kids = n.kids.map(k => this.state(k)); return kids.includes('error') ? 'error' : kids.includes('fail') ? 'fail' : this.need.tests.running && (kids.includes('run') || kids.includes('') && kids.some(Boolean)) ? 'run' : n.state || (kids.length && kids.every(k => k === 'ok' || k === 'skip') ? 'ok' : '') }

  draw() {
    const t = this.need.tests, c = t.counts, part = (n: number) => c.total ? `width:${100 * n / c.total}%` : 'width:0'
    this.head.replaceChildren(h('div', { class: 'ju-buttons' }, t.running ? h('button', { class: 'button', onclick: this.do(() => t.stop()) }, sign('stop'), '멈추기') : h('button', { class: 'button', title: t.roots.length ? '마지막에 실행한 테스트를 다시 실행합니다' : '모든 테스트를 실행합니다', onclick: this.do(() => t.again()) }, sign('refresh'), '다시 실행'), h('button', { class: 'button', disabled: t.running || !t.failed.length, onclick: this.do(() => t.runFailed()) }, runIcon(14), '실패만 실행')),
      ...t.roots.length || t.running ? [h('div', { class: 'ju-counts', role: 'status' }, h('span', null, `Runs: ${c.runs}/${c.total}${c.skipped ? ` (${c.skipped} skipped)` : ''}`), h('span', { class: c.errors ? 'red ju-bad' : '' }, `Errors: ${c.errors}`), h('span', { class: c.failures ? 'red ju-bad' : '' }, `Failures: ${c.failures}`)),
        h('div', { class: c.errors || c.failures ? 'ju-bar bad' : 'ju-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(c.total), 'aria-valuenow': String(c.passed), 'aria-label': '통과한 비율' }, h('span', { style: part(c.passed) }))] : [])
    const rows = this.rows(), at = this.tree.scrollTop, look = { ok: ['check', 'ju-ok', '통과'], fail: ['close', 'ju-fail', '실패'], error: ['warn', 'ju-fail', '오류'], skip: ['forward', 'ju-skip', '건너뜀'], run: ['play', 'ju-run', '실행 중'], '': ['next', 'ju-skip', t.running ? '기다림' : '실행 안 함'] } as const
    this.tree.replaceChildren(...rows.slice(0, 5000).map(({ n, deep }) => {
      const s = this.state(n), [name, tone, says] = look[s]
      return h('div', { class: n === t.chosen ? 'sv-row on' : 'sv-row', role: 'treeitem', 'aria-selected': String(n === t.chosen), 'aria-expanded': n.kids.length ? String(n.open) : null, style: `padding-left:${6 + deep * 16}px`, title: `${n.name}: ${says}${n.state === 'skip' && n.message ? ` (${n.message})` : ''}`,
        onclick: () => { if (n.kids.length) n.open = !n.open; this.choose(n) }, ondblclick: () => { if (!n.kids.length) this.need.go(n) }, oncontextmenu: (e: MouseEvent) => this.menu(n, e) }, n.kids.length ? twist(n.open) : h('span', { class: 'twist' }), h('span', { class: tone, title: says }, n.kids.length && s !== 'run' ? badge('J', '#667085') : s === 'ok' ? testIcon(14) : s === 'fail' || s === 'error' ? failIcon(14) : sign(name)), h('span', { class: 'name' }, n.name), n.state && n.state !== 'run' ? h('span', { class: 'side' }, `${(n.ms / 1000).toFixed(3)}s`) : null)
    }), ...rows.length > 5000 ? [h('div', { class: 'xnote' }, `외 ${rows.length - 5000}줄. 클래스를 접으면 보입니다.`)] : [])
    if (!rows.length) this.tree.replaceChildren(h('div', { class: 'xnote' }, t.note || (t.running ? '테스트를 시작하는 중…' : '아직 실행한 테스트가 없습니다. "다시 실행"을 누르면 이 폴더의 모든 테스트를 실행합니다.')))
    else if (t.note) this.tree.append(h('div', { class: 'xnote red' }, t.note))
    this.tree.scrollTop = at
    const n = t.chosen, text = n && (n.state === 'fail' || n.state === 'error') ? shortTrace(n.trace) || n.message : n?.state === 'skip' ? `건너뛰었습니다.${n.message ? ` ${n.message}` : ''}` : ''
    this.trace.replaceChildren(h('b', null, 'Failure Trace'), text ? h('pre', { tabindex: '0' }, ...text.split('\n').flatMap(l => {
      const m = /^(.*\()([^():]+\.java):(\d+)(\).*)$/.exec(l)
      return m ? [m[1]!, h('button', { class: 'link', onclick: () => this.need.open(m[2]!, Number(m[3])) }, `${m[2]}:${m[3]}`), m[4]! + '\n'] : [l + '\n']
    })) : h('div', { class: 'side sv-wrap' }, n ? '실패하지 않은 항목입니다.' : '실패한 테스트를 고르면 이유가 나옵니다.'))
  }
}
