import { h } from '../dom'
import { key } from '../paths'
import { errorText } from '../types'
import type { Control } from './control'
import { runtimeName, usualName } from './model'
import { sign } from './parts'

export interface ListNeeds { control: Control; fail(e: unknown): void; ask(title: string, text: string, yes: string): Promise<boolean>; /** The window for one Tomcat, a new one when left out. */ edit(was?: string): void }
interface Row { home: string; name: string; type: string; java: string; why: string }

/** All Tomcats with Add, Edit and Remove. It follows the list for as long as it is on the page. */
export function runtimeList(need: ListNeeds): HTMLElement {
  const { control: c } = need, body = h('tbody'), says = h('div', { class: 'sv-wrap side', role: 'status' })
  let on = '', asked = false
  const rows = (): Row[] => [
    ...[...c.homes.values()].map(t => ({ home: t.home, name: runtimeName(t), type: usualName(t), java: t.jre ? t.jre : 'Workbench default JRE', why: '' })),
    ...[...c.lost.values()].map(l => ({ home: l.home, name: c.need.saved.about[key(l.home)]?.name || l.home.split('\\').filter(Boolean).at(-1) || l.home, type: '찾을 수 없음', java: '', why: l.why })),
  ].sort((a, b) => a.name.localeCompare(b.name))
  const edit = () => { if (on) need.edit(on) }
  const button = (text: string, run: () => unknown) => h('button', { type: 'button', class: 'button', onclick: () => void (async () => { try { await run() } catch (e) { need.fail(e) } })() }, text)
  const change = button('Edit…', edit), drop = button('Remove', async () => {
    const r = rows().find(r => key(r.home) === key(on)); if (!r) return
    const used = c.users(r.home)
    if (!used.length && !await need.ask('목록에서 뺄까요?', `${r.name}\n${r.home}\n\n목록에서만 뺍니다. 설치 폴더와 파일은 그대로 둡니다.`, '빼기')) return
    c.dropHome(r.home)
  })
  const draw = () => {
    const all = rows(), now = all.find(r => key(r.home) === key(on)); if (!now) on = ''
    const had = body.contains(document.activeElement)
    body.replaceChildren(...all.map(r => h('tr', { class: r === now ? 'on' : '', tabindex: '0', 'aria-selected': String(r === now), onclick: () => { on = r.home; draw() }, ondblclick: edit, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); on = r.home; draw(); edit() } if (e.key === ' ') { e.preventDefault(); on = r.home; draw() } } }, h('td', { title: r.name }, sign('server', 15), r.name), h('td', { class: r.why ? 'red' : null }, r.type), h('td', { title: r.home }, r.home))),
      ...all.length ? [] : [h('tr', null, h('td', { colspan: 3, class: 'side' }, asked ? '등록한 Tomcat이 없습니다. Add…를 눌러 설치 폴더를 고르세요.' : '찾는 중…'))])
    if (had) body.querySelector<HTMLElement>('tr.on')?.focus({ preventScroll: true })
    change.disabled = drop.disabled = !now
    const used = now ? c.users(now.home).map(u => u.s.name) : []
    says.textContent = now ? [now.why, now.java && `JRE: ${now.java}`, used.length ? `쓰는 서버: ${used.join(', ')}` : '쓰는 서버가 없습니다.'].filter(Boolean).join('\n') : ''
  }
  const el = h('div', { class: 'sv-runtimes' }, h('div', { class: 'sv-mods' }, h('table', { class: 'sv-table', 'aria-label': 'Server Runtime Environments' }, h('thead', null, h('tr', null, ...['Name', 'Type', 'Location'].map(t => h('th', { scope: 'col' }, t)))), body), h('div', { class: 'sv-steps' }, button('Add…', () => need.edit()), change, drop)), says)
  // Nobody says when the page is left, so the first change after it ends this.
  let seen = false
  const watch = () => { if (el.isConnected) seen = true; else if (seen) { c.watch.delete(watch); return } draw() }
  c.watch.add(watch); draw()
  void c.findHomes().then(() => { asked = true; watch() }, e => { asked = true; watch(); need.fail(errorText(e)) })
  return el
}
