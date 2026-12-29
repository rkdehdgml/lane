export interface Command {
  id: string; name: string; keys: string; run: () => unknown
  /** Left out of the list and the keys while false. */
  when?: () => boolean
  repeat?: boolean
  /** keys that the editor itself takes: only to be read */
  shown?: string
  /** a switch, and whether it is on */
  on?: () => boolean
  /** For the command window; what is missing here comes from commandnames.ts. */
  group?: Group; english?: string; note?: string
}
export type Group = '프로젝트' | '편집' | '실행' | '형상관리' | '설정'

export const flat = (s: string) => s.toLowerCase().replace(/\s+/g, '')

/** `more` gives further texts a command is found by. */
export function matching(all: Command[], text: string, more: (c: Command) => string[] = () => []) {
  const t = flat(text)
  return all.filter(c => (!c.when || c.when()) && [c.name, c.keys, ...more(c)].some(s => flat(s).includes(t)))
}
