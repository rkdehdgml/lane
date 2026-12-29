import { josa } from '../josa'
import { h } from '../dom'
import { badge, databaseIcon, failIcon, icon, infoIcon, testIcon, tinted, warnIcon } from '../icons'
import { button, choices, field, frame, select, state, table, tick } from './frame'
import type { Backup, Tool, ToolGroup } from './host'
import type { Setup } from './index'
import { savedSetup } from './saved'

const GROUPS: [ToolGroup | '', string][] = [['', '모든 분류'], ['lang', '언어'], ['frame', '프레임워크'], ['db', '데이터베이스'], ['quality', '코드 품질'], ['team', '형상관리']]
export const NO_ECLIPSE = '이클립스, VS Code, 인텔리제이 플러그인은 Lane에 설치할 수 없습니다. Lane에 들어 있거나 이 PC에서 찾은 도구를 켜고 끄며, 없는 도구는 받는 곳을 알려 줍니다.'
const sign = (t: Tool) => t.group === 'db' ? databaseIcon() : t.group === 'team' ? icon('branch') : t.group === 'lang' ? tinted('code', '#7C869B') : t.group === 'quality' ? testIcon() : badge(t.name[0]!.toUpperCase(), '#0B7F74')
export type Verdict = 'ready' | 'on' | 'off' | 'asleep' | 'check' | 'clash' | 'absent'
/** These work inside the Java analysis. */
const NEEDS_JAVA = new Set(['lombok', 'junit'])
/** What the conditions say, and nothing that was not looked at. */
export function verdict(t: Tool, on: (id: string) => boolean): Verdict {
  if (!t.path) return 'absent'
  if (t.checks.some(c => c.result === 'bad')) return 'check'
  if (t.rivals.some(on)) return 'clash'
  return !on(t.id) ? 'off' : NEEDS_JAVA.has(t.id) && !on('java') ? 'asleep' : 'on'
}
const says: Record<Verdict, string> = { ready: '쓸 수 있음', on: '켜짐', off: '꺼짐, 켤 수 있음', asleep: 'Java 분석이 꺼져 있어 쓰이지 않음', check: '확인 필요', clash: '다른 도구와 겹침', absent: '이 PC에 없음' }

