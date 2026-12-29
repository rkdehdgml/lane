import { josa } from '../josa'
import { h } from '../dom'
import { icon } from '../icons'
import { ask } from '../layers'
import { base, inside } from '../paths'
import type { VcsNeeds } from './host'

export const button = (text: string, run: () => void, more: { main?: boolean; off?: boolean; title?: string; icon?: Parameters<typeof icon>[0] } = {}) =>
  h('button', { class: more.main ? 'button main vc-b' : 'button vc-b', disabled: !!more.off, title: more.title ?? null, onclick: run }, more.icon ? icon(more.icon) : null, text)
export { dots } from '../popup'
export const sure = (title: string, text: string, yes: string, risky = true) => ask(title, text, [{ text: yes, value: true, main: !risky }, { text: '취소', value: false, main: risky }], false)
export const few = (names: string[]) => names.slice(0, 10).join('\n') + (names.length > 10 ? `\n외 ${names.length - 10}개` : '')
/** Says which files are unsaved before the disk changes below them. True: go on. */
export async function savedFirst(need: VcsNeeds, root: string, what: string) {
  const open = need.unsaved().filter(p => inside(root, p))
  return !open.length || await sure('저장하지 않은 파일이 있습니다', `${few(open.map(base))}\n\n${josa(what, '은')} 디스크의 파일을 바꿉니다. 저장하지 않은 내용은 들어가지 않고, 같은 파일이 바뀌면 둘 중 하나를 골라야 합니다. 먼저 저장하는 편이 안전합니다.`, '그대로 계속')
}
