import { h } from './dom'
import { layerOpen, tell } from './layers'
import { errorText, type Host } from './types'

const NS = 'http://www.w3.org/2000/svg'
function glyph(d: string) {
  const s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path')
  s.setAttribute('viewBox', '0 0 10 10'); s.setAttribute('class', 'glyph'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', d)
  s.append(p)
  return s
}
const FULL = 'M.5.5h9v9h-9z', BACK = 'M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2'

/** The window has no title bar of its own: the top line moves it, and these three buttons stand at its end. They stay usable while a question is open. */
export function windowBar(win: Host['window'], top: HTMLElement) {
  const run = (f: () => Promise<void>) => () => void f().catch(e => tell(`창을 조작하지 못했습니다: ${errorText(e)}`))
  const button = (name: string, d: string, f: () => Promise<void>, more = '') => h('button', { class: more, title: name, 'aria-label': name, tabindex: '-1', onclick: run(f) }, glyph(d))
  const size = button('최대화', FULL, win.toggle)
  const bar = h('div', { class: 'winbuttons', role: 'group', 'aria-label': '창', onmousedown: (e: Event) => e.preventDefault() }, button('최소화', 'M0 5.5h10', win.minimize), size, button('닫기', 'M.5.5l9 9M9.5.5l-9 9', win.close, 'end'))
  win.onSize(full => {
    const name = full ? '이전 크기로' : '최대화'
    size.title = name; size.setAttribute('aria-label', name); size.replaceChildren(glyph(full ? BACK : FULL))
  }).catch(e => console.warn(e))
  window.addEventListener('mousedown', e => {
    // With a layer open the page is inert, and the mouse meets the body instead of the top line.
    const free = e.target instanceof HTMLElement && (e.target.hasAttribute('data-drag') || (layerOpen() && e.clientY < top.offsetHeight && (e.target === document.body || e.target === document.documentElement)))
    if (e.button !== 0 || !free) return
    e.preventDefault()
    if (e.detail === 2) run(win.toggle)(); else if (e.detail < 2) run(win.drag)()
  })
  return bar
}
