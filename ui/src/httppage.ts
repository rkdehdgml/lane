import './find.css'
import type { EditorView } from '@codemirror/view'
import { h } from './dom'
import { absolute, askOf, type Asked, type HttpEnv, type HttpEnvs, METHODS, moved, requestAt, requestsOf } from './httptext'
import { icon, resumeIcon, tinted } from './icons'
import { Latest, OLD } from './latest'
import { openLayer } from './layers'
import { base, key } from './paths'
import { dots, type Item } from './popup'
import { errorText, type Endpoint, type HttpAnswer, type HttpAsk, type Host } from './types'

export { headerLines, savedEnvs } from './httptext'
export interface HttpNeeds {
  host: Pick<Host, 'http'>
  /** Shows a text with colours; the view is destroyed with the page. */
  show(parent: HTMLElement, name: string, text: string): Promise<EditorView>
  /** The editor for the requests; `run` is for Ctrl+Enter. */
  edit?(parent: HTMLElement, text: string, run: () => void): Promise<EditorView>
  /** The present project; environments are kept for each one. */
  root?(): string
  saved(): HttpSaved
  keep(s: HttpSaved): void
  /** Where the server of Lane answers for a file of the project: address and context path; "" when no server has it. */
  served?(path: string): string
  /** the URLs of the project */
  list: HTMLElement[]
  listMenu?: () => Item<() => unknown>[]
}
export interface HttpSaved { base: string; past: { method: string; url: string; headers: string; body: string }[]; /** by the key of the project */ envs?: Record<string, HttpEnvs> }
const secret = /^\s*(authorization|cookie|proxy-authorization|x-api-key|.*token.*|.*secret.*|.*password.*)\s*:/i
const HINT = '### 새 요청\n'
const FORM = (method: string) => ['GET', 'HEAD', 'DELETE', 'OPTIONS'].includes(method) ? '' : 'Content-Type: application/x-www-form-urlencoded; charset=UTF-8'
const title = (sign: Element, text: string) => h('span', { class: 'name', style: 'display:flex;align-items:center;gap:8px' }, sign, text)
type Tab = 'body' | 'headers' | 'past'

