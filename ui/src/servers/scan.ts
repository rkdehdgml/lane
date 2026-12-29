// Finds the tests in the text of a Java file, without the Java server: this has to be there at once, and also before anything was compiled.
export interface TestMethod { /** the line with the name, from 1 */ line: number; /** the line of the first annotation */ at: number; name: string; /** as Java names it, "a.OuterTest$Inner" */ type: string }
export interface TestFile { type: string; /** which JUnit */ kind: 4 | 5; /** the line of the class */ line: number; tests: TestMethod[] }

/** The same text with blanks for comments, strings and characters, so that places stay. */
export function bare(text: string) { return text.replace(/\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*|"""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, m => m.replace(/[^\n]/g, ' ')) }
const TEST = /@(?:org\.junit\.(?:jupiter\.(?:api|params)\.)?)?(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b/

export function scan(text: string): TestFile | null {
  if (!/@[\w.]*(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b|extends\s+(?:junit\.framework\.)?TestCase\b/.test(text)) return null
  const s = bare(text), pack = /^\s*package\s+([\p{L}\p{N}_$.]+)\s*;/mu.exec(s)?.[1] ?? '', kind = /\borg\.junit\.(?:jupiter|platform)\b/.test(s) ? 5 : 4
  const starts = [0]; for (let i = s.indexOf('\n'); i >= 0; i = s.indexOf('\n', i + 1)) starts.push(i + 1)
  const line = (i: number) => { let a = 0, b = starts.length; while (b - a > 1) { const m = (a + b) >> 1; if (starts[m]! <= i) a = m; else b = m } return a + 1 }
  const open: { name: string; depth: number; old: boolean }[] = [], tests: TestMethod[] = []
  let depth = 0, wait = '', old = false, mark = -1, test = false, first = 0, type = ''
  // Words that matter, in their order: braces, ends of statements, classes, annotations with what they hold, names before a parenthesis.
  const word = /[{};]|\b(?:class|interface|enum|record)\s+([\p{L}_$][\p{L}\p{N}_$]*)([^{;]*)|@([\p{L}\p{N}_$.]+)(\s*\((?:[^()]|\([^()]*\))*\))?|([\p{L}_$][\p{L}\p{N}_$]*)\s*\(/gu
  for (let m = word.exec(s); m; m = word.exec(s)) {
    const here = open.at(-1), top = here && depth === here.depth
    if (m[1]) { if (!here || top) { wait = m[1]; old = /\bextends\s+(?:junit\.framework\.)?TestCase\b/.test(m[2]!); if (!type) { type = m[1]; first = line(m.index) } } mark = -1; test = false; continue }
    if (m[3]) { if (top || !here) { if (mark < 0) mark = m.index; test ||= TEST.test(`@${m[3]}`) } continue }
    if (m[5]) {
      if (top && (test || here.old && m[5].startsWith('test') && /\bpublic\s+void\s+$/.test(s.slice(Math.max(0, m.index - 40), m.index)))) tests.push({ line: line(m.index), at: line(mark < 0 ? m.index : mark), name: m[5], type: (pack ? pack + '.' : '') + open.map(o => o.name).join('$') })
      if (top) { test = false; mark = -1 }
      continue
    }
    if (m[0] === '{') { depth++; if (wait) { open.push({ name: wait, depth, old }); wait = '' } }
    if (m[0] === '}') { if (here && depth === here.depth) open.pop(); depth-- }
    mark = -1; test = false
  }
  return tests.length ? { type: (pack ? pack + '.' : '') + type, kind, line: first, tests } : null
}
/** Frames of a trace that say something about the project: without those of JUnit, Lane and the reflection between. */
export function shortTrace(trace: string) {
  const far = /^\s*at (?:[\w.]+\/\/?)?(?:org\.junit\.|junit\.framework\.|lane\.junit\.|java\.(?:base\/)?(?:lang\.reflect|util)\.|java\.base\/|jdk\.internal\.|sun\.reflect\.|org\.opentest4j\.|org\.springframework\.test\.|org\.apache\.maven\.)/
  return trace.split(/\r?\n/).filter(l => !far.test(l) && !/^\s*\.\.\. \d+ more$/.test(l)).join('\n').trim()
}
/** The lines of a trace that lie in this class or in one inside it. */
export const linesOf = (trace: string, type: string) => [...trace.matchAll(/^\s*at (?:[\w.@-]*\/+)?([^\s(]+)\.[^.(]+\([^():]*:(\d+)\)/gm)].filter(m => m[1] === type || m[1]!.startsWith(type + '$')).map(m => Number(m[2]))
