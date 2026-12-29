import { josa } from '../josa'
import { h } from '../dom'
import { testIcon, warnIcon } from '../icons'
import { base, below, folder, inside, key } from '../paths'
import { errorText, type Jdk } from '../types'
import { button, field, frame, state, table, tick } from './frame'
import type { Tool } from './host'
import type { Setup } from './index'
import type { Scheme } from './keys'
import type { SetupSaved } from './saved'

export const TEAM_PLACE = '.team\\lane-settings.json'
/** What a team shares. Only names, versions and places inside the project: no account, no password, no path of one computer. */
export interface TeamFile { encoding?: 'UTF-8' | 'EUC-KR'; formatter?: string; java?: number; tomcat?: string; maven?: string; tools?: string[]; /** what is written there and says nothing here */ odd?: Partial<Record<'encoding' | 'java' | 'tomcat', string>>; keys?: Scheme; layout?: { left: boolean; bottom: boolean; right: boolean }; run?: unknown }
const secret = /password|passwd|pwd|secret|token|credential|username/i
/** A path in the project, or null for anything else. */
const local = (x: unknown) => typeof x === 'string' && !/^([\\/]|[a-z]:)/i.test(x) && !x.split(/[\\/]/).includes('..') ? x : null
export function readTeam(text: string): TeamFile {
  let o: Record<string, unknown>
  try { o = JSON.parse(text) as Record<string, unknown>; if (!o || typeof o !== 'object' || Array.isArray(o)) throw 0 } catch { throw new Error('팀 설정 파일의 형식이 올바르지 않습니다. JSON인지 확인하세요.') }
  const t: TeamFile = {}
  const said = (k: 'encoding' | 'java' | 'tomcat', read: (v: string) => boolean) => { const v = o[k]; if ((typeof v === 'string' || typeof v === 'number') && String(v).trim() && !read(String(v).trim())) t.odd = { ...t.odd, [k]: String(v).trim().slice(0, 30) } }
  // Eclipse calls the Korean encoding MS949; Lane has one name for the whole family.
  said('encoding', v => { if (/^utf-?8$/i.test(v)) t.encoding = 'UTF-8'; else if (/^(euc-?kr|(x-)?(windows|ms|cp)-?949|ks_?c_?5601.*)$/i.test(v)) t.encoding = 'EUC-KR'; return !!t.encoding })
  const f = local(o.formatter), m = local(o.maven), l = o.layout as Record<string, unknown> | undefined
  if (f !== null) t.formatter = f
  if (m !== null) t.maven = m
  said('java', v => { const n = Number(/^(?:JavaSE-|JDK\s*)?(?:1\.)?(\d{1,2})$/i.exec(v)?.[1] ?? 0); if (n >= 8) t.java = n; return n >= 8 })
  said('tomcat', v => { const n = /^(?:Tomcat\s*)?v?(\d{1,2}(?:\.\d+)?)$/i.exec(v)?.[1]; if (n) t.tomcat = n; return !!n })
  if (Array.isArray(o.tools)) t.tools = o.tools.filter((x): x is string => typeof x === 'string' && /^[\w:.-]{1,60}$/.test(x)).slice(0, 100)
  if (o.keys === 'eclipse' || o.keys === 'vscode' || o.keys === 'intellij') t.keys = o.keys
  if (l && typeof l === 'object') t.layout = { left: l.left !== false, bottom: l.bottom !== false, right: l.right !== false }
  if (o.run && typeof o.run === 'object') t.run = o.run
  return t
}
export interface Mine { encoding: 'UTF-8' | 'EUC-KR'; formatter: string; java: number; tomcat: string; maven: string; /** switched on and there */ tools: string[] }
export interface TeamRow { id: 'encoding' | 'formatter' | 'java' | 'tomcat' | 'maven' | 'tools'; name: string; mine: string; team: string; state: string; same: boolean; /** nothing to compare with, and nothing to take over */ odd: boolean }
/** Compares only what the team file names; the rest has nothing to be different from. */
export function compare(m: Mine, t: TeamFile, nameOf: (id: string) => string = x => x): TeamRow[] {
  const rows: TeamRow[] = [], put = (id: TeamRow['id'], name: string, mine: string, team: string | undefined, same: boolean, state = same ? '같음' : '다름') => { const odd = team === undefined ? t.odd?.[id as 'java'] : undefined; rows.push({ id, name, mine, team: odd ?? team ?? '정하지 않음', state: odd ? '알 수 없는 값' : team === undefined ? '같음' : state, same: team === undefined || same, odd: !!odd }) }
  put('encoding', '파일 인코딩', m.encoding, t.encoding, m.encoding === t.encoding)
  put('formatter', '코드 정렬', m.formatter || '기본 규칙', t.formatter === undefined ? undefined : t.formatter || '기본 규칙', key(m.formatter) === key(t.formatter ?? ''))
  put('java', 'Java', m.java ? `JavaSE-${m.java}` : 'JDK 없음', t.java === undefined ? undefined : `JavaSE-${t.java}`, m.java === t.java)
  put('tomcat', 'Tomcat', m.tomcat ? `v${m.tomcat}` : '고르지 않음', t.tomcat === undefined ? undefined : `v${t.tomcat}`, m.tomcat === t.tomcat)
  put('maven', 'Maven 저장소', m.maven || '기본 위치', t.maven === undefined ? undefined : t.maven || '기본 위치', key(m.maven) === key(t.maven ?? ''))
  const lack = (t.tools ?? []).filter(x => !m.tools.includes(x))
  put('tools', '필수 도구', t.tools ? `${t.tools.length - lack.length}개 켜짐` : `${m.tools.length}개 켜짐`, t.tools ? `${t.tools.length}개` : undefined, !lack.length, lack.length ? `${lack.length}개 부족: ${lack.map(nameOf).join(', ')}` : '같음')
  return rows
}

