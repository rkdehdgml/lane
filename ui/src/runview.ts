import { h } from './dom'
import { icon, type IconName } from './icons'
import { base } from './paths'
import type { Main, Run, Runs, RunSaved } from './runs'
import { errorText, type Place } from './types'

export interface RunViewNeeds {
  runs: Runs
  root(): string
  saved(): RunSaved
  keep(change: Partial<RunSaved>): void
  go(p: Place): void
  show(run: Run): void
  browse(url: string): void
  pickFolder(): Promise<string>
  pickFile(title: string, ext: string): Promise<string>
  askText(title: string, value: string, yes: string): Promise<string>
  tell(text: string): void
}
/** The left view for starting, stopping and stepping. */
export class RunView {
  private start = h('div', { class: 'rpart' })
  private live = h('div', { class: 'rpart' })
  readonly el = h('div', { class: 'runs' }, this.live, this.start)
  private open = ''
  constructor(private need: RunViewNeeds) {}
  private do(run: () => unknown) { void (async () => { try { await run() } catch (e) { this.need.tell(errorText(e)) } })() }
  private button(name: IconName, title: string, run: () => unknown, off = false) { return h('button', { class: 'tool small', title, 'aria-label': title, disabled: off, onclick: (e: Event) => { e.stopPropagation(); this.do(run) } }, icon(name, 14)) }
  private field(label: string, value: string, hint: string, run: (v: string) => void) { const e = h('input', { type: 'text', class: 'field', 'aria-label': label, value, placeholder: hint, spellcheck: 'false', onchange: () => run(e.value.trim()) }); return h('label', null, label, e) }

  draw() {
    const { runs } = this.need, info = runs.info, s = this.need.saved(), busy = !!runs.busy
    const gear = (id: string) => this.button('gear', '실행 설정', () => { this.open = this.open === id ? '' : id; this.draw() })
    const row = (name: string, side: string, run: (debug: boolean) => unknown, debug: boolean, more: HTMLElement | null, click?: () => void) => [
      h('div', { class: 'xrow', title: side ? `${name}\n${side}` : name, onclick: click }, h('span', { class: 'name' }, name), h('span', { class: 'side' }, side), more, debug && this.button('bug', `${name} 디버그`, () => run(true), busy), this.button('play', `${name} 실행`, () => run(false), busy)),
    ]
    const parts: (HTMLElement | null)[] = [h('h3', null, '실행할 것')]
    for (const c of runs.named) parts.push(...row(c.title, c.side, d => c.run(d), c.debugs, null))
    // Only for a Tomcat folder set before there were servers; servers have their own lines.
    if (info?.webapp && s.home) {
      parts.push(...row('Tomcat', s.home ? `${base(s.home)} · ${s.port}` : '폴더를 고르세요', async d => { if (!s.home) { this.open = 'tomcat'; this.draw(); throw new Error('먼저 Tomcat 폴더를 고르세요.') } await runs.tomcat(d) }, true, gear('tomcat')))
      if (this.open === 'tomcat') parts.push(h('div', { class: 'xform' }, h('div', { class: 'two' }, this.field('Tomcat 폴더', s.home, 'C:\\apache-tomcat-9.0', home => this.keep({ home })), h('button', { class: 'button', onclick: () => this.do(async () => { const home = await this.need.pickFolder(); if (home) this.keep({ home }) }) }, '고르기')),
        h('div', { class: 'two' }, this.field('포트', String(s.port), '8080', v => { const port = /^\d{1,5}$/.test(v) ? Number(v) : 0; if (port > 0 && port < 65536) this.keep({ port }); else { this.need.tell('포트는 1에서 65535 사이의 숫자입니다.'); this.draw() } }), this.field('컨텍스트 경로', s.context, '/', context => this.keep({ context: context || '/' }))), this.field('VM 옵션', s.vm, '-Dspring.profiles.active=local', vm => this.keep({ vm }))))
    }
    const args = (m: Main) => s.args[m.name] ?? { args: '', vm: '' }
    for (const m of runs.mains.slice(0, 60)) {
      const id = 'main:' + m.name
      parts.push(...row(m.name.split('.').at(-1)!, m.name.split('.').slice(0, -1).join('.'), d => runs.main(m, d), true, gear(id), () => this.need.go({ path: m.path, line: m.line, col: 0 })))
      if (this.open === id) parts.push(h('div', { class: 'xform' }, this.field('프로그램 인자', args(m).args, 'a "b c"', v => this.keep({ args: { ...s.args, [m.name]: { ...args(m), args: v } } })), this.field('VM 옵션', args(m).vm, '-Xmx512m', v => this.keep({ args: { ...s.args, [m.name]: { ...args(m), vm: v } } }))))
    }
    if (info?.maven) {
      if (s.mvn || info.mavenCommand) for (const g of ['compile', 'test', 'package -DskipTests', 'clean']) parts.push(...row(`Maven ${g}`, '', () => runs.tool('maven', g), false, null))
      else parts.push(h('div', { class: 'xnote' }, 'Maven 작업을 하려면 mvn.cmd의 위치가 필요합니다.', h('button', { class: 'button slim', onclick: () => this.do(async () => { const mvn = await this.need.pickFile('mvn.cmd 고르기', 'cmd'); if (mvn) this.keep({ mvn }) }) }, 'mvn.cmd 고르기')))
    }
    if (info?.gradle) for (const g of ['build', 'test', 'clean']) parts.push(...row(`Gradle ${g}`, '', () => runs.tool('gradle', g), false, null))
    for (const n of info?.scripts ?? []) parts.push(...row(`npm ${n}`, '', () => runs.tool('npm', n), false, null))
    if (info && parts.length === 1) parts.push(h('div', { class: 'xnote' }, 'main 메서드, 웹 폴더(WEB-INF), pom.xml, build.gradle, package.json을 찾지 못했습니다.'))
    this.start.replaceChildren(...parts.filter(p => p !== null))

    this.live.replaceChildren(...runs.busy ? [h('div', { class: 'xnote', role: 'status' }, runs.busy + '…')] : [], ...runs.all.length ? [h('h3', null, '실행 중'), ...runs.all.map(r => h('div', { class: 'xrow live', onclick: () => this.need.show(r) }, h('span', { class: r.ended ? 'lamp' : r.debug?.stopped ? 'lamp wait' : r.up ? 'lamp on' : 'lamp wait' }), h('span', { class: 'name' }, r.title), h('span', { class: 'side' }, r.ended ? `끝남 (${r.console.code ?? '-'})` : r.debug?.stopped ? '멈춰 있음' : !r.up ? '시작하는 중' : r.debug ? '디버그' : ''),
      r.url && !r.ended ? this.button('globe', `브라우저로 열기 ${r.url}`, () => this.need.browse(r.url), !r.up) : null, r.ended ? this.button('refresh', `${r.title} 다시 실행`, () => r.again(), busy) : this.button('stop', `${r.title} 끝내기`, () => runs.stop(r))))] : [])
  }
  keepHome(home: string) { this.keep({ home }) }
  private keep(c: Partial<RunSaved>) { this.need.keep(c); this.draw() }
}