/** The tools that Lane can really use here. Nothing is loaded from anywhere. */
export function plugins(setup: Setup, tab: 'browse' | 'mine' | 'back' = 'browse') {
  const { need } = setup
  let find = '', group: ToolGroup | '' = '', all: Tool[] | null = null, past: Backup[] = []
  const f = frame('켜기 전에 조건부터 확인하세요', 'Java 버전, 필요한 파일, 같은 일을 하는 다른 도구를 이 PC에서 직접 확인한 결과입니다.', [1100, 720]), list = h('div', { class: 'su-tools', 'aria-live': 'polite' }), tabs = h('div', { class: 'su-tabs', role: 'tablist', 'aria-label': '플러그인 관리' }), bar = h('div', { class: 'su-row su-free' }, h('span', { class: 'su-label' }, '도구 검색'), field('도구 검색', '', v => { find = v; draw() }), h('span', null, '분류'), select('분류', GROUPS as [string, string][], '', v => { group = v as ToolGroup; draw() }))
  f.body.classList.add('su-plug'); f.body.style.setProperty('--su-label', '80px')
  f.body.append(tabs, bar, list)
  f.left.append(h('span', { class: 'side su-wrap' }, NO_ECLIPSE))
  f.foot.append(button('도구 등록…', () => void add()), button('Close', () => f.close(), { main: true }))
  const on = (id: string) => setup.toolOn(id)
  const flip = (t: Tool, yes: boolean) => f.work(async () => { await setup.backupTools(`${t.name} ${yes ? '켜기' : '끄기'} 전`); await setup.setTool(t.id, yes); await load(); if (yes && NEEDS_JAVA.has(t.id) && !on('java')) need.tell(`${josa(t.name, '을')} 켰지만 Java 분석이 꺼져 있어 쓰이지 않습니다. 목록에서 Java 분석도 켜세요.`) })
  const line = (t: Tool) => {
    const v = verdict(t, on), fixed = !setup.canSwitch(t.id), b = v === 'absent' ? button('받는 곳', () => void setup.askYes(t.name, `${t.name}은 이 PC에 없습니다.\n\n받는 곳: ${t.get}\n\n설치한 뒤 이 창을 다시 열면 자동으로 찾습니다.`, '확인', false))
      : v === 'check' ? button('자세히', () => detail(t)) : v === 'clash' ? button('해결 보기', () => detail(t)) : fixed ? button('자세히', () => detail(t)) : button(v === 'off' ? '켜기' : '끄기', () => void flip(t, v === 'off'), { main: v === 'off' })
    b.setAttribute('aria-label', `${t.name} ${b.textContent}`)
    return h('div', { class: 'su-item' }, sign(t), h('span', { class: 'su-two' }, h('b', { class: 'name' }, t.name, t.version ? h('small', null, t.version) : null), h('span', { class: 'side', title: t.path || null }, t.note)), h('span', { class: 'su-verdict' }, state(v === 'clash' ? failIcon(15) : v === 'check' || v === 'asleep' ? warnIcon(15) : v === 'absent' ? infoIcon(15) : testIcon(15), tab === 'mine' && v === 'on' ? '정상' : says[v])), h('span', { class: 'su-do' }, b))
  }
  const draw = () => {
    tabs.replaceChildren(...([['browse', '찾아보기', icon('search', 15)], ['mine', '설치됨', testIcon(15)], ['back', '되돌리기', icon('refresh', 15)]] as const).map(([id, text, sign]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === id), class: 'vtab' + (tab === id ? ' on' : ''), onclick: () => { tab = id; draw() } }, sign, text)))
    bar.hidden = tab === 'back'
    if (tab === 'back') {
      list.replaceChildren(...past.map(b => { let name = '이전 구성'; try { name = String((JSON.parse(b.text) as { name?: unknown }).name ?? name) } catch { /* an unknown file still has its time */ } return h('div', { class: 'su-item' }, icon('refresh'), h('span', { class: 'su-two' }, h('b', { class: 'name' }, name), h('span', { class: 'side' }, new Date(b.time).toLocaleString('ko-KR'))), h('span', { class: 'su-do' }, button('되돌리기', () => void f.work(async () => { await setup.restoreTools(b.text); await load() })))) }),
        h('div', { class: 'su-item' }, icon('refresh'), h('span', { class: 'su-two' }, h('b', { class: 'name' }, '처음 설치 상태'), h('span', { class: 'side' }, '모든 도구를 켜고 등록한 것을 뺍니다. 등록했던 파일은 지우지 않습니다.')), h('span', { class: 'su-do' }, button('되돌리기', () => void f.work(async () => { await setup.backupTools('처음 설치 상태로 되돌리기 전'); await setup.restoreTools(null); await load() })))))
      return
    }
    if (!all) { list.replaceChildren(h('p', { class: 'su-note' }, '이 PC의 도구를 살펴보는 중…')); return }
    const t = find.toLowerCase(), some = all.filter(x => (tab === 'browse' || !!x.path) && (!group || x.group === group) && (x.name + ' ' + x.note).toLowerCase().includes(t))
    list.replaceChildren(...some.length ? some.map(line) : [h('p', { class: 'su-note' }, '맞는 도구가 없습니다.')])
  }
  const load = async () => { [all, past] = await Promise.all([setup.tools(), need.setup.backups('tools')]); if (!f.gone()) draw() }
  const detail = (t: Tool) => conflict(setup, t, all ?? [], () => void f.work(load))
  const add = async () => {
    const what = await setup.askOne('무엇을 등록할까요?', '내려받지 않고, 이 PC에 이미 있는 파일이나 폴더를 고릅니다.', [['jar', 'JDBC 드라이버 jar'], ['dir', 'Tomcat이나 JDK 폴더'], ['mvn', 'Maven의 mvn.cmd']])
    if (!what) return
    const path = what === 'dir' ? await need.host.pickFolder() : await need.host.pickFile(what === 'jar' ? 'JDBC 드라이버 고르기' : 'mvn.cmd 고르기', what === 'jar' ? 'jar' : 'cmd')
    if (path) await f.work(async () => { const [id, at] = await need.setup.register(path); await setup.backupTools('도구 등록 전'); setup.register(id, at); await load(); need.tell('등록했습니다.') })
  }
  draw(); void f.work(load)
  return f
}