/** Nothing secret is written to disk. */
export const forDisk = (headers: string) => headers.split('\n').filter(l => !secret.test(l)).join('\n')
/** Puts JSON on lines of its own. Every value stays letter by letter as it came: read and written again, long numbers and names that come twice would change. */
export function layJson(text: string) {
  JSON.parse(text)
  let out = '', deep = 0
  const all = text.match(/"(?:[^"\\]+|\\.)*"|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [], line = () => '\n' + '  '.repeat(deep)
  for (const [i, t] of all.entries()) {
    const empty = /^[{[]$/.test(all[i - 1] ?? '')
    if (t === '}' || t === ']') { deep--; out += empty ? t : line() + t; continue }
    if (empty) out += line()
    out += t
    if (t === '{' || t === '[') deep++; else if (t === ',') out += line(); else if (t === ':') out += ' '
  }
  return out
}
export function pretty(text: string, type: string) {
  if (/json/i.test(type) || /^\s*[[{]/.test(text)) try { return { name: 'a.json', text: layJson(text) } } catch { /* as it came */ }
  return { name: /html/i.test(type) ? 'a.html' : /xml/i.test(type) ? 'a.xml' : /javascript/i.test(type) ? 'a.js' : /css/i.test(type) ? 'a.css' : 'a.txt', text }
}

/** URLs on the left, requests in one text above, the answer below. */
export class HttpPage {
  private env = h('select', { class: 'field', 'aria-label': '환경', onchange: () => this.chooseEnv() })
  private project = h('span', { class: 'side' })
  private follow = h('input', { type: 'checkbox', 'aria-label': '이동 응답(302)을 따라가기' })
  private go = h('button', { class: 'button main', title: '커서가 있는 요청 보내기 (Ctrl+Enter)', onclick: () => void this.send() })
  private paper = h('div', { class: 'hedit' })
  private line = h('div', { class: 'hline', role: 'status' }, '요청을 보내면 여기에 응답이 나옵니다.')
  private out = h('div', { class: 'hout' })
  private tabs = h('div', { class: 'vtabs', role: 'tablist', 'aria-label': '응답' })
  readonly el: HTMLElement
  private latest = new Latest()
  private view: EditorView | null = null
  private made: Promise<EditorView>
  private gone = false
  private shown: EditorView | null = null
  private turn = 0
  private got: HttpAnswer | null = null
  private tab: Tab = 'body'
  private busy = false
  /** The project the requests belong to: that of the URL taken last. */
  private root = ''
  /** The file of that URL. */
  private file = ''
  constructor(private need: HttpNeeds) {
    this.root = need.root?.() ?? ''
    this.el = h('div', { class: 'page cards hclient' },
      h('section', { class: 'panel hurls', 'aria-label': 'URL 목록' }, h('div', { class: 'phead' }, title(icon('link', 15), 'URL 목록'), h('span', { class: 'gap' }), need.listMenu ? dots('URL 목록 메뉴', need.listMenu) : null), ...need.list),
      h('div', { class: 'cardcol' },
        h('section', { class: 'panel', 'aria-label': '요청' }, h('div', { class: 'phead' }, title(tinted('doc', '#7C869B', 15), 'HTTP 요청'), h('span', { class: 'gap' }), this.project),
          h('div', { class: 'cbar hbar' }, this.go, h('label', { class: 'henv' }, '환경', this.env), h('label', { class: 'check' }, this.follow, '이동 응답(302)을 따라가기')), this.paper),
        h('section', { class: 'panel hans', 'aria-label': '응답' }, h('div', { class: 'phead' }, this.tabs, h('span', { class: 'gap' }), dots('응답 메뉴', () => [
          { text: '본문 복사', off: !this.got?.body, value: () => navigator.clipboard.writeText(this.got?.body ?? '') },
          { text: '헤더 복사', off: !this.got, value: () => navigator.clipboard.writeText((this.got?.headers ?? []).map(([k, v]) => `${k}: ${v}`).join('\n')) },
        ])), this.out)))
    this.done('요청을 보내면 여기에 응답이 나옵니다.')
    this.drawEnvs()
    this.drawTab()
    const edit = need.edit ?? (async (parent, text, run) => (await import('./httpview')).httpView(parent, text, run))
    this.made = edit(this.paper, HINT + `GET ${this.address()}/\n`, () => void this.send()).then(v => { if (this.gone) v.destroy(); else this.view = v; return v })
    this.made.catch(e => this.done(errorText(e), true))
  }

  // ---- environments
  private get envs(): HttpEnvs { const e = this.need.saved().envs?.[key(this.root)]; return e?.all.length ? e : { on: 'local', all: [{ name: 'local', url: '' }] } }
  private get on() { const e = this.envs; return e.all.find(x => x.name === e.on) ?? e.all[0]! }
  private address(e: HttpEnv = this.on) { return (e.url || this.need.served?.(this.file || this.root) || this.need.saved().base || 'http://localhost:8080').replace(/\/+$/, '') }
  private keepEnvs(e: HttpEnvs) { const s = this.need.saved(); this.need.keep({ ...s, envs: { ...s.envs, [key(this.root)]: e } }) }
  private drawEnvs() {
    const e = this.envs, on = this.on
    this.env.replaceChildren(...e.all.map(x => h('option', { value: 'e:' + x.name }, x.name)), h('option', { value: 'more' }, '환경 추가·고치기…'))
    this.env.value = 'e:' + on.name
    this.env.title = this.address(on)
    this.project.textContent = [this.root && base(this.root), this.address(on)].filter(Boolean).join(' · ')
  }
  private chooseEnv() {
    if (this.env.value === 'more') { this.drawEnvs(); this.editEnvs(); return }
    const from = this.address()
    this.keepEnvs({ ...this.envs, on: this.env.value.slice(2) })
    this.move(from)
  }
  /** The requests in the text go to the server that is chosen now. */
  private move(from: string) {
    this.drawEnvs()
    const v = this.view, changes = v ? moved(v.state.doc.toString(), from, this.address()) : []
    if (changes.length) v!.dispatch({ changes, userEvent: 'input' })
  }
  private editEnvs() {
    const from = this.address(), rows: { el: HTMLElement; name: HTMLInputElement; url: HTMLInputElement; was: string }[] = [], was = this.envs
    const list = h('div', { class: 'envlist' }), wrong = h('div', { class: 'red wrong', role: 'alert' })
    const add = (e: HttpEnv) => {
      const name = h('input', { type: 'text', class: 'field ename', 'aria-label': '환경 이름', placeholder: 'dev', spellcheck: 'false' }), url = h('input', { type: 'text', class: 'field', 'aria-label': '환경 주소', placeholder: 'http://서버:8080/경로', spellcheck: 'false' })
      const el = h('div', { class: 'erow' }, name, url, h('button', { class: 'tool small', title: '이 환경 빼기', 'aria-label': '이 환경 빼기', onclick: () => { rows.splice(rows.findIndex(r => r.el === el), 1); el.remove() } }, icon('close', 14)))
      name.value = e.name; url.value = e.url
      rows.push({ el, name, url, was: e.name }); list.append(el)
      return name
    }
    was.all.forEach(add)
    const save = () => {
      const all = rows.map(r => ({ name: r.name.value.trim(), url: r.url.value.trim().replace(/\/+$/, '') })).filter(e => e.name || e.url)
      wrong.textContent = !all.length ? '환경을 하나 이상 적으세요.' : all.some(e => !e.name) ? '환경 이름을 적으세요.' : new Set(all.map(e => e.name)).size < all.length ? '이름이 같은 환경이 있습니다.'
        : all.some(e => e.url && !/^https?:\/\/[^\s/]+/i.test(e.url)) ? '주소는 http:// 나 https:// 로 시작해야 합니다.' : all.some(e => /^https?:\/\/[^/]*@/i.test(e.url)) ? '주소에 계정이나 비밀번호를 넣지 마세요. 요청의 헤더에 적습니다.' : ''
      if (wrong.textContent) return
      const same = rows.find(r => r.was === this.on.name)?.name.value.trim() ?? ''
      close()
      this.keepEnvs({ on: all.some(e => e.name === same) ? same : all[0]!.name, all })
      this.move(from)
    }
    const box = h('div', { class: 'shade center' }, h('div', { class: 'dialog wide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'HTTP 환경' }, h('h2', null, 'HTTP 환경'), h('p', null, `${this.root ? base(this.root) + ' 프로젝트의 ' : ''}서버 이름과 주소입니다. 주소를 비우면 Lane에서 실행한 서버(${this.address({ name: '', url: '' })})로 보냅니다.`),
      list, h('button', { class: 'tool small', onclick: () => add({ name: '', url: '' }).focus() }, icon('plus', 14), '환경 추가'), wrong, h('div', { class: 'buttons' }, h('button', { class: 'button main', onclick: save }, '저장'), h('button', { class: 'button', onclick: () => close() }, '취소'))))
    box.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && e.target instanceof HTMLInputElement) { e.preventDefault(); save() } })
    const close = openLayer(box, () => close())
    rows[0]?.name.focus()
  }

  // ---- requests
  /** Puts a request of the project into the text, or goes to it when it is there. */
  fill(e: Endpoint, root = this.need.root?.() ?? this.root) {
    this.root = root; this.file = e.path
    this.drawEnvs()
    const method = METHODS.find(m => e.method.toUpperCase().split(/[^A-Z]+/).includes(m)) ?? 'GET', url = this.address() + (e.url.startsWith('/') ? '' : '/') + e.url
    return this.put({ title: e.label, method, url, headers: FORM(method), body: '' }, r => r.url.replace(/[?#].*$/, '') === url)
  }
  /** Puts the request for an address of the project (or a whole address) into the text, like a click in the list. */
  pick(url: string, method = ''): Promise<void> {
    if (!/^https?:/i.test(url)) return this.fill({ url, method, label: '새 요청', path: '', line: 0 })
    const verb = METHODS.find(m => m === method.toUpperCase()) ?? 'GET'
    return this.put({ title: '새 요청', method: verb, url, headers: FORM(verb), body: '' }, r => r.url === url)
  }
  private async put(r: Pick<Asked, 'title' | 'method' | 'url' | 'headers' | 'body'>, like: (r: Asked) => boolean) {
    const v = await this.made
    if (this.gone) return
    const text = v.state.doc.toString(), there = requestsOf(text).find(a => a.method === r.method && like(a))
    if (there) { v.dispatch({ selection: { anchor: there.at + v.state.doc.lineAt(there.at).length }, scrollIntoView: true }); v.focus(); return }
    // The text the page began with makes room for the first request.
    const fresh = text.startsWith(HINT) && requestsOf(text).length === 1 && /^### 새 요청\nGET \S+\/\n$/.test(text), before = fresh || !text.trim() ? '' : text.replace(/\n*$/, '\n\n')
    const head = `### ${r.title}\n`, first = `${r.method} ${r.url}`, insert = before + head + first + '\n' + (r.headers ? r.headers + '\n' : '') + (r.body ? '\n' + r.body + '\n' : ''), at = before.length + head.length + first.length
    v.dispatch({ changes: { from: 0, to: text.length, insert }, selection: { anchor: at }, scrollIntoView: true, userEvent: 'input' })
    v.focus()
  }
  focus() { void this.made.then(v => { if (!this.gone) v.focus() }, () => undefined) }
  async send() {
    if (this.busy) { this.latest.cancel(); this.done('취소했습니다.'); return }
    const v = await this.made, r = requestAt(v.state.doc.toString(), v.state.selection.main.head)
    this.tab = 'body'
    this.got = null
    let ask: HttpAsk
    try {
      if (!r) throw new Error("보낼 요청이 없습니다. 'GET 주소'를 적으세요.")
      ask = askOf(r, this.address(), this.follow.checked)
    } catch (e) { this.done(errorText(e), true); this.drawTab(); return }
    this.done(`기다리는 중…  ${ask.method} ${ask.url}`)
    this.busy = true
    this.go.replaceChildren(icon('stop', 14), '취소')
    this.drawTab()
    try {
      const got = await this.latest.run(() => this.need.host.http(ask))
      if (got === OLD) return
      this.got = got
      const s = this.need.saved(), one = { method: ask.method, url: ask.url, headers: forDisk(r.headers), body: secret.test(ask.body.replace(/[=&"{,]/g, ':\n')) || /passw|pwd|secret|token/i.test(ask.body) ? '' : ask.body.slice(0, 20_000) }
      this.need.keep({ ...s, past: [one, ...s.past.filter(p => p.url !== one.url || p.method !== one.method)].slice(0, 20) })
      const to = got.status >= 300 && got.status < 400 && got.headers.find(([k]) => k.toLowerCase() === 'location')?.[1]
      this.done('', false, h('b', { class: got.status >= 400 ? 'red' : 'good' }, `${got.status} ${got.reason}`.trim()), to ? h('span', null, `Location: ${to}`) : null, h('span', { class: 'side' }, `${got.ms.toLocaleString()}ms`), h('span', { class: 'side' }, `${got.size.toLocaleString()}바이트`), got.note ? h('span', { class: 'side', title: got.note }, got.note) : null)
    } catch (e) { this.done(errorText(e), true) }
    this.drawTab()
  }
  private done(text: string, bad = false, ...parts: (Node | null)[]) { this.busy = false; this.go.replaceChildren(resumeIcon(14), '요청 보내기'); this.line.className = bad ? 'hline red' : 'hline'; this.line.replaceChildren(...text ? [text] : [], ...parts.filter(p => p !== null)) }

  // ---- answer
  private async drawTab() {
    const turn = ++this.turn, g = this.got, names: [Tab, string, Element][] = [['body', '응답 본문', tinted('doc', '#7C869B', 15)], ['headers', '헤더', tinted('doc', '#7C869B', 15)], ['past', '이전 요청', icon('refresh', 15)]]
    this.tabs.replaceChildren(...names.map(([t, name, sign]) => h('button', { class: t === this.tab ? 'vtab on' : 'vtab', role: 'tab', 'aria-selected': String(t === this.tab), onclick: () => { this.tab = t; void this.drawTab() } }, sign, name)))
    this.shown?.destroy(); this.shown = null
    if (this.tab === 'past') { this.out.replaceChildren(this.pastList()); return }
    if (this.tab === 'headers') {
      this.out.replaceChildren(g ? h('div', { class: 'gscroll' }, h('table', { class: 'gtable' }, h('thead', null, h('tr', null, h('th', { style: 'width: 30%' }, '이름'), h('th', null, '값'))), h('tbody', null, ...g.headers.map(([k, v]) => h('tr', null, h('td', null, k), h('td', null, v)))))) : h('p', { class: 'cnone' }, '요청을 보내면 응답 헤더가 여기에 나옵니다.'))
      return
    }
    const paper = h('div', { class: 'paper' })
    this.out.replaceChildren(this.line, paper)
    if (!g || !g.body) { if (g) paper.append(h('p', { class: 'cnone' }, g.note.includes('텍스트가 아닌') ? '글자가 아닌 응답이라 보여 주지 않습니다.' : '본문이 없는 응답입니다.')); return }
    const p = pretty(g.body, g.headers.find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? ''), v = await this.need.show(paper, p.name, p.text)
    if (turn === this.turn && !this.gone) this.shown = v; else v.destroy()
  }
  private pastList() {
    const { past } = this.need.saved()
    return past.length ? h('div', { class: 'gscroll hpast2' }, ...past.map(p => h('button', { class: 'crow', title: `${p.method} ${p.url}\n누르면 편집기에 넣습니다.`, onclick: () => void this.put({ title: '이전 요청', ...p }, r => absolute(r.url, this.address()) === p.url && r.headers === p.headers && r.body === p.body) }, h('i', { class: 'verb' }, p.method), h('span', { class: 'name' }, p.url)))) : h('p', { class: 'cnone' }, '보낸 요청이 아직 없습니다.')
  }
  dispose() { this.gone = true; this.turn++; this.latest.cancel(); this.view?.destroy(); this.shown?.destroy(); this.view = this.shown = null }
}
export const httpIcon = () => icon('send')
