import { h } from '../dom'
import { fileIcon, folderIcon, icon, type IconName } from '../icons'
import { base } from '../paths'
import type { RecentFile } from '../store'
import type { Found } from './host'
import type { Setup } from './index'

const day = (t: number) => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() }
/** When something was changed, in words. */
export function since(t: number, now = Date.now()) {
  const days = Math.round((day(now) - day(t)) / 86_400_000), d = new Date(t)
  return days <= 0 ? `오늘 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : days === 1 ? '어제' : days < 7 ? `${days}일 전` : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** Draws the page into its place. It looks at the disk after that, and only for what is on the page. */
export async function drawWelcome(host: HTMLElement, setup: Setup) {
  const { need } = setup, { folders } = need.store.now, files = need.store.now.files.filter(f => f.edited)
  const line = (sign: Element, name: string, side: string, run: () => unknown, title = '', state: Node | null = null) => h('button', { type: 'button', class: 'su-line', title: title || null, onclick: run }, sign, h('span', { class: 'su-two' }, h('b', { class: 'name' }, name), h('span', { class: 'side' }, side)), state)
  const boxed = (e: Element) => h('span', { class: 'su-box' }, e)
  const cards = h('div', { class: 'su-cards' }), recent = h('div'), agents = h('div')
  const act = (name: IconName, text: string, note: string, run: () => unknown) => line(boxed(icon(name)), text, note, run)
  const drawFiles = (all: (RecentFile & { time: number })[]) => cards.replaceChildren(...all.slice(0, 4).map(f => h('button', { type: 'button', class: 'su-card', title: f.path, onclick: () => need.openFile(f) }, fileIcon(f.path), h('span', { class: 'su-two' }, h('b', { class: 'name' }, base(f.path)), h('span', { class: 'side' }, [base(f.root), f.time ? since(f.time).replace(/^오늘 .*/, '오늘') : ''].filter(Boolean).join(', '))))),
    ...all.length ? [] : [h('p', { class: 'su-note' }, '아직 고친 파일이 없습니다. 폴더를 열고 파일을 고치면 여기에서 바로 이어 갈 수 있습니다.')])
  const drawFolders = (all: string[], found: Found[] = []) => recent.replaceChildren(...all.map((p, i) => { const f = found[i]; return line(boxed(folderIcon()), base(p), f ? f.problem || `${f.kinds.slice(0, 3).join(', ')}, ${f.vcs || '형상관리 없음'}` : p, () => setup.open([p], false), p) }), ...all.length ? [] : [h('p', { class: 'su-note' }, '아직 연 프로젝트가 없습니다. 새로 만들거나 폴더를 여세요.')])
  const sessions = need.sessions()
  agents.replaceChildren(...sessions.map(s => line(s.sign, s.name, s.text, s.go, '', h('span', { class: 'su-state' + (s.waiting ? ' wait' : '') }, s.state))), ...sessions.length ? [] : [h('p', { class: 'su-note' }, '열린 세션이 없습니다. "새 세션"을 누르면 에이전트에게 일을 맡길 수 있습니다.')])
  const near = folders.slice(0, 5)
  drawFiles([]); drawFolders(near)
  if (files.length) cards.replaceChildren(h('p', { class: 'su-note' }, '최근 파일을 살펴보는 중…'))
  host.replaceChildren(h('div', { class: 'su-welcome' },
    h('header', null, h('h1', null, '무엇을 이어서 할까요?'), h('button', { type: 'button', class: 'button big', onclick: () => need.run('newSession') }, icon('plus'), '새 세션'), h('button', { type: 'button', class: 'button main big', onclick: () => setup.folder() }, '폴더 또는 프로젝트 열기')),
    h('h2', null, '마지막으로 고친 파일'), cards,
    h('div', { class: 'su-three' }, h('section', null, h('h2', null, '최근 프로젝트'), recent),
      h('section', null, h('h2', null, '시작하기'), act('plus', '새 프로젝트', '언어나 프레임워크를 골라 만들기', () => setup.newProject()), act('folder', '폴더 열기', '종류와 상관없이 그대로 열기', () => setup.folder()), act('branch', '형상관리에서 가져오기', 'Git, SVN 등', () => need.run('share')), act('user', '팀 설정 맞추기', '코드 정렬, 서버, 플러그인', () => setup.teamSetup())),
      h('section', null, h('h2', null, '에이전트'), agents))))
  const [times, found] = await Promise.all([files.length ? need.setup.times(files.map(f => f.path)).catch(() => files.map(() => 0)) : [], near.length ? need.setup.look(near).catch(() => []) : []])
  // A file that is gone has no time and cannot be opened.
  const alive = files.map((f, i) => ({ ...f, time: times[i] ?? 0 })).filter(f => f.time).sort((a, b) => b.time - a.time)
  drawFiles(alive); drawFolders(near, found)
}