type Way = 'swap' | 'try' | 'leave' | 'off'
/** The conditions of one tool, and what to do when they do not fit. */
export function conflict(setup: Setup, t: Tool, all: Tool[], done: () => void) {
  const rivals = all.filter(x => t.rivals.includes(x.id) && setup.toolOn(x.id)), bad = t.checks.filter(c => c.result === 'bad'), can = setup.canSwitch(t.id) && !!t.path && !bad.length
  const drop = !can && bad.length > 0 && setup.canSwitch(t.id) && setup.toolOn(t.id)
  let way: Way = drop ? 'leave' : 'swap', keep = true
  const why = bad.length ? `조건이 맞지 않습니다: ${bad.map(c => `${c.what} (${c.need} 필요, 지금 ${c.now})`).join(', ')}` : rivals.length ? `같은 일을 하는 도구가 켜져 있습니다: ${rivals.map(r => r.name).join(', ')}` : '모든 조건이 맞습니다.'
  const f = frame(`${t.name} 확인 결과`, why, [900, 700], done), marks = { ok: () => state(testIcon(15), '맞음'), bad: () => state(failIcon(15), '맞지 않음'), clash: () => rivals.length ? state(failIcon(15), '겹침') : state(testIcon(15), '맞음 (다른 것은 꺼짐)'), info: () => state(infoIcon(15), '참고') }
  f.body.append(table(['확인 항목', '필요한 조건', '현재 상태', '결과'], t.checks.map(c => ({ mark: c.result === 'bad' || c.result === 'clash' && rivals.length ? 'differs' : '', cells: [c.what, c.need, c.now, marks[c.result]()] })), '확인 항목', [26, 28, 28, 18]),
    h('h3', null, '어떻게 할까요?'))
  if (can) f.body.append(choices<Way>('어떻게 할까요?', [{ value: 'swap', text: rivals.length ? `${rivals.map(r => r.name).join(', ')}을 끄고 이것을 쓰기` : '이 도구 쓰기', note: '파일은 지우지 않고 Lane에서만 끕니다.' }, { value: 'try', text: '이번 실행에서만 써 보기', note: 'Lane을 다시 시작하면 지금 구성으로 돌아갑니다.' }, { value: 'leave', text: '바꾸지 않기', note: '지금 구성을 그대로 둡니다.' }], way, v => { way = v }), tick('바꾸기 전에 도구 구성 백업', true, v => { keep = v }))
  else f.body.append(...drop ? [choices<Way>('어떻게 할까요?', [{ value: 'leave', text: '바꾸지 않기', note: '조건을 맞춘 뒤 다시 확인합니다.' }, { value: 'off', text: '이 도구 끄기', note: 'Lane이 이 도구를 시작하지 않습니다.' }], way, v => { way = v })] : [], h('p', { class: 'su-note' }, bad.length ? `조건을 맞춘 뒤 이 창을 다시 여세요.${t.get ? ` 받는 곳: ${t.get}` : ''}` : '이 도구는 필요할 때 자동으로 쓰므로 켜고 끌 것이 없습니다.'))
  const end = () => { f.close(); done() }
  f.foot.append(button('계속', () => void f.work(async () => {
    if (can && way !== 'leave') { if (keep) await setup.backupTools(`${t.name} 쓰기 전`); await setup.setTools(Object.fromEntries([...rivals.map(r => [r.id, false] as const), [t.id, true] as const]), way === 'try') }
    if (drop && way === 'off') { await setup.backupTools(`${t.name} 끄기 전`); await setup.setTool(t.id, false) }
    end()
  }), { main: true }), button('Cancel', end))
  return f
}
export const toolsText = (name: string, setup: Setup) => { const s = setup.saved, g = setup.need.store.now.settings; return JSON.stringify({ name, off: s.off, added: s.added, parts: s.parts, tomcat: s.tomcat, java: g.java, jdk: g.jdk }) }
export function readTools(text: string) { const o = JSON.parse(text) as Record<string, unknown>, s = savedSetup(o); return { off: s.off, added: s.added, parts: s.parts, tomcat: s.tomcat, java: o.java !== false, jdk: typeof o.jdk === 'string' ? o.jdk : '' } }
