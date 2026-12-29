const PAIRS = { '을': '를', '이': '가', '은': '는', '과': '와', '으로': '로' } as const
/** The word with the particle that fits its last sound: josa('서버', '을') is "서버를". Latin letters and digits are read one by one, only a word that ends with r as in "user" sounds open. */
export function josa(word: string, after: keyof typeof PAIRS): string {
  const last = word.replace(/[^\p{L}\p{N}]+$/u, '').slice(-1).toLowerCase(), code = last.charCodeAt(0) - 0xac00
  const tail = code >= 0 && code < 11172 ? code % 28 : /[l178]/.test(last) || /(^|[^a-z])r$/i.test(word) ? 8 : /[mn036]/.test(last) || /[aeiou][pbk]$/i.test(word) ? 1 : 0
  return word + (tail && !(after === '으로' && tail === 8) ? after : PAIRS[after])
}
