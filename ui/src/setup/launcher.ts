import { h } from '../dom'
import { folder } from '../paths'
import { button, choices, frame, tick } from './frame'
import type { Setup } from './index'
import { keepWorkspace, MODES, type Mode, workspaceOf } from './saved'

/** Chooses the set of projects to work with. `first` is the start of the program: leaving it opens nothing. */
export function launcher(setup: Setup, first = false) {
  const { need } = setup, s = setup.saved
  let mode: Mode = s.mode, silent = false
  const f = frame('Select a directory as workspace', '작업공간과 시작 방식을 고르세요.', [760, 570], () => { if (first) setup.started() })
  const list = h('datalist', { id: 'su-spaces' }, ...s.workspaces.map(w => h('option', { value: w.path }, `프로젝트 ${w.folders.length}개`)))
  const at = h('input', { type: 'text', class: 'field', 'aria-label': 'Workspace', list: 'su-spaces', spellcheck: 'false', autocomplete: 'off', oninput: () => say() })
  const last = need.root() || need.store.now.folders[0]
  at.value = s.workspace || s.workspaces[0]?.path || (last ? folder(last) : '')
  const say = () => { const w = workspaceOf(s, at.value.trim()); at.title = w ? w.folders.length ? `지난번에 연 프로젝트 ${w.folders.length}개를 다시 엽니다.` : '아직 연 프로젝트가 없는 작업공간입니다.' : at.value.trim() ? '새 작업공간입니다. 이 폴더에서 열 프로젝트를 고르게 됩니다. 폴더에는 아무 파일도 만들지 않습니다.' : '프로젝트가 모여 있는 폴더를 고르세요.' }
  f.body.style.setProperty('--su-label', '81px')
  f.body.append(h('label', { class: 'su-row' }, h('span', { class: 'su-label' }, 'Workspace:'), at, button('Browse…', async () => { const d = await need.host.pickFolder(); if (d) { at.value = d; say() } })), list,
    h('h3', null, '시작 방식'), choices<Mode>('시작 방식', [{ value: 'lite', text: '필요할 때 켜기', note: '편집기, 검색, 형상관리로 시작하고 언어와 서버 도구는 처음 쓸 때 켭니다.' }, { value: 'web', text: '웹 개발', note: 'Java, JSP, 서버 도구를 미리 켭니다.' }, { value: 'full', text: '전체 기능', note: '모든 도구를 미리 켭니다. 시작이 느리고 메모리를 많이 씁니다.' }], mode, v => { mode = v }),
    tick('Use this as the default and do not ask again', silent, v => { silent = v }))
  f.foot.append(button('Launch', () => void go(), { main: true }), button('Cancel', () => { f.close(); if (first) setup.started() }))
  const go = () => f.work(async () => {
    const path = at.value.trim().replace(/(?<!:)[\\/]+$/, '')
    if (!path) throw new Error('작업공간으로 쓸 폴더를 고르세요.')
    const [found] = await need.setup.look([path])
    if (!found || found.problem) throw new Error(`${found?.problem || '열 수 없는 폴더입니다.'} 다른 폴더를 고르세요.`)
    const folders = workspaceOf(setup.saved, path)?.folders ?? [], was = setup.active
    // The projects that close now stay in the workspace that is left.
    setup.active = ''
    if (need.projects().length && !await need.closeProjects()) { setup.active = was; return }
    setup.keep({ ...keepWorkspace(setup.saved, path, folders), mode, parts: { ...MODES[mode] }, ask: !silent, askNext: false })
    setup.active = path
    await setup.applyTools()
    f.close()
    if (folders.length) await setup.open(folders, false); else if (found.project) await setup.open([path], false); else setup.folder({ path })
    if (first) await setup.reopen()
    setup.started()
  })
  say()
  if (!at.value) void setup.facts().then(x => { if (!at.value && !f.gone()) { at.value = x.home; say() } }, () => undefined)
  return f
}
