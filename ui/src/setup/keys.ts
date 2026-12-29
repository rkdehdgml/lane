import type { Command } from '../commands'
import { matches } from '../keys'

export type Scheme = 'eclipse' | 'vscode' | 'intellij'
export const SCHEMES: [Scheme, string][] = [['eclipse', '이클립스'], ['vscode', 'VS Code'], ['intellij', '인텔리제이']]
/** The commands of the table on the page, in its words. */
export const TABLE: [id: string, text: string][] = [['openType', '클래스 열기'], ['find', '전체 내용 검색'], ['deleteLine', '줄 삭제'], ['copyLine', '줄 복사'], ['rename', '이름 변경'], ['fix', '빠른 수정'], ['format', '코드 정렬']]

const dot = matches('Ctrl+.', { code: 'Period', ctrlKey: true, shiftKey: false, altKey: false, metaKey: false }) ? '.' : 'Period'
/** Command id -> keys. What is not named here keeps the keys it has in Lane, which are those of Eclipse. */
const OTHER: Record<Exclude<Scheme, 'eclipse'>, Record<string, string>> = {
  vscode: {
    openType: 'Ctrl+T', find: 'Ctrl+Shift+F', deleteLine: 'Ctrl+Shift+K', copyLine: 'Shift+Alt+Down', rename: 'F2', fix: 'Ctrl+' + dot, format: 'Shift+Alt+F',
    palette: 'Ctrl+Shift+P / F1', openResource: 'Ctrl+P', line: 'Ctrl+G', definition: 'F12', implementation: 'Ctrl+F12', uses: 'Shift+F12', imports: 'Shift+Alt+O', outline: 'Ctrl+Shift+O',
    back: 'Alt+Left', forward: 'Alt+Right', close: 'Ctrl+W / Ctrl+F4', panel: 'Ctrl+Shift+E', changes: 'Ctrl+Shift+G', run: 'Ctrl+Shift+D', problems: 'Ctrl+Shift+M', bottom: 'Ctrl+J',
    break: 'F9', resume: 'F5', over: 'F10', into: 'F11', out: 'Shift+F11', debugServer: 'Ctrl+Shift+F5', debugFile: 'F5', runAgain: 'Ctrl+F5', newFile: 'Ctrl+N', newSession: 'Alt+Shift+N',
  },
  intellij: {
    openType: 'Ctrl+N', find: 'Ctrl+Shift+F', deleteLine: 'Ctrl+Y', copyLine: 'Ctrl+D', rename: 'Shift+F6', fix: 'Alt+Enter', format: 'Ctrl+Alt+L',
    palette: 'Ctrl+Shift+A', openResource: 'Ctrl+Shift+N', line: 'Ctrl+G', definition: 'Ctrl+B / F4', implementation: 'Ctrl+Alt+B', uses: 'Alt+F7', imports: 'Ctrl+Alt+O', extract: 'Ctrl+Alt+M', move: 'F6',
    close: 'Ctrl+F4', links: 'Ctrl+Alt+Shift+L', chain: 'Ctrl+Alt+Shift+M', settings: 'Ctrl+Alt+S', newFile: 'Alt+Insert', newSession: 'Alt+Shift+N',
    break: 'Ctrl+F8', resume: 'F9', over: 'F8', into: 'F7', out: 'Shift+F8', debugServer: 'Shift+F9', debugFile: 'Ctrl+Shift+F9', runAgain: 'Shift+F10',
  },
}
/** The keys that each command came with; Lane's own code stays the only place for them. */
const own = new WeakMap<Command, string>()
const ownKeys = (c: Command) => { if (!own.has(c)) own.set(c, c.keys); return own.get(c)! }
export const keysOf = (scheme: Scheme, c: Command) => scheme === 'eclipse' ? ownKeys(c) : OTHER[scheme][c.id] ?? ownKeys(c)
export interface KeyPlan { scheme: Scheme; /** command id -> keys of a person's own, "" for none */ custom: Record<string, string>; doubleShift: boolean }
export const planned = (p: KeyPlan, c: Command) => c.id === 'everywhere' ? p.doubleShift ? 'Shift Shift' : '' : p.custom[c.id] ?? keysOf(p.scheme, c)
/** Gives every command its keys. The menus and the listener read them from the command. */
export function applyKeys(commands: Command[], p: KeyPlan) { for (const c of commands) { ownKeys(c); c.keys = planned(p, c) } }

const each = (keys: string) => keys.split(' / ').map(k => k.trim()).filter(k => k && k !== 'Shift Shift')
const flat = (k: string) => { const [first = '', ...then] = k.split(', '), parts = first.split('+'), last = parts.pop()!; return [[...parts].sort().join('+') + '+' + (last === 'Period' ? '.' : last), ...then] }
/** The same keys, or the first of two strokes. */
const meet = (a: string, b: string) => { const x = flat(a), y = flat(b); return x[0] === y[0] && (x.length === 1 || y.length === 1 || x[1] === y[1]) }
/** Work only while a program stands still, when the others with those keys do not. */
const standing = new Set(['resume', 'over', 'into', 'out'])
export interface Clash { keys: string; a: Command; b: Command }
/** Commands that would answer the same keys. Those that share them in Lane from the start are left out: only one of them is there at a time. */
export function clashes(commands: Command[], p: KeyPlan): Clash[] {
  const all = commands.flatMap(c => each(planned(p, c)).map(k => ({ c, k }))), out: Clash[] = []
  all.forEach((x, i) => { for (const y of all.slice(i + 1)) {
    if (x.c === y.c || x.c.id === y.c.id || !meet(x.k, y.k) || standing.has(x.c.id) !== standing.has(y.c.id)) continue
    if (each(ownKeys(x.c)).some(a => each(ownKeys(y.c)).some(b => meet(a, b))) && !(x.c.id in p.custom) && !(y.c.id in p.custom)) continue
    out.push({ keys: x.k, a: x.c, b: y.c })
  } })
  return out
}
/** For the eye: arrows and marks instead of names. */
export const showKeys = (k: string) => k.replace(/\bPeriod\b/g, '.').replace(/\bUp\b/g, '↑').replace(/\bDown\b/g, '↓').replace(/\bLeft\b/g, '←').replace(/\bRight\b/g, '→')
/** The keys of a stroke as they are written here; "" while only Ctrl, Alt or Shift are down or when the stroke is needed for typing. */
export function stroke(e: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>): string {
  const c = e.code, name = /^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) : /^Arrow/.test(c) ? c.slice(5) : ({ Backquote: '`', Comma: ',', Slash: '/', Period: dot } as Record<string, string>)[c] ?? c
  if (e.metaKey || !c || /^(Control|Shift|Alt|Meta|Lang|Convert|NonConvert|KanaMode|CapsLock)/.test(c)) return ''
  const f = /^F\d+$/.test(name)
  if (!e.ctrlKey && !e.altKey && !f) return ''
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', name].filter(Boolean).join('+')
}
