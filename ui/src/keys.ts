type Keys = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>

const code = (k: string) => /^[A-Z]$/.test(k) ? 'Key' + k : /^\d$/.test(k) ? 'Digit' + k : /^(Left|Right|Up|Down)$/.test(k) ? 'Arrow' + k : k === '`' ? 'Backquote' : k === ',' ? 'Comma' : k === '/' ? 'Slash' : k === '#' ? 'Digit3' : k

/** Compares by place on the keyboard, because with Hangul switched on `key` is a Korean letter. */
export function matches(keys: string, e: Keys): boolean {
  if (keys.includes(' / ')) return keys.split(' / ').some(k => matches(k, e))
  const parts = keys.split('+'), last = parts.pop()!
  return e.ctrlKey === parts.includes('Ctrl') && e.shiftKey === (parts.includes('Shift') || last === '#') && e.altKey === parts.includes('Alt') && !e.metaKey && e.code === code(last)
}

/** Two keys one after the other, "Alt+Shift+X, R": whether this is the first of them, or the second, which counts with or without the keys still held. */
export function chord(keys: string, e: Keys, second: boolean): boolean {
  const [a, b] = keys.split(', ')
  return !!b && (second ? e.code === code(b) && !e.metaKey : matches(a!, e))
}
export const heldKey = (e: Keys) => /^(Control|Shift|Alt|Meta)(Left|Right)$/.test(e.code)
/** Browser keys that would reload, print or search the page itself. */
export const browserKey = (e: Keys) =>
  ['F5', 'Ctrl+F5', 'Shift+F5', 'Ctrl+R', 'Ctrl+Shift+R', 'Ctrl+P', 'Ctrl+F', 'Ctrl+G', 'Ctrl+Shift+G', 'F3', 'Shift+F3', 'F7', 'Ctrl+J', 'Ctrl+H', 'Ctrl+U', 'Alt+Left', 'Alt+Right'].some(k => matches(k, e))
