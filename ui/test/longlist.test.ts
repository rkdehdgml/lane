import { expect, test } from 'vitest'
import { h, LongList } from '../src/dom'
const later = () => new Promise(r => setTimeout(r, 5))
test('a row redrawn between down and up is still clicked, once, and never another row', async () => {
  let names = ['a', 'b'], got: string[] = []
  const host = h('div', null); document.body.append(host)
  const list = new LongList(host, 20, () => names.length, i => h('div', { class: 'r' }, names[i]!)); list.update()
  host.addEventListener('click', e => got.push((e.target as Element).textContent!))
  const row = () => host.querySelector('.r')!, send = (t: string, real = false) => { row().dispatchEvent(new MouseEvent(t, { bubbles: true, button: 0 })); if (real) row().dispatchEvent(new MouseEvent('click', { bubbles: true })) }
  send('mousedown'); list.update(); send('mouseup'); await later(); expect(got).toEqual(['a'])
  got = []; send('mousedown'); list.update(); send('mouseup', true); await later(); expect(got).toEqual(['a'])
  got = []; send('mousedown'); names = ['c', 'a']; list.update(); send('mouseup'); await later(); expect(got).toEqual([])
  got = []; send('mousedown'); send('mouseup', true); await later(); expect(got).toEqual(['c'])
})
