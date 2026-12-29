import { h } from '../dom'
import { ask } from '../layers'
import { base, folder } from '../paths'
import { errorText } from '../types'
import { button, choices, field, frame, row, select } from './frame'
import type { Facts, Kind, NewProject } from './host'
import type { Setup } from './index'

export const KINDS: [id: Kind, name: string, note: string][] = [
  ['spring', 'Spring Boot', '웹과 API 서버'], ['java', 'Java', '라이브러리나 일반 프로그램'],
  ['web', 'Dynamic Web Project', 'JSP, 서블릿, Tomcat'], ['ts', 'JavaScript, TypeScript', 'React, Vue, Node.js'],
  ['py', 'Python', '스크립트와 자동화'], ['mvn', 'Maven, Gradle', 'Archetype이나 빌드 파일로 만들기'],
  ['egov', '전자정부프레임워크', '실행환경을 쓰는 최소 구성 (공식 템플릿 아님)'], ['any', '빈 프로젝트', '폴더만 만들고 나머지는 나중에'],
]
const vcsNames = { git: 'Git 저장소 만들기', svn: 'SVN 저장소에 올리기', later: '나중에 정하기' }
const STEPS = ['1. 종류', '2. 프로젝트 정보', '3. 확인']
const wrong = (name: string) => !name ? '이름을 입력하세요.' : /[\\/:*?"<>|]/.test(name) || /[. ]$/.test(name) ? '이름에 \\ / : * ? " < > |를 쓸 수 없고, 점이나 빈칸으로 끝낼 수 없습니다.' : ''

/** Asks step by step and makes the project; nothing is written before Finish. */
export function newProject(setup: Setup) {
  const { need } = setup, saved = setup.saved
  let step = 0, facts: Facts | null = null, moved = false, vcs: keyof typeof vcsNames = 'git', find = '', from = 'new'
  const p: NewProject = { kind: 'spring', name: 'my-project', dir: '', build: 'gradle', java: 17, runtime: '10.1', tomcat: saved.tomcat, template: 'react', manager: 'npm', venv: false, file: '', version: saved.egov }
  const picks: Partial<Record<Kind, string>> = { ts: 'react', mvn: 'quickstart', egov: 'web' }, builds: Partial<Record<Kind, string>> = { spring: 'gradle', java: 'none' }
  const f = frame('새 프로젝트', '만들 프로젝트의 종류를 고르면 필요한 항목만 물어봅니다.', [980, 700])
  f.body.classList.add('su-split')
  const side = h('nav', { class: 'su-steps', 'aria-label': '단계' }), main = h('div', { class: 'su-main' })
  f.body.append(side, main)
  const back = button('< Back', () => go(step - 1)), next = button('Next >', () => go(step + 1), { main: true }), finish = button('Finish', () => void make(), { main: true })
  f.foot.append(back, next, finish, button('Cancel', () => f.close()))
  let parent = need.root() ? folder(need.root()) : need.store.now.folders[0] ? folder(need.store.now.folders[0]) : ''
  const place = () => { if (!moved) p.dir = parent ? `${parent.replace(/[\\/]$/, '')}\\${p.name || 'my-project'}` : '' }
  const kind = () => KINDS.find(k => k[0] === p.kind)!
  const go = (to: number) => { if (to === 2) { const why = wrong(p.name) || (p.dir ? '' : '위치를 입력하세요.') || (p.kind === 'mvn' && from === 'file' && !p.file ? '가져올 pom.xml이나 build.gradle을 고르세요.' : ''); if (why) { step = 1; draw(); f.fail(why); return } } step = Math.max(0, Math.min(2, to)); f.fail(''); draw(); main.querySelector<HTMLElement>('input')?.focus({ preventScroll: true }) }
  const java = () => {
    const note = h('small', { class: 'su-hint' }), all = facts?.jdks ?? [], say = () => { note.textContent = !facts ? '' : all.some(j => j.version >= p.java) ? '' : `이 PC에서 JDK ${p.java} 이상을 찾지 못했습니다. 만들 수는 있지만 실행하려면 JDK를 설치하세요.` }
    say()
    const s = select('Java', p.kind === 'web' ? [['17', 'JavaSE-17'], ['21', 'JavaSE-21']] : [['21', 'JavaSE-21'], ['17', 'JavaSE-17']], String(p.java), v => { p.java = Number(v); say() })
    return [row('Java', s), row('', note)]
  }
  const template = (label: string, all: [string, string][]) => row(label, select(label, all, picks[p.kind] ?? all[0]![0], v => { picks[p.kind] = v }))
  const options = (): (Node | null)[] => {
    const build = (all: [string, string][]) => row('빌드 도구', select('빌드 도구', all, builds[p.kind]!, v => { builds[p.kind] = v }))
    switch (p.kind) {
      case 'spring': return [build([['gradle', 'Gradle'], ['maven', 'Maven']]), ...java()]
      case 'java': return [build([['none', '없음'], ['gradle', 'Gradle'], ['maven', 'Maven']]), ...java()]
      case 'web': {
        const at = field('Tomcat 폴더', p.tomcat, v => { p.tomcat = v }, { hint: '비워 두면 서블릿 예제를 빼고 만듭니다' })
        return [row('Target runtime', select('Target runtime', [['10.1', 'Apache Tomcat v10.1'], ['9.0', 'Apache Tomcat v9.0'], ['none', 'None']], p.runtime, v => { p.runtime = v; draw() })),
          p.runtime === 'none' ? null : row('Tomcat 폴더', at, button('찾아보기…', async () => { const d = await need.host.pickFolder(); if (d) p.tomcat = at.value = d })), ...java()]
      }
      case 'ts': return [template('템플릿', [['react', 'React'], ['vue', 'Vue'], ['node', 'Node.js'], ['own', '직접 구성']]), row('패키지 관리', select('패키지 관리', [['npm', 'npm'], ['pnpm', 'pnpm'], ['yarn', 'yarn']], p.manager, v => { p.manager = v; draw() })),
        facts && !(p.manager === 'npm' ? facts.npm : p.manager === 'pnpm' ? facts.pnpm : facts.yarn) ? row('', h('small', { class: 'su-hint' }, `이 PC에서 ${p.manager}을 찾지 못했습니다. 만들 수는 있지만 라이브러리를 받으려면 설치하세요.`)) : null]
      case 'py': return [row('Python', select('Python', [['', '설치된 Python 사용'], ['venv', '가상 환경 새로 만들기 (.venv)']], p.venv ? 'venv' : '', v => { p.venv = v === 'venv' })), facts && !facts.python ? row('', h('small', { class: 'su-hint' }, '이 PC에서 Python을 찾지 못했습니다. python.org에서 설치하세요.')) : facts ? row('', h('small', { class: 'su-hint' }, facts.python)) : null]
      case 'mvn': {
        const file = field('빌드 파일', p.file, v => { p.file = v }, { hint: 'pom.xml 또는 build.gradle' })
        return [row('만드는 방법', select('만드는 방법', [['new', 'Archetype 고르기'], ['file', '기존 pom.xml, build.gradle 가져오기']], from, v => { from = v; draw() })),
          ...from === 'new' ? [template('Archetype', [['quickstart', 'Maven quickstart (Java)'], ['webapp', 'Maven webapp (JSP)'], ['application', 'Gradle application'], ['library', 'Gradle java-library']]), row('', h('small', { class: 'su-hint' }, '내려받지 않고 같은 모양을 Lane이 직접 만듭니다.')), ...java()]
            : [row('빌드 파일', file, button('찾아보기…', async () => { const got = await need.host.pickFile('pom.xml 또는 build.gradle 고르기', '*'); if (got) p.file = file.value = got }))]]
      }
      case 'egov': return [template('템플릿', [['web', '웹 프로젝트'], ['boot', 'Boot 웹 프로젝트'], ['batch', '배치 프로젝트']]), row('실행환경 버전', select('실행환경 버전', [['5.0', '5.0'], ['4.3', '4.3']], p.version, v => { p.version = v })),
        row('', h('small', { class: 'su-hint' }, '공식 템플릿을 복사한 것이 아니라, 전자정부 실행환경을 쓰는 최소 구성을 Lane이 직접 만듭니다.'))]
      default: return [h('p', { class: 'su-note' }, '파일을 추가하면 형식에 맞는 편집기가 열립니다.')]
    }
  }
  const draw = () => {
    place()
    side.replaceChildren(...STEPS.map((t, i) => h('button', { type: 'button', class: 'su-step' + (i === step ? ' on' : ''), 'aria-current': i === step ? 'step' : null, onclick: () => go(i) }, t)))
    back.disabled = !step; next.hidden = step === 2; finish.hidden = step !== 2
    if (step === 0) {
      const cards = h('div'), show = () => { const t = find.toLowerCase().replace(/\s/g, ''), all = KINDS.filter(k => (k[1] + k[2]).toLowerCase().replace(/\s/g, '').includes(t)); cards.replaceChildren(all.length ? choices('프로젝트 종류', all.map(([value, text, note]) => ({ value, text, note })), p.kind, v => { p.kind = v }, 'two') : h('p', { class: 'su-note' }, '맞는 종류가 없습니다. 다른 말로 찾아보세요.')) }
      show()
      main.replaceChildren(h('div', { class: 'su-row' }, field('종류 검색', find, v => { find = v; show() }, { hint: '종류 검색' })), cards)
    } else if (step === 1) {
      const at = field('위치', p.dir, v => { p.dir = v; moved = true })
      main.replaceChildren(row('Project name', field('Project name', p.name, v => { p.name = v; place(); at.value = p.dir })),
        row('위치', at, button('찾아보기…', async () => { const d = await need.host.pickFolder(); if (d) { parent = d; moved = false; place(); at.value = p.dir } })),
        ...options().filter(o => o !== null), row('형상관리', select('형상관리', Object.entries(vcsNames), vcs, v => { vcs = v as typeof vcs })))
    } else main.replaceChildren(h('dl', { class: 'su-sum' }, ...([['종류', kind()[1]], ['프로젝트', p.name], ['위치', p.dir], ['형상관리', vcsNames[vcs]]] as const).flatMap(([a, b]) => [h('dt', null, a), h('dd', null, b)])), h('p', { class: 'su-note' }, 'Finish를 누르면 이 위치에 새 폴더를 만듭니다. 이미 있는 폴더나 파일은 덮어쓰지 않습니다.'))
  }
  const make = () => f.work(async () => {
    const a: NewProject = { ...p, build: builds[p.kind] ?? '', template: picks[p.kind] ?? '', file: p.kind === 'mvn' && from === 'file' ? p.file : '', tomcat: p.runtime === 'none' ? '' : p.tomcat }
    const made = await need.setup.create(a), notes = [...made.notes]
    if (vcs === 'git') await need.host.git.init(made.path).catch(e => notes.unshift(`Git 저장소는 만들지 못했습니다. ${errorText(e)}`))
    f.close()
    await setup.open([made.path], p.kind !== 'any' && p.kind !== 'ts' && p.kind !== 'py')
    if (made.open) await need.openFile({ path: made.open, root: made.path })
    if (made.next) notes.push(`다음에 할 일: 터미널에서 ${made.next}`)
    if (notes.length) await ask(`${base(made.path)} 프로젝트를 만들었습니다`, notes.join('\n\n'), [{ text: '확인', value: true, main: true }], true)
    if (vcs === 'svn') need.run('share')
  })
  draw()
  void setup.facts().then(async got => {
    facts = got
    const best = Math.max(0, ...got.jdks.map(j => j.version))
    if (best >= 21 && p.java === 17 && !got.jdks.some(j => j.version === 17)) p.java = 21
    if (!parent) parent = got.home
    if (!f.gone() && step < 2) { const had = document.activeElement; if (step === 1 && had instanceof HTMLInputElement && main.contains(had)) return; draw() }
  }, e => { if (!f.gone()) f.fail(e) })
  return f
}
