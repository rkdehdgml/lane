import { h } from '../dom'
import { fileIcon, icon } from '../icons'
import { ask, askSome, askText } from '../layers'
import { base, key } from '../paths'
import { dots, popup } from '../popup'
import { errorText } from '../types'
import type { Item } from './attention'
import type { Core } from './core'
import { choices, dialog } from './dialog'
import type { BotAsk, BotNews, BotRun, Tooling } from './host'
import { agentIcon, button, check, line, linked, pick, told } from './marks'
import { Kept } from './prefs'
import { agentNames } from './session'
import { askCard, askShort, askTitle } from './side'

export interface Bot { id: string; name: string; agent: Tooling; edit: boolean; rules: string }
interface Msg { /** a bot, "" for the person, "!" for Lane itself */ who: string; name: string; agent: string; at: number; text: string; files: string[] }
export type Mode = 'call' | 'turn' | 'free'
export interface Room { id: string; name: string; bots: string[]; lead: string; mode: Mode; root: string; sees: { folder: boolean; links: boolean; tables: boolean }; said: Msg[]; /** conversations to go on with, and how much of the room each bot knows */ going: Record<string, { resume: string; seen: number }> }
const modes: Record<Mode, [string, string]> = { call: ['부르면 답하기', '@로 부른 봇만 답합니다. 부르지 않으면 대표 봇이 답합니다.'], turn: ['차례대로', '방의 모든 봇이 순서대로 한 번씩 답합니다.'], free: ['자유롭게', '부른 봇이 다른 봇을 부를 수 있습니다. 한 번에 답은 6개까지입니다.'] }
const MOST = 6, KEEP = 400, faces = ['#7A4FE0', '#B4533A', '#177D5B', '#2558C8', '#8F5600', '#0B6B80', '#A3336B']
const UNANSWERED = '이 말에는 답이 없습니다. 답하기 전에 Lane이 닫혔을 수 있습니다. 다시 보내세요.'
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
const str = (v: unknown) => typeof v === 'string' ? v : ''
const arr = (t: string): Record<string, unknown>[] => { try { const a = JSON.parse(t || '[]'); return Array.isArray(a) ? a.filter(x => x && typeof x === 'object') : [] } catch { return [] } }
export const readBots = (t: string): Bot[] => arr(t).filter(b => str(b.id) && str(b.name) && (b.agent === 'claude' || b.agent === 'codex')).map(b => ({ id: str(b.id), name: str(b.name), agent: b.agent as Tooling, edit: b.agent === 'claude' && b.edit === true, rules: str(b.rules) }))
export const readRooms = (t: string): Room[] => arr(t).filter(r => str(r.id) && Array.isArray(r.bots) && Array.isArray(r.said)).map(r => {
  const sees = r.sees as Room['sees'] | undefined
  return { id: str(r.id), name: str(r.name) || '대화방', bots: (r.bots as unknown[]).map(str).filter(Boolean), lead: str(r.lead), mode: r.mode === 'turn' || r.mode === 'free' ? r.mode : 'call', root: str(r.root), sees: { folder: sees?.folder !== false, links: sees?.links !== false, tables: sees?.tables === true },
    said: (r.said as Msg[]).filter(m => m && typeof m.text === 'string').map(m => ({ who: str(m.who), name: str(m.name), agent: str(m.agent), at: Number(m.at) || 0, text: m.text, files: Array.isArray(m.files) ? m.files.map(str).filter(Boolean) : [] })).flatMap((m, i, all) => i === all.length - 1 && !m.who ? [m, { who: '!', name: '', agent: '', at: m.at, text: UNANSWERED, files: [] }] : [m]), going: r.going && typeof r.going === 'object' ? r.going as Room['going'] : {} }
})
/** The bots a text calls, in the order of their names in it. */
export function called(text: string, bots: Bot[]): Bot[] {
  return bots.map(b => ({ b, at: text.search(new RegExp(`@${b.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`)) })).filter(x => x.at >= 0 && !bots.some(o => o.name.length > x.b.name.length && text.startsWith('@' + o.name, x.at))).sort((a, b) => a.at - b.at).map(x => x.b)
}
const time = (at: number) => { const d = new Date(at), t = d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? t : `${d.getMonth() + 1}월 ${d.getDate()}일 ${t}` }

