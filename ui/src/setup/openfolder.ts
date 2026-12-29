import { h } from '../dom'
import { folder, key } from '../paths'
import { errorText } from '../types'
import { button, choices, field, frame, table, tick } from './frame'
import type { Found, Survey } from './host'
import type { Setup } from './index'

/** Looks into a folder and opens what was picked. `way` "import" also gets the build ready. */
export function openFolder(setup: Setup, start: { path?: string; way?: 'plain' | 'import' } = {}) {
  const { need } = setup
  let path = start.path ?? '', way: 'plain' | 'import' = start.way ?? 'plain', turn = 0, all: Found[] = [], { dots, skipBig } = setup.saved
  const on = new Set<string>()
  const f = frame('폴더 또는 프로젝트 열기', 'Java 프로젝트가 아니어도 됩니다. 폴더를 고르면 안의 파일을 모두 볼 수 있습니다.', [980, 750])
  const at = field('폴더', path, v => { path = v; void look() }, { change: true, hint: '폴더 경로를 입력하거나 찾아보기를 누르세요' })
  const list = h('div', { class: 'su-list', 'aria-live': 'polite' }), open = button('열기', () => void go(), { main: true, off: true })
  at.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { path = at.value.trim(); void look() } })
  f.body.append(h('div', { class: 'su-row su-free' }, h('span', { class: 'su-name', style: 'width:51px' }, '폴더'), at, button('찾아보기…', async () => { const d = await need.host.pickFolder(); if (d) { path = at.value = d; await look() } })), list,
    h('h3', null, '여는 방법'), choices('여는 방법', [{ value: 'plain', text: '폴더 그대로 열기', note: '원본 폴더에 이클립스 설정 파일을 만들지 않습니다.' }, { value: 'import', text: '이클립스 프로젝트로 가져오기', note: '빌드와 서버 실행까지 쓸 때 고릅니다.' }], way, v => { way = v }, 'two'),
    tick('.gitignore, .env처럼 점으로 시작하는 파일도 보이기', dots, v => { dots = v }), tick('node_modules, target처럼 큰 폴더는 검색에서 빼기', skipBig, v => { skipBig = v }))
  f.foot.append(open, button('Cancel', () => f.close()))
  const say = (text: string) => { all = []; on.clear(); open.disabled = true; list.replaceChildren(h('p', { class: 'su-note' }, text)) }
  const draw = (s: Survey) => {
    all = [s.here, ...s.inside]; on.clear()
    // One project is opened as it is; a folder of projects gives its projects.
    const inside = s.inside.filter(x => x.project && !x.problem)
    for (const x of s.here.project || !inside.length ? [s.here] : inside) on.add(x.path)
    list.replaceChildren(table(['찾은 폴더', '내용', '형상관리', '실행 방법'], all.map((x, i) => ({ mark: x.problem ? 'off' : '', cells: [
      tickRow(x, i === 0), x.problem || x.kinds.join(', '), x.vcs || '없음', x.run || '실행 안 함'] })), '찾은 폴더', [30, 30, 19, 21]))
    open.disabled = !on.size
  }
  const tickRow = (x: Found, here: boolean) => { const e = h('input', { type: 'checkbox', disabled: !!x.problem, onchange: () => { if (e.checked) on.add(x.path); else on.delete(x.path); open.disabled = !on.size } }); e.checked = on.has(x.path); return h('label', { class: 'su-tick', title: x.path }, e, h('span', null, x.name, here ? h('small', null, '이 폴더 전체') : null)) }
  const look = async () => {
    const mine = ++turn, dir = path
    f.fail('')
    if (!dir) { say('열 폴더를 고르세요.'); return }
    say('폴더를 살펴보는 중…')
    try { const s = await need.setup.survey(dir); if (mine === turn && !f.gone()) draw(s) } catch (e) { if (mine === turn && !f.gone()) { say('이 폴더는 열 수 없습니다.'); f.fail(errorText(e)) } }
  }
  const go = () => f.work(async () => {
    const paths = all.filter(x => on.has(x.path)).map(x => x.path)
    const s = setup.saved, changed = s.dots !== dots || s.skipBig !== skipBig
    setup.keep({ dots, skipBig })
    if (changed) await need.refreshTree()
    f.close()
    await setup.open(paths, way === 'import')
  })
  if (!path) { const last = need.root() || need.store.now.folders[0]; path = last ? folder(last) : '' }
  if (path) { at.value = path; void look() } else { say('열 폴더를 고르세요.'); void setup.facts().then(x => { if (!path && !f.gone() && key(at.value) === '') { path = at.value = x.home } }, () => undefined) }
  return f
}
