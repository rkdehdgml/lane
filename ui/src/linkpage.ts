import { h } from './dom'
import type { LinkReport, Spot } from './tools'
import { base } from './paths'

const names = { OK: '맞음', MISSING: '없음', UNKNOWN: '확인 불가' }
/** The names a JSP reads beside what its SQL gives. */
export function linkPage(r: LinkReport, go: (p: Spot) => void, again: () => void): HTMLElement {
  const n = (s: keyof typeof names) => r.rows.filter(x => x.state === s).length
  const spot = (s: Spot | null) => s ? h('button', { class: 'link', title: `${s.path}:${s.line}`, onclick: () => go(s) }, `${base(s.path)}:${s.line}`) : ''
  return h('div', { class: 'page' }, h('div', { class: 'phead' }, h('span', { class: 'name' }, r.title || '화면과 SQL 이름 검사'), h('span', { class: 'side' }, r.rows.length ? `맞음 ${n('OK')}, 없음 ${n('MISSING')}, 확인 불가 ${n('UNKNOWN')}` : ''), h('span', { class: 'gap' }), h('button', { class: 'tool small', onclick: again }, '다시 검사')),
    r.rows.length ? h('div', { class: 'ltable' }, h('table', null, h('thead', null, h('tr', null, ...['결과', 'JSP의 이름', 'SQL 결과', '테이블 컬럼', 'JSP', '매퍼', '설명'].map(t => h('th', null, t)))),
      h('tbody', null, ...[...r.rows].sort((a, b) => 'MUO'.indexOf(a.state[0]!) - 'MUO'.indexOf(b.state[0]!)).map(x => h('tr', null, h('td', { class: x.state === 'MISSING' ? 'red' : x.state === 'UNKNOWN' ? 'amber' : '' }, names[x.state]), h('td', { class: 'code' }, x.name), h('td', { class: 'code' }, x.result), h('td', { class: 'code' }, x.column), h('td', null, spot(x.jsp)), h('td', null, spot(x.mapper)), h('td', null, x.note)))))) : h('div', { class: 'nothing' }, h('p', null, r.message)))
}
