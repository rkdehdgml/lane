import { h } from '../dom'
import { icon, infoIcon, testIcon, warnIcon } from '../icons'
import { openLayer } from '../layers'
import { base, key } from '../paths'
import { errorText } from '../types'
import type { Found } from './host'
import { kindsOfTool, type Lines, type Model, type Tool } from './model'
import { button } from './parts'

const none: Lines = { status: '', diff: '', pull: '', commit: '' }
/** The usual commands of a tool, to be changed at will. */
export const usualLines = (tool: Tool, program = ''): Lines => {
  const p = /\s/.test(program) ? `"${program}"` : program || tool
  return tool === 'hg' ? { status: `${p} status .`, diff: `${p} diff {file}`, pull: `${p} pull -u`, commit: `${p} commit -A -m {message} {files}` }
    : tool === 'cvs' ? { status: `${p} -n -q update`, diff: `${p} -q diff -u {file}`, pull: `${p} -q update -d -P`, commit: `${p} commit -m {message} {files}` } : { ...none }
}
const names: Record<Tool, string> = { git: 'Git', svn: 'SVN', hg: 'Mercurial', p4: 'Perforce', cvs: 'CVS', cmd: '그 밖의 도구', none: '연결 안 함' }

/** Asks which tool a project uses. True when something was connected. */
export function share(model: Model, root: string): Promise<boolean> {
  return new Promise(done => {
    const { need } = model, old = model.project(root), seen = model.of(root)
    let tool: Tool = old.tool ?? (seen?.way === 'svn' ? 'svn' : 'git'), found: Map<string, Found> | null = null, top = seen?.way === 'git' && !seen.error ? seen.top : '', working = seen?.way === 'svn', url = working ? seen!.url : '', busy = false
    const lines = new Map<Tool, Lines>(old.tool && old.lines ? [[old.tool, old.lines]] : [])
    const fields = h('div', { class: 'vc-fields' }), why = h('p', { class: 'red vc-wrong', role: 'alert' }), list = h('div', { class: 'vc-tools', role: 'radiogroup', 'aria-label': '도구' })
    const auto = h('input', { type: 'checkbox', checked: model.saved.auto })
    const end = (yes: boolean) => { close(); done(yes) }
    const finish = button('Finish', () => void go(), { main: true }), cancel = button('Cancel', () => end(false))
    const state = (t: Tool): { mark: 'ok' | 'info' | 'warn'; text: string; off: string } => {
      if (t === 'none') return { mark: 'info', text: 'Local History만 사용', off: '' }
      if (t === 'cmd') return { mark: 'info', text: '상태, 비교, 받기, 커밋 명령을 직접 등록', off: '' }
      if (!found) return { mark: 'info', text: '이 PC에 있는지 살펴보는 중…', off: '이 PC에 도구가 있는지 살펴보는 중입니다.' }
      const f = found.get(t), lack = !f || !!f.problem, says = f?.problem || '이 PC에서 찾지 못했습니다.'
      if (lack) return { mark: 'warn', text: t === 'svn' ? 'svn 명령줄 도구가 없음' : t === 'git' ? 'Git이 없음' : '이 PC에 프로그램이 없음', off: t === 'cvs' ? '' : `${says} ${t === 'svn' ? 'TortoiseSVN 설치 프로그램에서 command line client tools를 함께 설치하면 쓸 수 있습니다.' : t === 'git' ? 'Git for Windows를 설치하면 쓸 수 있습니다.' : '설치한 뒤 이 창을 다시 여세요.'}` }
      return { mark: t === 'git' || t === 'svn' ? 'ok' : 'info', text: t === 'git' || t === 'svn' ? `Lane에서 바로 사용 (${f.version})` : `명령으로 연결 (${f.version})`, off: '' }
    }
    const field = (label: string, value: string, more: { read?: boolean; hint?: string; input?: (v: string) => void; button?: HTMLElement } = {}) => {
      const e = h('input', { type: 'text', class: 'field', 'aria-label': label, spellcheck: 'false', autocomplete: 'off', readonly: !!more.read, placeholder: more.hint ?? null, oninput: () => { more.input?.(e.value); why.textContent = '' } })
      e.value = value
      return h('label', { class: 'vc-field' }, h('span', null, label), e)
    }
    const text = (s: string) => h('p', { class: 'vc-note' }, s)
    const now = (): Lines => { let l = lines.get(tool); if (!l) lines.set(tool, l = usualLines(tool, tool === 'cvs' ? found?.get('cvs')?.path || '' : '')); return l }
    const commands = () => { const l = now(), one = (k: keyof Lines, label: string, hint: string) => field(label, l[k], { hint, input: v => { l[k] = v } })
      return [one('status', '상태 확인 명령', '예: tool status'), one('diff', '비교 명령', '예: tool diff {file}'), one('pull', '받기 명령', '예: tool update'), one('commit', '커밋 명령', '예: tool commit -m {message} {files}'),
        text('{file}은 비교할 파일, {files}는 고른 파일, {message}는 커밋 메시지로 바뀝니다. 명령은 이 PC의 Lane 설정에만 저장되고, 형상관리 화면에서 단추를 누를 때만 실행됩니다.')] }
    const draw = () => {
      const s = state(tool)
      // The buttons stay the same elements, so that the arrow keys keep working.
      for (const row of list.children) { const t = row.getAttribute('data-tool') as Tool, x = state(t); row.classList.toggle('on', t === tool); row.querySelector('small')!.textContent = x.text; const m = row.querySelector('.vc-sign')!; m.className = `vc-sign vc-is-${x.mark}`; m.setAttribute('aria-label', { ok: '정상', info: '정보', warn: '주의' }[x.mark]); m.replaceChildren(x.mark === 'ok' ? testIcon(14) : x.mark === 'warn' ? warnIcon(14) : infoIcon(14)) }
      const lack = s.off ? [text(s.off)] : []
      fields.replaceChildren(...tool === 'git' ? [field('저장소 위치', top || root + '\\.git', { read: true }), text(top ? key(top) === key(root) ? '이미 Git 저장소입니다. 그대로 연결합니다.' : '상위 폴더의 Git 저장소에 들어 있는 프로젝트입니다. 그 저장소에 연결합니다.' : 'Finish를 누르면 이 폴더에 새 저장소를 만듭니다. 파일은 바뀌지 않습니다.'), ...lack]
        : tool === 'svn' ? [field('저장소 URL', url, { read: working, hint: 'svn:// 또는 https://로 시작하는 주소', input: v => { url = v } }), field('폴더', sub, { read: working, hint: '저장소 안의 폴더, 예: /trunk/이름', input: v => { sub = v } }), text(working ? '이미 SVN 작업 폴더입니다. 그대로 연결합니다.' : '저장소에 이미 있는 폴더여야 합니다. 이 프로젝트의 파일은 덮어쓰지 않고, 저장소와 다른 파일은 바뀐 파일로 나옵니다. Lane은 비밀번호를 묻지 않으므로 로그인이 필요한 서버는 다른 프로그램에서 한 번 로그인해 두세요.'), ...lack]
        : tool === 'none' ? [text('나중에 언제든 연결할 수 있습니다.'), text('저장소 폴더(.git, .svn)는 지우지 않습니다.')]
        : tool === 'cmd' ? commands()
        : s.off ? lack
        : [text(tool === 'p4' ? 'Lane에는 Perforce 전용 화면이 없습니다. 작업 공간과 로그인은 p4에서 먼저 맞추고, 아래에 쓸 명령을 적으세요. 이력과 병합은 p4에서 합니다.' : `Lane에는 ${names[tool]} 전용 화면이 없어 아래 명령으로 연결합니다. 브랜치, 이력, 병합은 ${names[tool]}에서 직접 합니다.`),
          ...tool === 'cvs' ? [program()] : [], ...commands()])
      finish.disabled = busy || !!s.off
      cancel.disabled = busy
    }
    let sub = ''
    const program = () => field('CVS 프로그램', prog || found?.get('cvs')?.path || '', { hint: 'cvs.exe의 전체 경로', input: v => { prog = v.trim(); lines.set('cvs', usualLines('cvs', prog)); fields.querySelectorAll('input').forEach((e, i) => { if (i) e.value = Object.values(now())[i - 1]! }) } })
    let prog = ''
    const go = async () => {
      if (busy) return
      busy = true; why.textContent = ''; draw()
      try {
        if (tool === 'git' && !top) { await need.host.git.init(root); top = root }
        if (tool === 'svn' && !working) {
          if (!url.trim()) throw new Error('저장소 URL을 입력하세요.')
          await need.vcs.svn.connect(root, url.trim().replace(/\/+$/, '') + (sub.trim() ? '/' + sub.trim().replace(/^\/+/, '') : '')); working = true
        }
        const lined = !['git', 'svn', 'none'].includes(tool)
        if (lined && !now().status.trim()) throw new Error('상태 확인 명령을 입력하세요.')
        if (model.saved.auto !== auto.checked) model.setAuto(auto.checked)
        model.keep(root, { tool, ...lined ? { lines: Object.fromEntries(Object.entries(now()).map(([k, v]) => [k, v.trim()])) as unknown as Lines } : {} })
        if (tool === 'git' || tool === 'svn') void need.touched()
        await model.look(root)
        end(true)
      } catch (e) { why.textContent = errorText(e); busy = false; draw() }
    }
    list.append(...kindsOfTool.map(t => h('label', { class: 'vc-tool', 'data-tool': t }, h('input', { type: 'radio', name: 'vc-tool', value: t, checked: t === tool, onchange: () => { tool = t; why.textContent = ''; draw() } }), h('b', null, names[t]), h('small'), h('span', { class: 'vc-sign', role: 'img' }))))
    const box = h('div', { class: 'dialog vc-share', role: 'dialog', 'aria-modal': 'true', 'aria-label': '형상관리에 연결' },
      h('header', null, h('h2', null, '형상관리에 연결'), h('button', { class: 'tool small', 'aria-label': '닫기', onclick: () => { if (!busy) end(false) } }, icon('close'))),
      h('p', { class: 'vc-lead' }, h('b', null, base(root)), ' 프로젝트에 쓸 도구를 고르세요. 프로젝트마다 다르게 정할 수 있습니다.'),
      h('div', { class: 'vc-body' }, list, fields, why, h('label', { class: 'vc-auto' }, auto, '폴더에 .git이나 .svn이 있으면 저절로 알아보기')), h('footer', null, finish, cancel))
    const close = openLayer(h('div', { class: 'shade center' }, box), () => { if (!busy) end(false) })
    draw()
    list.querySelector<HTMLInputElement>('input:checked')?.focus()
    void need.vcs.tools().then(t => new Map(t.map(f => [f.id, f])), e => { why.textContent = errorText(e); return new Map<string, Found>() }).then(m => { found = m; draw() })
    // Whether there is a repository already is asked of the disk, not of what was chosen before.
    void need.host.git.status(root).then(s => { if (s.top) { top = s.top; draw() } }, () => undefined)
    void need.vcs.svn.working(root).then(async w => { if (!w) return; working = true; try { url = (await need.vcs.svn.status(root)).url } catch { /* the reason stands beside the tool */ } draw() }, () => undefined)
  })
}