/** Compares the settings of a team with mine and takes over what differs. */
export function teamSetup(setup: Setup) {
  const { need } = setup, root = need.root(), t = setup.saved.team
  let at = root ? `${root}\\${TEAM_PLACE}` : '', team: TeamFile | null = null, text = '', rows: TeamRow[] = [], jdks: Jdk[] = [], tools: Tool[] = [], turn = 0
  const f = frame('팀원과 같은 개발 환경 맞추기', '형상관리에 저장한 팀 설정 파일을 읽어 내 설정과 비교합니다. 비밀번호와 계정 이름은 팀 파일에 넣지 않습니다.', [900, 660])
  const path = field('설정 파일', at, v => { at = v }), list = h('div', { class: 'su-list', 'aria-live': 'polite' }), apply = button('다른 항목 0개 적용', () => void take(), { main: true, off: true }), save = button('현재 설정을 팀 파일로 저장', () => void write(), { off: !root })
  f.body.style.setProperty('--su-label', '81px')
  f.body.append(h('div', { class: 'su-row' }, h('span', { class: 'su-label' }, '설정 파일'), path, button('다시 읽기', () => void f.work(read), { icon: 'refresh' })), h('h3', null, '적용할 항목'), list,
    tick('단축키와 화면 배치는 내 설정 유지', t.keep, v => { setup.keep({ team: { ...setup.saved.team, keep: v } }); draw() }), tick('적용 전에 현재 설정 백업', t.backup, v => setup.keep({ team: { ...setup.saved.team, backup: v } })), tick('팀 설정이 바뀌면 알려 주기', t.watch, v => setup.keep({ team: { ...setup.saved.team, watch: v } })))
  f.foot.append(save, apply, button('Cancel', () => f.close()))
  const inRoot = (p: string) => p && inside(root, p) ? below(root, p) : p ? base(p) + ' (프로젝트 밖)' : ''
  const isOn = (x: Tool) => !!x.path && setup.toolOn(x.id)
  const mine = (): Mine => {
    const s = setup.saved, g = need.store.now.settings, java = (g.jdk ? jdks.find(j => key(j.path) === key(g.jdk)) : jdks[0])?.version ?? 0, cat = tools.find(x => x.id === 'tomcat:' + setup.tomcat.toLowerCase())
    return { encoding: s.encoding, formatter: inRoot(s.formatter), java, tomcat: cat?.version.split('.').slice(0, 2).join('.') ?? '', maven: inRoot(g.maven), tools: tools.filter(isOn).map(x => x.id) }
  }
  const extra = () => !setup.saved.team.keep && !!team && (!!team.keys && team.keys !== setup.saved.scheme || !!team.layout && (['left', 'bottom', 'right'] as const).some(k => team!.layout![k] !== need.store.now[`${k}Shown`]))
  const draw = () => {
    const n = rows.filter(r => !r.same).length
    apply.textContent = `다른 항목 ${n}개 적용`; apply.disabled = !team || !n && !extra()
    if (team) list.replaceChildren(table(['항목', '내 설정', '팀 설정', '상태'], rows.map(r => ({ cells: [r.name, r.mine, r.team, state(r.same && !r.odd ? testIcon(15) : warnIcon(15), r.state)] })), '적용할 항목', [24, 28, 30, 18]))
  }
  const facts = async () => { const g = need.store.now.settings; [jdks, tools] = await Promise.all([need.host.java.info(root, g.jdk ? [g.jdk] : []).then(i => i.jdks), setup.tools()]) }
  const read = async () => {
    const my = ++turn
    team = null; rows = []; draw()
    if (!root) { list.replaceChildren(h('p', { class: 'su-note' }, '열린 프로젝트가 없습니다. 팀 설정은 프로젝트마다 있으므로 프로젝트를 먼저 여세요.')); return }
    list.replaceChildren(h('p', { class: 'su-note' }, '설정을 읽는 중…'))
    const [got] = await Promise.all([need.host.read(at).then(x => ({ text: x.text, why: '' }), e => ({ text: '', why: errorText(e) })), facts()])
    if (my !== turn || f.gone()) return
    if (got.why) { list.replaceChildren(h('p', { class: 'su-note' }, `팀 설정 파일을 읽지 못했습니다: ${at}\n${got.why}\n팀에서 처음 만드는 것이라면 "현재 설정을 팀 파일로 저장"을 누르세요.`)); return }
    try { team = readTeam(got.text) } catch (e) { list.replaceChildren(h('p', { class: 'su-note' }, '이 파일로는 비교할 수 없습니다.')); throw e }
    text = got.text; setup.sawTeam(root, text)
    rows = compare(mine(), team, id => tools.find(x => x.id === id)?.name ?? id); draw()
  }
  const take = () => f.work(async () => {
    const now = team!, settings = { ...need.store.now.settings }, change: Partial<SetupSaved> = {}, left: string[] = []
    if (setup.saved.team.backup) await need.setup.backup('settings', JSON.stringify({ settings, setup: { ...setup.saved, before: null }, runs: { [root]: { ...need.store.now.runs[key(root)], args: undefined, vm: undefined } } }, null, 2))
    const off = new Set(setup.saved.off), parts = { ...setup.saved.parts }
    for (const r of rows.filter(r => !r.same)) {
      if (r.id === 'encoding') change.encoding = now.encoding!
      if (r.id === 'formatter') { const p = now.formatter ? `${root}\\${now.formatter}` : ''; if (p && !(await need.setup.times([p]))[0]) left.push(`코드 정렬: ${now.formatter} 파일이 프로젝트에 없습니다.`); else change.formatter = p }
      if (r.id === 'maven') { const p = now.maven ? `${root}\\${now.maven}` : ''; if (p && !(await need.setup.times([p]))[0]) left.push(`Maven 저장소: ${now.maven} 파일이 프로젝트에 없습니다.`); else settings.maven = p }
      if (r.id === 'java') { const j = jdks.find(j => j.version === now.java); if (j) settings.jdk = j.path; else left.push(`Java: 이 PC에 JDK ${josa(String(now.java), '이')} 없습니다. 설치한 뒤 다시 적용하세요.`) }
      if (r.id === 'tomcat') { const c = tools.find(x => x.id.startsWith('tomcat:') && x.version.startsWith(now.tomcat + '.')); if (c) change.tomcat = c.path; else left.push(`Tomcat: v${now.tomcat} 폴더를 플러그인 관리의 "도구 등록…"에서 등록한 뒤 다시 적용하세요.`) }
      if (r.id === 'tools') for (const id of now.tools!) { const x = tools.find(x => x.id === id); if (!x?.path) left.push(`${x?.name ?? id}: 이 PC에 없습니다.${x?.get ? ` 받는 곳: ${x.get}` : ''}`); else if (!isOn(x)) { if (id === 'java') settings.java = true; else if (id === 'git' || id === 'maven' || id === 'db') parts[id] = 'first'; else off.delete(id) } }
    }
    if (!setup.saved.team.keep) { if (now.keys) { change.scheme = now.keys; change.custom = {} } if (now.layout) need.store.set({ leftShown: now.layout.left, bottomShown: now.layout.bottom, rightShown: now.layout.right }) }
    need.store.set({ settings }); setup.keep({ ...change, off: [...off], parts })
    if (now.run) need.takeRun(JSON.stringify(now.run))
    await setup.applyTools(); need.javaRestart(); need.layout(); f.close()
    if (left.length) await setup.askYes('적용하지 못한 항목이 있습니다', left.join('\n'), '확인', false); else need.tell('팀 설정을 적용했습니다.')
  })
  const write = () => f.work(async () => {
    if (!inside(root, at)) throw new Error('팀 설정 파일은 이 프로젝트 안에 저장하세요. 그래야 형상관리로 함께 나눌 수 있습니다.')
    await facts()
    const m = mine(), s = setup.saved, outside: string[] = [], keep = (p: string, name: string) => { if (p && !inside(root, p)) { outside.push(name); return undefined } return p ? below(root, p) : '' }
    let run: unknown
    try { run = JSON.parse(need.runText()) } catch { run = undefined }
    // Names of accounts and words that look like passwords never leave this computer, whatever the part they come from says.
    const clean = (x: unknown): unknown => Array.isArray(x) ? x.map(clean).filter(v => v !== undefined) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => !secret.test(k) && !/^(user|jar|home|mvn)$/.test(k)).map(([k, v]) => [k, clean(v)]).filter(([, v]) => v !== undefined)) : typeof x === 'string' && (secret.test(x) || /user=|\/\/[^/@\s]+@/i.test(x)) ? undefined : x
    const o: TeamFile = { encoding: s.encoding, formatter: keep(s.formatter, '코드 정렬 규칙'), ...m.java ? { java: m.java } : {}, ...m.tomcat ? { tomcat: m.tomcat } : {}, maven: keep(need.store.now.settings.maven, 'Maven settings.xml'), tools: m.tools.filter(id => !/^(driver|tomcat):/.test(id)), keys: s.scheme, layout: { left: need.store.now.leftShown, bottom: need.store.now.bottomShown, right: need.store.now.rightShown }, ...run ? { run: clean(run) } : {} }
    const body = JSON.stringify(o, null, 2) + '\n', old = await need.host.read(at).catch(() => null)
    if (old) { if (!await setup.askYes('팀 설정 파일을 바꿀까요?', `${at}\n\n이미 있는 팀 설정 파일의 내용이 지금 내 설정으로 바뀝니다.`, '바꾸기')) return; await need.host.save({ ...old, text: body.replace(/\n/g, old.eol) }) } else {
      const dir = folder(at)
      if (!inside(root, folder(dir)) && key(dir) !== key(root)) throw new Error('프로젝트 폴더나 그 바로 아래 폴더에 저장하세요.')
      if (key(dir) !== key(root)) await need.host.list(dir, true).catch(() => need.host.create(folder(dir), base(dir), true, ''))
      await need.host.create(dir, base(at), false, body)
    }
    await need.refreshTree(); await read()
    need.tell(`팀 파일로 저장했습니다.${outside.length ? ` ${outside.join(', ')}은 프로젝트 밖에 있어 뺐습니다.` : ''}`)
  })
  void f.work(read)
  return f
}