type Question = Extract<BotNews, { kind: 'ask' }>
interface Live { bot: Bot; run: BotRun | null; doing: string; said: string[]; /** its questions; the first one is on screen */ asks: Question[]; stopped: boolean; files: Set<string>; end(): void }
/** Rooms in which a person talks with bots. A bot runs only while it answers. */
export class Chat {
  readonly bots: Kept<Bot[]>
  readonly rooms: Kept<Room[]>
  private room = ''
  private live = new Map<string, Live>()
  private busy = new Set<string>()
  private jobs = new Set<Promise<void>>()
  private halt = new Set<string>()
  private list = h('div', { class: 'ag-list' })
  private head = h('div', { class: 'phead' })
  private talk = h('div', { class: 'ag-talk scroll', role: 'log', 'aria-label': '대화' })
  private input = h('textarea', { rows: '1', 'aria-label': '보낼 말', placeholder: '@이름으로 봇을 부르세요', spellcheck: 'false' })
  private sendButton = button('보내기', () => this.send(), { main: true, icon: 'send' })
  private foot = h('div', { class: 'ag-line ag-pad ag-write' }, this.input, button('워크플로로 보내기', () => this.toFlow()), this.sendButton)
  private infoHead = h('div', { class: 'phead' })
  private info = h('div', { class: 'ag-form ag-pad scroll' })
  readonly el = h('div', { class: 'ag-page' },
    h('section', { class: 'panel ag-w250', 'aria-label': '대화방' }, h('div', { class: 'phead' }, icon('chat'), '대화방', h('span', { class: 'gap' }), dots('대화방 메뉴', () => [{ text: '새 대화방', value: () => this.core.go(() => this.addRoom()) }, { text: '새 봇…', value: () => this.editBot(null) }])), this.list, h('div', { class: 'ag-foot' }, button('새 봇', () => this.editBot(null), { icon: 'plus' }), button('새 대화방', () => this.core.go(() => this.addRoom()), { main: true }))),
    h('section', { class: 'panel ag-grow', 'aria-label': '대화' }, this.head, this.talk, this.foot),
    h('section', { class: 'panel ag-w280', 'aria-label': '봇' }, this.infoHead, this.info))
  constructor(private core: Core, private flow: (about: { name: string; text: string }) => void) {
    this.bots = new Kept<Bot[]>('bots', readBots, core.need.host, core.need.tell)
    this.rooms = new Kept<Room[]>('rooms', readRooms, core.need.host, core.need.tell)
    this.bots.onread = this.rooms.onread = () => core.changed()
    this.input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send() } })
  }
  private get now() { return this.rooms.now.find(r => r.id === this.room) ?? this.rooms.now[0] ?? null }
  private of(r: Room) { return r.bots.map(id => this.bots.now.find(b => b.id === id)).filter(b => b !== undefined) }
  get running() { return this.busy.size }
  waiting(): Item[] {
    return this.rooms.now.flatMap(r => { const l = this.live.get(r.id); return l?.asks[0] ? [{ sign: agentIcon(l.bot.agent), title: `${l.bot.name}: ${askShort(l.asks[0].tool)}`, text: `대화방 ${r.name}`, button: '가서 보기', run: () => { this.room = r.id; this.core.need.show('chat'); this.draw(true) } }] : [] })
  }

  draw(force = false) {
    if (!force && (!this.el.isConnected || this.core.waits())) return
    const r = this.now, bots = r ? this.of(r) : [], live = r && this.live.get(r.id), core = this.core
    this.list.replaceChildren(...this.rooms.now.map(x => { const w = this.live.get(x.id), all = this.of(x); return h('button', { class: x === r ? 'ag-two on' : 'ag-two', onclick: () => { this.room = x.id; this.draw(true) } }, all.length === 1 ? agentIcon(all[0]!.agent) : icon('chat'), h('b', null, x.name), h('span', { class: 'dim' }, w?.asks.length ? '허용을 기다리는 봇 1' : w ? `${w.bot.name} 답하는 중` : all.length === 1 ? '1:1 대화' : x.said.length ? time(x.said.at(-1)!.at) : `봇 ${all.length}`)) }),
      ...this.rooms.now.length ? [] : [h('p', { class: 'ag-empty' }, this.bots.now.length ? '대화방이 없습니다. 새 대화방을 누르세요.' : '봇이 없습니다. 새 봇을 먼저 만드세요.')])
    this.head.replaceChildren(icon('chat'), r?.name ?? '대화', h('span', { class: 'gap' }), dots('대화 메뉴', () => [
      { text: '이름 바꾸기…', off: !r, value: () => core.go(async () => { const n = r && await askText('대화방 이름', r.name, '바꾸기', t => t.length > 40 ? '40자까지 쓸 수 있습니다.' : ''); if (n && r) { r.name = n; this.save() } }) },
      { text: '지우기…', off: !r, value: () => core.go(async () => { if (r && await ask('대화방을 지울까요?', `${r.name}\n대화 ${r.said.length}개가 이 PC에서 지워집니다.`, [{ text: '지우기', value: true, main: true }, { text: '취소', value: false }], false)) { this.stop(r.id); this.rooms.now = this.rooms.now.filter(x => x !== r); this.save() } }) }]))
    this.sendButton.disabled = !r || !bots.length || this.busy.has(r.id)
    this.drawTalk(r, bots, live ?? null)
    this.infoHead.replaceChildren(icon('user'), `봇 ${bots.length}`, h('span', { class: 'gap' }), dots('봇 메뉴', () => [{ text: '새 봇…', value: () => this.editBot(null) }, { text: '봇 넣고 빼기…', off: !r, value: () => r && this.who(r) }]))
    if (!r) { this.info.replaceChildren(h('p', { class: 'dim' }, '대화방을 만들면 봇과 대화 방식을 여기서 고릅니다.')); return }
    const lead = bots.find(b => b.id === r.lead) ?? bots[0], change = button('대표 변경', () => core.go(async () => { const at = change.getBoundingClientRect(), b = await popup('대표 봇', bots.map(b => ({ text: b.name, icon: agentIcon(b.agent), value: b.id })), { x: at.left, y: at.bottom + 4 }); if (b) { r.lead = b; this.save() } }), { off: bots.length < 2 })
    // What a bot has seen before stays in its own conversation, so it begins a new one.
    const see = (k: keyof Room['sees'], on: boolean) => { r.sees[k] = on; r.going = {}; this.save() }
    this.info.replaceChildren(h('div', { class: 'ag-line' }, h('span', null, '대표 봇'), h('b', null, lead?.name ?? '없음'), h('span', { class: 'gap' }), change),
      ...bots.map(b => h('button', { class: 'ag-bot', title: '봇 고치기', onclick: () => this.editBot(b) }, this.face(b.id, b.name), h('span', { class: 'texts' }, h('b', null, b.name), h('span', { class: 'dim' }, `${agentNames[b.agent]}, ${b.edit ? '물어보고 수정' : '읽기만'}`)))),
      h('button', { class: 'ag-link ag-few', onclick: () => this.who(r) }, '봇 넣고 빼기'),
      h('h3', null, '대화 방식'), pick('대화 방식', (Object.keys(modes) as Mode[]).map((m): [string, string] => [m, modes[m][0]]), r.mode, v => { r.mode = v as Mode; this.save() }), h('small', { class: 'dim' }, modes[r.mode][1]),
      h('h3', null, '함께 보는 것'), check(r.root ? `${base(r.root)} 폴더` : '프로젝트 폴더', r.sees.folder && !!r.root, v => see('folder', v), r.root ? '' : '폴더를 연 뒤 만든 방에서 쓸 수 있음'), check('연결 검사 결과', r.sees.links, v => see('links', v)), check('테이블 정의', r.sees.tables, v => see('tables', v), core.prefs.now.sees.tables ? '' : '에이전트 설정에서 꺼짐'))
  }
  /** The first letter of a bot, in a colour of its own; grey once the bot is gone. */
  private face(id: string, name: string) { const i = this.bots.now.findIndex(b => b.id === id); return h('span', { class: 'ag-face', style: `background:${i < 0 ? '#667085' : faces[i % faces.length]}`, 'aria-hidden': 'true' }, [...name][0] ?? '') }
  /** What a bot says: the names it calls stand out, the files it names come below. */
  private speech(text: string, names: string[], more: HTMLElement | null = null) {
    const { say, files } = told(text, names)
    return [h('div', { class: 'ag-text' }, ...say), ...files.length || more ? [h('div', { class: 'ag-with' }, ...files.map(f => h('button', { class: 'ag-chip ag-file', onclick: () => this.core.need.openNamed(f.name, f.line) }, fileIcon(f.name), f.line ? `${f.name} ${f.line}줄` : f.name)), more)] : []]
  }
  private drawTalk(r: Room | null, bots: Bot[], live: Live | null) {
    const t = this.talk, low = t.scrollHeight - t.scrollTop - t.clientHeight < 60, { need } = this.core, names = bots.map(b => b.name), open = (n: string, l: number) => need.openNamed(n, l), q = live?.asks[0]
    if (!r) { t.replaceChildren(h('p', { class: 'ag-empty' }, '왼쪽에서 대화방을 만들면 대화가 여기에 나옵니다.')); return }
    const one = (m: Msg) => m.who === '' ? h('div', { class: 'ag-mine' }, ...linked(m.text, open, names)) : m.who === '!' ? h('p', { class: 'dim ag-note' }, m.text)
      : h('div', { class: 'ag-theirs' }, this.face(m.who, m.name), h('div', { class: 'ag-words' }, h('div', null, h('b', null, m.name), h('span', { class: 'dim' }, ` ${m.agent} ${time(m.at)}`)), ...this.speech(m.text, names, m.files.length ? h('button', { class: 'ag-chip', onclick: () => need.showChanges(m.files.length === 1 ? m.files[0] : undefined, r.root || undefined) }, icon('branch'), `변경 ${m.files.length}개 보기`) : null)))
    t.replaceChildren(...r.said.slice(-200).map(one), ...r.said.length ? [] : [h('p', { class: 'ag-empty' }, bots.length ? '아래에 할 말을 적어 보내세요.' : '이 방에 봇이 없습니다. 오른쪽에서 봇을 넣으세요.')],
      ...live ? [h('div', { class: 'ag-theirs' }, this.face(live.bot.id, live.bot.name), h('div', { class: 'ag-words' }, h('div', { class: 'ag-line' }, h('b', null, live.bot.name), h('span', { class: 'dim' }, live.asks.length > 1 ? `허용을 기다림, 물음 ${live.asks.length}개를 하나씩` : live.asks.length ? '허용을 기다림' : live.doing || '답을 쓰는 중'), button('멈추기', () => this.stop(r.id))), ...live.said.length ? this.speech(live.said.join('\n\n'), names) : [],
        q ? askCard(askTitle(q.tool), q.text, ok => this.answer(r, live, q, ok), () => undefined) : null))] : [])
    if (low || q) t.scrollTop = t.scrollHeight
  }
  private save() { this.rooms.save(); this.core.changed(); this.draw() }
  private answer(r: Room, l: Live, q: Question, ok: boolean) {
    if (l.asks[0] !== q || !l.run) return
    l.asks.shift()
    if (ok) for (const f of q.files) l.files.add(f)
    this.core.go(() => l.run!.answer(q.id, ok))
    this.core.changed(); if (this.now === r) this.draw()
  }
  private stop(room: string) { this.halt.add(room); const l = this.live.get(room); if (!l) return; l.stopped = true; void l.run?.stop().catch(() => undefined); l.end() }
  /** Over when every room has written down how its talk ended. */
  async settled() { await Promise.all(this.jobs) }
  stopAll() { for (const id of [...this.live.keys()]) this.stop(id) }

  private async addRoom() {
    if (!this.bots.now.length) { this.core.need.tell('대화할 봇이 없습니다. 새 봇을 먼저 만드세요.'); return }
    const ids = this.bots.now.length === 1 ? [this.bots.now[0]!.id] : await askSome('누구와 이야기할까요?', this.bots.now.map(b => ({ text: b.name, side: agentNames[b.agent], value: b.id })), '다음')
    if (!ids) return
    const only = ids.length === 1 ? this.bots.now.find(b => b.id === ids[0])!.name : '', name = await askText('대화방 이름', only, '만들기', t => t.length > 40 ? '40자까지 쓸 수 있습니다.' : '')
    if (!name) return
    const r: Room = { id: uid(), name, bots: ids, lead: ids[0]!, mode: 'call', root: this.core.need.root(), sees: { folder: true, links: true, tables: false }, said: [], going: {} }
    this.rooms.now.unshift(r); this.room = r.id
    this.save(); this.draw(true); this.input.focus()
  }
  private who(r: Room) { this.core.go(async () => { const ids = await askSome('이 방의 봇', this.bots.now.map(b => ({ text: b.name, side: agentNames[b.agent], value: b.id, on: r.bots.includes(b.id) })), '정하기'); if (ids) { r.bots = ids; this.save() } }) }
  private editBot(b: Bot | null) {
    const core = this.core, name = h('input', { type: 'text', class: 'field', 'aria-label': '봇 이름', maxlength: '20', value: b?.name ?? '' }), rules = h('textarea', { class: 'ag-prompt', 'aria-label': '맡길 일', maxlength: '4000', placeholder: '예: 화면과 매퍼의 이름이 맞는지 찾는다' }, b?.rules ?? '')
    let agent: Tooling = b?.agent ?? 'claude', edit = b?.edit ?? false
    const wrong = h('div', { class: 'red wrong', role: 'alert' }), form = h('div', { class: 'ag-form' })
    const draw = () => form.replaceChildren(line('이름', name), h('h3', null, '에이전트'), choices<Tooling>('에이전트', [{ value: 'claude', text: 'Claude Code', hint: '', off: core.tool('claude')?.problem ?? '' }, { value: 'codex', text: 'Codex', hint: '', off: core.tool('codex')?.problem ?? '' }], agent, v => { agent = v; if (v === 'codex') edit = false; draw() }),
      h('h3', null, '권한'), choices('권한', [{ value: 'read', text: '읽기만', hint: '파일을 보고 답합니다', off: '' }, { value: 'edit', text: '물어보고 수정', hint: '고칠 때마다 허용을 묻습니다', off: agent === 'codex' ? 'Codex는 실행 중에 물어볼 수 없습니다' : '' }], edit ? 'edit' : 'read', v => { edit = v === 'edit' }), h('label', { class: 'ag-up' }, '맡길 일', rules))
    const go = () => {
      const n = name.value.trim(), why = !n ? '이름을 적으세요.' : /[\s@]/.test(n) ? '이름에는 빈칸과 @를 쓸 수 없습니다.' : this.bots.now.some(o => o !== b && o.name === n) ? '이미 있는 이름입니다.' : ''
      if (why) { wrong.textContent = why; name.focus(); return }
      const now: Bot = { id: b?.id ?? uid(), name: n, agent, edit, rules: rules.value.trim() }
      if (b) { Object.assign(b, now); for (const r of this.rooms.now) delete r.going[b.id]; this.rooms.save() } else this.bots.now.push(now)
      this.bots.save(); close(); core.changed(); this.draw(true)
    }
    const { close } = dialog(b ? '봇 고치기' : '새 봇', 'w560', () => close(), h('h2', null, b ? '봇 고치기' : '새 봇'), form, wrong, h('div', { class: 'buttons' },
      b ? button('봇 지우기', () => { close(); core.go(async () => { if (!await ask('봇을 지울까요?', `${b.name}\n이 봇이 한 말은 대화방에 남습니다.`, [{ text: '지우기', value: true, main: true }, { text: '취소', value: false }], false)) return; this.bots.now = this.bots.now.filter(x => x !== b); for (const r of this.rooms.now) r.bots = r.bots.filter(id => id !== b.id); this.bots.save(); this.save() }) }) : null, button('취소', () => close()), button(b ? '저장' : '만들기', go, { main: true })))
    draw(); name.focus()
    if (!core.tools.length) void core.loadTools().then(() => { if (form.isConnected) draw() }, () => undefined)
  }
  private toFlow() {
    const r = this.now, last = r?.said.filter(m => m.who !== '!').slice(-6).map(m => `${m.name || '나'}: ${m.text}`).join('\n\n') ?? '', text = [last, this.input.value.trim()].filter(Boolean).join('\n\n')
    if (!r || !text) { this.core.need.tell('보낼 대화가 없습니다. 먼저 이야기를 나누거나 할 말을 적으세요.'); return }
    this.flow({ name: r.name, text: text.slice(-3000) })
  }

  private send() {
    const r = this.now, text = this.input.value.trim()
    if (!r || !text || this.busy.has(r.id)) return
    const bots = this.of(r)
    if (!bots.length) return
    this.input.value = ''
    this.say(r, { who: '', name: '', agent: '', text })
    const lead = bots.find(b => b.id === r.lead) ?? bots[0]!, by = called(text, bots), turn = r.mode === 'turn' ? bots : by.length ? by : [lead]
    this.busy.add(r.id); this.halt.delete(r.id)
    const job: Promise<void> = Promise.resolve().then(async () => {
      try {
        let n = 0
        for (const line = [...turn]; line.length && !this.halt.has(r.id) && this.rooms.now.includes(r);) {
          if (r.mode === 'free' && ++n > MOST) { this.say(r, { who: '!', name: '', agent: '', text: `답이 ${MOST}개가 되어 멈췄습니다. 이어 가려면 다시 부르세요.` }); break }
          const b = line.shift()!, said = await this.one(r, b)
          if (r.mode === 'free' && said) for (const o of called(said, bots)) if (o !== b && !line.includes(o)) line.push(o)
        }
      } catch (e) { this.core.need.tell(errorText(e)) } finally { this.busy.delete(r.id); this.jobs.delete(job); this.core.changed(); this.draw() }
    })
    this.jobs.add(job)
    this.draw()
  }
  private say(r: Room, m: Omit<Msg, 'at' | 'files'> & { files?: string[] }) {
    r.said.push({ files: [], ...m, at: Date.now() })
    const over = r.said.length - KEEP
    if (over > 0) { r.said.splice(0, over); for (const g of Object.values(r.going)) g.seen = Math.max(0, g.seen - over) }
    this.save()
  }
  /** What the bot is told: the talk since it spoke last, and what the room shares. */
  private async prompt(r: Room, b: Bot): Promise<BotAsk> {
    const { need, prefs } = this.core, g = r.going[b.id], here = !!r.root && key(need.root()) === key(r.root), shared: string[] = []
    const lack = (why: string) => this.say(r, { who: '!', name: '', agent: '', text: why })
    if (r.sees.links && here) await need.links().then(l => { if (!l.none) shared.push(`연결 검사 (${l.title}): 이름 ${l.all}개 중 ${l.bad}개가 맞지 않음`) }, () => undefined)
    if (r.sees.tables && prefs.now.sees.tables) { const t = here ? await need.tables().catch(() => '') : ''; if (t) shared.push(`테이블 정의 (데이터는 없음):\n${t.slice(0, 30_000)}`); else lack('테이블 정의를 함께 보내지 못했습니다. 이 방의 프로젝트에서 데이터베이스를 연결하세요.') }
    const said = r.said.slice(g?.seen ?? -30).filter(m => m.who !== '!' && m.who !== b.id).map(m => `${m.name || '사용자'}: ${m.text}`).join('\n\n')
    const others = this.of(r).filter(o => o !== b).map(o => o.name)
    const rules = [`너는 IDE 대화방의 봇 "${b.name}"이다. 한국어로 짧고 분명하게 답한다.`, others.length ? `같은 방의 다른 봇: ${others.join(', ')}.${r.mode === 'free' ? ' 도움이 필요할 때만 @이름으로 부른다.' : ' 다른 봇인 척하지 않는다.'}` : '', r.sees.folder ? '' : '사용자가 프로젝트 폴더를 보여 주지 않았다. 파일 내용을 아는 척하지 않는다.', b.rules].filter(Boolean).join('\n')
    return { agent: b.agent, account: prefs.now.used[b.agent], dir: r.sees.folder ? r.root : '', edit: b.edit && r.sees.folder && !!r.root, rules, prompt: [...shared, said].join('\n\n'), resume: g?.resume ?? '' }
  }
  private async one(r: Room, b: Bot): Promise<string> {
    const files = new Set<string>(), said: string[] = []
    let id = '', done!: (error: string) => void
    const over = new Promise<string>(d => { done = d })
    const l: Live = { bot: b, run: null, doing: '', said, asks: [], stopped: false, files, end: () => done('') }
    this.live.set(r.id, l)
    this.core.changed(); this.draw()
    let error = ''
    try {
      const ask = await this.prompt(r, b)
      if (l.stopped) return ''
      l.run = await this.core.need.host.bot(ask, n => {
        if (n.kind === 'session') id = n.id
        else if (n.kind === 'text') said.push(n.text)
        else if (n.kind === 'doing') l.doing = n.text
        else if (n.kind === 'ask') { l.asks.push(n); if (this.core.prefs.now.notify.wait) this.core.need.tell(`${b.name} 봇이 허용을 기다립니다.`) }
        else if (n.kind === 'cancel') l.asks = l.asks.filter(q => q.id !== n.id)
        else if (n.kind === 'end') done(n.error)
        this.core.changed(); this.draw()
      })
      if (l.stopped) void l.run.stop().catch(() => undefined)
      error = await over
    } catch (e) { error = errorText(e) } finally { this.live.delete(r.id) }
    if (l.run && !l.stopped) void l.run.stop().catch(() => undefined)
    if (!this.rooms.now.includes(r)) return ''
    const text = said.join('\n\n')
    if (text || files.size) this.say(r, { who: b.id, name: b.name, agent: agentNames[b.agent], text, files: [...files] })
    if (files.size) await this.core.need.disk([...files]).catch(() => undefined)
    if (l.stopped) this.say(r, { who: '!', name: '', agent: '', text: `${b.name}의 답을 멈췄습니다.` })
    else if (error) { delete r.going[b.id]; this.say(r, { who: '!', name: '', agent: '', text: `${b.name}: ${error}` }) }
    // Only a conversation that ended well can be gone on with.
    if (id && !error && !l.stopped) { r.going[b.id] = { resume: id, seen: r.said.length }; this.rooms.save() }
    return error ? '' : text
  }
}
