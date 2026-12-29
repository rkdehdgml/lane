import type { Command } from '../commands'
import { h } from '../dom'
import { icon } from '../icons'
import { openLayer } from '../layers'

import type { Settings, Theme } from '../store'
import type { Jdk } from '../types'
import { button, choices, field, frame, row, select, table, tick } from './frame'
import type { Setup } from './index'
import { clashes, keysOf, type KeyPlan, planned, SCHEMES, type Scheme, showKeys, stroke, TABLE } from './keys'
import { freshSetup, type SetupSaved } from './saved'

type Own = Pick<SetupSaved, 'scheme' | 'custom' | 'doubleShift' | 'warnKeys' | 'fontSize' | 'wrap' | 'encoding' | 'formatter' | 'egov' | 'tomcat' | 'parts' | 'off'>
interface Draft { theme: Theme; settings: Settings; own: Own }
interface Leaf { id: string; name: string; words?: string; /** another window, instead of a page here */ go?: () => void }
interface Branch extends Partial<Leaf> { name: string; kids?: Leaf[]; shut?: boolean }

/** All settings behind one tree. Nothing counts before Apply. */
export function preferences(setup: Setup, first = 'keys') {
  const { need } = setup
  const own = (s: SetupSaved): Own => structuredClone({ scheme: s.scheme, custom: s.custom, doubleShift: s.doubleShift, warnKeys: s.warnKeys, fontSize: s.fontSize, wrap: s.wrap, encoding: s.encoding, formatter: s.formatter, egov: s.egov, tomcat: s.tomcat, parts: s.parts, off: s.off })
  const read = (): Draft => ({ theme: need.store.now.theme, settings: { ...need.store.now.settings }, own: own(setup.saved) })
  let d = read(), on = first, find = '', more = false, jdks: Jdk[] | null = null
  const f = frame('Preferences', '', [980, 740])
  f.body.classList.add('su-split')
  const leave = (run: () => void) => () => { f.close(); run() }
  const branches: Branch[] = [
    { name: 'General', kids: [{ id: 'appearance', name: 'Appearance', words: '화면 색 밝게 어둡게' }, { id: 'editors', name: 'Editors', words: '글자 크기 줄 바꿈' }, { id: 'keys', name: 'Keys', words: '단축키 키 배열 이클립스 VS Code 인텔리제이 Shift' }, { id: 'startup', name: 'Startup and Shutdown', words: '성능 시작 메모리', go: leave(() => setup.performance()) }] },
    { id: 'java', name: 'Java', words: 'JDK 메모리 분석 쉬면 끄기 힙', shut: true, kids: [{ id: 'style', name: 'Code Style', words: '코드 정렬 인코딩 formatter' }, { id: 'javaEditor', name: 'Editor', words: '저장 자동 컴파일' }] },
    { id: 'script', name: 'JavaScript, TypeScript', words: '언어 분석 서버' }, { id: 'python', name: 'Python', words: '언어 분석 서버' }, { id: 'egov', name: 'eGovFrame', words: '전자정부 실행환경' }, { id: 'maven', name: 'Maven', words: 'settings.xml 저장소 mvn' }, { id: 'server', name: 'Server', words: 'Tomcat 톰캣', ...need.runtimes ? { shut: true, kids: [{ id: 'runtimes', name: 'Runtime Environments', words: 'Tomcat 톰캣 JRE 서버 추가 설치 폴더' }] } : {} },
    { name: 'Team', kids: [{ id: 'git', name: 'Git', words: '형상관리' }, { id: 'svn', name: 'SVN', words: '형상관리' }, { id: 'share', name: '다른 형상관리', words: 'Mercurial Perforce CVS', go: leave(() => need.run('share')) }] },
    { id: 'agents', name: '에이전트', words: 'Claude Codex', go: leave(() => need.run('agentPrefs')) },
  ]
  const leaves = branches.flatMap(b => [b, ...b.kids ?? []])
  // Other windows call a page by its name; a branch without a page of its own means its first one.
  const wanted = leaves.find(l => l.id === first) ?? leaves.find(l => l.name === first)
  on = wanted?.id ?? (wanted as Branch | undefined)?.kids?.[0]?.id ?? 'keys'
  const shut = new Set(branches.filter(b => b.shut && !b.kids?.some(k => k.id === on)).map(b => b.name)), tree = h('div', { class: 'su-tree', role: 'tree', 'aria-label': '설정' }), side = h('div', { class: 'su-side' }, field('설정 검색', '', v => { find = v; drawTree() }, { hint: '설정 검색' }), tree), page = h('div', { class: 'su-main' }), foot = h('div', { class: 'su-buttons' }), main = h('div', { class: 'su-pref' }, page, foot)
  f.body.append(side, main)
  const flat = (s: string) => s.toLowerCase().replace(/\s/g, '')
  const pick = (l: Partial<Leaf>) => { if (l.go) { l.go(); return } if (l.id) { on = l.id; f.fail(''); drawTree(); drawPage() } }
  const drawTree = () => {
    const t = flat(find), fits = (x: Partial<Leaf>) => flat((x.name ?? '') + (x.words ?? '')).includes(t), rows: HTMLElement[] = []
    const line = (l: Partial<Leaf>, depth: number, twist: HTMLElement | null, open?: boolean) => h('div', { class: 'su-leaf' + (l.id === on ? ' on' : ''), role: 'treeitem', 'aria-level': String(depth + 1), 'aria-selected': String(l.id === on), 'aria-expanded': open === undefined ? null : String(open), tabindex: l.id === on ? '0' : '-1', 'data-id': l.id ?? l.name!, style: `padding-left:${5 + depth * 14}px`,
      onclick: () => { if (l.id) pick(l); else twist!.click() }, onkeydown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); (e.currentTarget as HTMLElement).click() } } }, twist ?? h('span', { class: 'su-twist' }), l.name!)
    for (const b of branches) {
      const kids = (b.kids ?? []).filter(k => !t || fits(k) || fits(b))
      if (t && !fits(b) && !kids.length) continue
      const open = !!t || !shut.has(b.name)
      rows.push(line(b, 0, b.kids ? h('button', { type: 'button', class: 'su-twist', tabindex: '-1', 'aria-label': `${b.name} ${open ? '접기' : '펼치기'}`, onclick: (e: Event) => { e.stopPropagation(); if (shut.has(b.name)) shut.delete(b.name); else shut.add(b.name); drawTree() } }, icon(open ? 'down' : 'chevron', 12)) : null, b.kids ? open : undefined))
      // A press on Java itself opens it too.
      if (open) rows.push(...kids.map(k => line(k, 1, null)))
    }
    const had = tree.contains(document.activeElement)
    tree.replaceChildren(...rows.length ? rows : [h('p', { class: 'su-note' }, '맞는 설정이 없습니다.')])
    if (had) (tree.querySelector<HTMLElement>('.on') ?? tree.querySelector<HTMLElement>('.su-leaf'))?.focus({ preventScroll: true })
  }
  tree.addEventListener('keydown', e => {
    const all = [...tree.querySelectorAll<HTMLElement>('.su-leaf')], i = all.indexOf(document.activeElement as HTMLElement), step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (step) { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, i + step))]?.focus() }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && i >= 0 && all[i]!.getAttribute('aria-expanded') === String(e.key === 'ArrowLeft')) { e.preventDefault(); all[i]!.querySelector('button')?.click() }
  })
  const S = () => d.settings, O = () => d.own, hint = (t: string) => row('', h('small', { class: 'su-hint' }, t))
  const plan = (): KeyPlan => ({ scheme: O().scheme, custom: O().custom, doubleShift: O().doubleShift })
  /** Waits for a stroke. */
  const capture = (c: Command) => {
    const says = h('p', null, '쓸 키를 누르세요. Esc를 누르면 그대로 둡니다.')
    const box = h('div', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': c.name, tabindex: '-1' }, h('h2', null, c.name), says, h('div', { class: 'buttons' }, button('배열의 키로', () => { const { [c.id]: _, ...rest } = O().custom; O().custom = rest; end() }), button('키 없음', () => { O().custom = { ...O().custom, [c.id]: '' }; end() }), button('취소', () => end())))
    const shade = h('div', { class: 'shade center' }, box), close = openLayer(shade, () => end()), end = () => { close(); drawPage() }
    box.addEventListener('keydown', e => {
      if (e.key === 'Tab' || e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) return
      e.preventDefault(); e.stopPropagation()
      const k = stroke(e)
      if (k) { O().custom = { ...O().custom, [c.id]: k }; end() } else if (!/^(Control|Shift|Alt)/.test(e.code)) says.textContent = '글자를 입력하는 키는 쓸 수 없습니다. Ctrl이나 Alt와 함께 누르거나 F키를 누르세요.'
    })
    box.focus()
  }
  const language = (kind: string, name: string) => {
    const state = h('small', { class: 'su-hint' }, '이 PC에 있는지 살펴보는 중…'), id = 'lang:' + kind
    void need.host.lang.find(kind).then(s => { state.textContent = s ? `이 PC에서 찾은 분석 서버: ${s}` : `이 PC의 PATH에 ${name} 분석 서버가 없습니다. 받는 곳은 플러그인 관리에서 볼 수 있습니다.` }, e => { state.textContent = String(e) })
    return [h('h3', null, name), tick(`${name} 분석 쓰기`, !O().off.includes(id), v => { O().off = v ? O().off.filter(x => x !== id) : [...O().off, id] }, { note: '자동 완성과 오류 표시를 이 PC의 언어 분석 서버로 합니다.' }), row('', state), row('', button('플러그인 관리 열기', leave(() => setup.plugins())))]
  }
  const file = (label: string, get: () => string, set: (v: string) => void, title: string, ext: string, text: string) => { const e = field(label, get(), set, { hint: text }); return row(label, e, button('찾아보기…', async () => { const p = await need.host.pickFile(title, ext); if (p) { set(p); e.value = p } })) }
  const pages: Record<string, () => (Node | null)[]> = {
    appearance: () => [h('h3', null, 'Appearance'), row('화면 색', select('화면 색', [['system', '시스템 설정'], ['light', '밝게'], ['dark', '어둡게']], d.theme, v => { d.theme = v as Theme }))],
    editors: () => [h('h3', null, 'Editors'), row('글자 크기', select('글자 크기', [...new Set([12, 13, 14, 15, 16, 18, 20, 24, O().fontSize])].sort((a, b) => a - b).map(n => [String(n), n + 'px']), String(O().fontSize), v => { O().fontSize = Number(v) })), tick('긴 줄을 화면 너비에 맞춰 바꿔 보이기', O().wrap, v => { O().wrap = v }, { note: '파일의 내용은 바뀌지 않습니다.' })],
    keys: () => {
      const command = (id: string) => need.commands.find(c => c.id === id), others = need.commands.filter((c, i, all) => c.id !== 'everywhere' && !TABLE.some(t => t[0] === c.id) && all.findIndex(x => x.id === c.id) === i && (planned(plan(), c) || keysOf('eclipse', c)))
      const cell = (c: Command) => h('button', { type: 'button', class: 'su-key', title: c.id in O().custom ? '직접 정한 키입니다. 누르면 바꿉니다.' : '누르면 다른 키로 바꿉니다.', onclick: () => capture(c) }, showKeys(planned(plan(), c)) || '없음')
      const lines = (all: [Command, string][]) => all.map(([c, text]) => ({ cells: [text, h('kbd', null, showKeys(keysOf('eclipse', c)) || '없음'), cell(c)] }))
      const all = clashes(need.commands, plan())
      // The commands that the mockup does not name; closed, so that the page reads like it.
      const rest = h('details', { class: 'su-more', open: more }, h('summary', null, `다른 명령 ${others.length}개의 키`), table(['기능', '이클립스', '선택한 배열'], lines(others.map(c => [c, c.name])), '다른 명령의 단축키', [40, 30, 30]))
      rest.addEventListener('toggle', () => { more = rest.open })
      return [h('h3', null, 'Keys'), h('p', { class: 'side su-wrap' }, '키 배열을 바꿔도 메뉴 위치와 화면 구성은 달라지지 않습니다.'), choices<Scheme>('키 배열', SCHEMES.map(([value, text]) => ({ value, text, note: value === 'eclipse' ? '기본값, 쓰던 그대로' : 'Windows 기본 배열' })), O().scheme, v => { O().scheme = v; O().custom = {}; drawPage() }, 'three'),
        table(['기능', '이클립스', '선택한 배열'], lines(TABLE.flatMap(([id, text]) => { const c = command(id); return c ? [[c, text] as [Command, string]] : [] })), '단축키', [40, 30, 30]),
        all.length ? h('p', { class: 'su-warn', role: 'status' }, '겹치는 키: ' + all.map(x => `${showKeys(x.keys)} (${x.a.name}, ${x.b.name})`).join(', ')) : null,
        tick('Shift를 두 번 누르면 통합 검색 열기', O().doubleShift, v => { O().doubleShift = v }), tick('키가 겹치면 저장 전에 알려 주기', O().warnKeys, v => { O().warnKeys = v }),
        others.length ? rest : null]
    },
    java: () => {
      const all = jdks ?? [], now = S().jdk
      return [h('h3', null, 'Java'), tick('Java 분석', S().java, v => { S().java = v }, { note: '자동 완성, 오류 표시, 정의 이동, 디버그에 씁니다.' }),
        row('메모리 한도', select('메모리 한도', [['384', '384MB'], ['512', '512MB'], ['1024', '1GB'], ['2048', '2GB'], ['4096', '4GB']], String(S().heap), v => { S().heap = Number(v) })), row('쉬면 끄기', select('쉬면 끄기', [['5', '5분'], ['10', '10분'], ['30', '30분'], ['100000', '끄지 않음']], String(S().idle), v => { S().idle = Number(v) })), hint('이 시간 동안 쓰지 않으면 꺼서 메모리를 돌려줍니다.'),
        row('JDK', select('JDK', [['', !jdks ? '찾는 중…' : all.length ? `자동 (JDK ${all[0]!.version})` : '찾은 JDK 없음'], ...all.map(j => [j.path, `JDK ${j.version}  ${j.path}`] as [string, string]), ...now && !all.some(j => j.path === now) ? [[now, jdks ? `${now} (JDK가 아님)` : now] as [string, string]] : []], now, v => { S().jdk = v }), button('폴더 고르기', async () => { const p = await need.host.pickFolder(); if (p) { S().jdk = p; await loadJdks(p); drawPage() } })), hint('프로젝트를 분석하고 실행할 때 씁니다.')]
    },
    style: () => [h('h3', null, 'Code Style'), file('정렬 규칙', () => O().formatter, v => { O().formatter = v }, '이클립스 formatter XML 고르기', 'xml', '비워 두면 기본 규칙'), hint('이클립스에서 내보낸 Formatter XML을 그대로 씁니다.'), row('파일 인코딩', select('파일 인코딩', [['UTF-8', 'UTF-8'], ['EUC-KR', 'EUC-KR (MS949)']], O().encoding, v => { O().encoding = v as 'UTF-8' })), hint('아직 한글이 없는 Java, JSP, SQL 파일에 한글을 처음 저장할 때의 인코딩입니다. 이미 한글이 있는 파일은 그 인코딩을 지킵니다.')],
    javaEditor: () => [h('h3', null, 'Editor'), tick('저장할 때 자동으로 컴파일', S().auto, v => { S().auto = v }, { note: '저장할 때 바뀐 파일만 검사합니다.' })],
    script: () => language('script', 'JavaScript, TypeScript'), python: () => language('python', 'Python'),
    egov: () => [h('h3', null, 'eGovFrame'), row('실행환경 버전', select('실행환경 버전', [['5.0', '5.0'], ['4.3', '4.3']], O().egov, v => { O().egov = v as '5.0' })), hint('새 전자정부 프로젝트를 만들 때 먼저 고를 버전입니다.')],
    maven: () => [h('h3', null, 'Maven'), file('settings.xml', () => S().maven, v => { S().maven = v }, 'settings.xml 고르기', 'xml', '비워 두면 기본 위치(.m2)'), hint('회사 저장소를 쓰면 그 설정 파일을 고르세요.'), tick('Maven 쓰기', O().parts.maven !== 'off', v => { O().parts.maven = v ? 'first' : 'off' }, { note: '끄면 pom.xml을 가져오지 않습니다.' })],
    server: () => { const e = field('Tomcat 폴더', O().tomcat, v => { O().tomcat = v }, { hint: '새 웹 프로젝트와 팀 설정 비교에 쓸 Tomcat' }); return [h('h3', null, 'Server'), row('Tomcat 폴더', e, button('찾아보기…', async () => { const p = await need.host.pickFolder(); if (p) e.value = O().tomcat = p })), need.runtimes ? row('', button('Runtime Environments 열기', () => { shut.delete('Server'); pick({ id: 'runtimes' }) })) : null, tick('서버와 JSP 도구 쓰기', O().parts.server !== 'off', v => { O().parts.server = v ? 'first' : 'off' })] },
    runtimes: () => [h('h3', null, 'Server Runtime Environments'), h('p', { class: 'side su-wrap' }, '서버를 돌릴 Tomcat을 더하고, 고치고, 목록에서 뺍니다. 여기서 바꾼 것은 바로 저장됩니다.'), need.runtimes!()],
    git: () => [h('h3', null, 'Git'), tick('Git 쓰기', O().parts.git !== 'off', v => { O().parts.git = v ? 'first' : 'off' }, { note: '끄면 변경 목록과 커밋을 읽지 않습니다. 파일은 그대로입니다.' }), found('git', 'Git')],
    svn: () => [h('h3', null, 'SVN'), found('svn', 'svn 명령줄 도구'), hint('저장소에 연결하는 일은 "다른 형상관리"에서 합니다.')],
  }
  const found = (id: 'git' | 'svn', name: string) => { const e = h('small', { class: 'su-hint' }, '이 PC에 있는지 살펴보는 중…'); void setup.facts().then(x => { e.textContent = x[id] ? `${name}: ${x[id]}` : id === 'svn' ? 'svn 명령줄 도구를 찾지 못했습니다. TortoiseSVN 설치에서 command line client tools를 고르거나 SlikSVN을 설치하세요.' : 'Git을 찾지 못했습니다. git-scm.com에서 설치하세요.' }, x => { e.textContent = String(x) }); return row('', e) }
  const drawPage = () => { const focus = (page.contains(document.activeElement) ? document.activeElement as HTMLInputElement : null), was = focus && [focus.getAttribute('aria-label'), focus.value]; page.replaceChildren(...pages[on]!().filter(x => x !== null)); if (was?.[1]) [...page.querySelectorAll<HTMLInputElement>('input, select')].find(e => was[0] ? e.getAttribute('aria-label') === was[0] : e.value === was[1] && e.type === 'radio')?.focus({ preventScroll: true }) }
  const loadJdks = async (more = S().jdk) => { jdks = (await need.host.java.info(need.root() || 'C:\\', more ? [more] : []).catch(() => ({ jdks: [] as Jdk[] }))).jdks }
  const defaults = () => {
    const s = own(freshSetup()), g = { java: true, auto: true, heap: 512, idle: 10, jdk: '', maven: '' }
    const back: Record<string, () => void> = { appearance: () => { d.theme = 'system' }, editors: () => { O().fontSize = s.fontSize; O().wrap = s.wrap }, keys: () => Object.assign(O(), { scheme: s.scheme, custom: {}, doubleShift: true, warnKeys: true }), java: () => Object.assign(S(), { java: true, heap: g.heap, idle: g.idle, jdk: '' }), style: () => { O().formatter = ''; O().encoding = s.encoding }, javaEditor: () => { S().auto = true }, script: () => { O().off = O().off.filter(x => x !== 'lang:script') }, python: () => { O().off = O().off.filter(x => x !== 'lang:python') }, egov: () => { O().egov = s.egov }, maven: () => { S().maven = ''; O().parts.maven = 'first' }, server: () => { O().tomcat = ''; O().parts.server = 'first' }, runtimes: () => undefined, git: () => { O().parts.git = 'first' }, svn: () => undefined }
    back[on]!(); drawPage()
  }
  const apply = async () => {
    const all = O().warnKeys ? clashes(need.commands, plan()) : []
    // The keys are what a person came for; a clash is told before anything is kept.
    if (all.length && !await setup.askYes('키가 겹칩니다', all.map(x => `${showKeys(x.keys)}: ${x.a.name}, ${x.b.name}`).join('\n') + '\n\n그대로 저장하면 먼저 있는 명령만 실행됩니다.', '그대로 저장')) return false
    for (const [name, p, old] of [['settings.xml', S().maven, need.store.now.settings.maven], ['정렬 규칙', O().formatter, setup.saved.formatter]] as const) if (p.trim() && p !== old) { try { await need.host.read(p) } catch { need.tell(`${name} 파일을 찾을 수 없습니다: ${p}`); return false } }
    const was = need.store.now.settings, java = (['java', 'heap', 'jdk', 'maven', 'auto'] as const).some(k => was[k] !== S()[k]) || setup.saved.formatter !== O().formatter || setup.saved.parts.maven !== O().parts.maven
    if (S().heap !== was.heap) setup.keep({ heapAuto: false })
    need.store.set({ settings: { ...S() } })
    if (d.theme !== need.store.now.theme) need.theme(d.theme)
    const cat = setup.saved.tomcat
    setup.keep(structuredClone(O()))
    if (cat !== O().tomcat) need.tomcatChanged?.()
    if (java) need.javaRestart()
    return true
  }
  foot.append(button('Restore Defaults', defaults), button('Apply', () => void f.work(async () => { if (await apply()) { d = read(); drawPage(); need.tell('설정을 적용했습니다.') } })))
  f.foot.append(button('Apply and Close', () => void f.work(async () => { if (await apply()) f.close() }), { main: true }), button('Cancel', () => f.close()))
  drawTree(); drawPage()
  void loadJdks().then(() => { if (!f.gone() && on === 'java') drawPage() })
  return f
}
