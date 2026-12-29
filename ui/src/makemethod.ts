import { josa } from './josa'
import type { Java } from './java'
import { toPath, toUri, type WorkspaceEdit } from './lsp'
import { base, key } from './paths'
import type { Doc } from './tabs'
import type { Host } from './types'

/** A method that is called but is not there. */
export interface Wanted { name: string; types: string[]; owner: string; args: string[]; returns: string }
/** Out of the message of the compiler and the line it stands in. */
export function wantedIn(message: string, line: string): Wanted | null {
  const m = /The method ([\w$]+)\((.*)\) is undefined for the type ([\w$.]+)/.exec(message)
  if (!m) return null
  const name = m[1]!, at = line.search(new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\s*\\(`)), args: string[] = []
  if (at >= 0) { let depth = 0, from = line.indexOf('(', at) + 1; for (let i = from; i < line.length; i++) { const c = line[i]!; if ('([{'.includes(c)) depth++; else if (c === ')' && !depth) { if (line.slice(from, i).trim()) args.push(line.slice(from, i).trim()); break } else if (')]}'.includes(c)) depth--; else if (c === ',' && !depth) { args.push(line.slice(from, i).trim()); from = i + 1 } } }
  const before = line.slice(0, Math.max(0, at)), set = /^\s*(?:final\s+)?([\w$.]+(?:\s*<.*>)?(?:\[\])*)\s+[\w$]+\s*=\s*[\w$.()]*$/.exec(before)?.[1]
  return { name, types: split(m[2]!), owner: m[3]!, args, returns: set && set !== 'return' && set !== 'var' ? set : /^\s*[\w$.()]*$/.test(before) && !/\breturn\b/.test(before) ? 'void' : 'Object' }
}
/** `Map<String, Object>, int` in two. */
function split(t: string) { const out: string[] = []; let depth = 0, from = 0; for (let i = 0; i <= t.length; i++) { const c = t[i]; if (c === '<') depth++; else if (c === '>') depth--; else if ((c === ',' && !depth) || i === t.length) { const p = t.slice(from, i).trim(); if (p) out.push(p); from = i + 1 } } return out }
const lower = (t: string) => { const n = t.replace(/<.*$/s, '').split('.').at(-1)!.replace(/\W/g, ''); return n ? n[0]!.toLowerCase() + n.slice(1) : 'value' }
const KEYWORD = /^(int|long|boolean|double|float|byte|short|char|class|new|this|super|null|true|false|return|string|void)$/
export function parameters(w: Wanted) {
  const used = new Set<string>()
  return w.types.map((type, i) => { let n = /^[a-z_$][\w$]*$/.test(w.args[i] ?? '') && !KEYWORD.test(w.args[i]!) ? w.args[i]! : lower(type); if (KEYWORD.test(n)) n = n === 'string' ? 'text' : 'value'; const b = n; for (let k = 2; used.has(n); k++) n = b + k; used.add(n); return { type: type.replace(/^null$/, 'Object'), name: n } })
}
/** Adds a method at the end of the outermost type, with the imports it needs that `from` has. */
export function withMethod(text: string, method: string, needs: string[], from: string): string {
  const eol = '\n', end = text.lastIndexOf('}')
  if (end < 0) throw new Error('클래스의 끝을 찾지 못했습니다.')
  const body = text.slice(0, end).replace(/\s*$/, '')
  let out = `${body}${eol}${body.endsWith('{') ? '' : eol}${method}${eol}${text.slice(end)}`
  const pack = /^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1] ?? '', own = /^\s*package\s+([\w.]+)\s*;/m.exec(from)?.[1] ?? '', names = new Set(needs.flatMap(n => n.match(/[A-Z][\w$]*/g) ?? [])), add: string[] = []
  for (const n of names) {
    if (new RegExp(`^\\s*import\\s+[\\w.]+\\.${n}\\s*;`, 'm').test(text) || new RegExp(`\\b(class|interface|enum|record)\\s+${n}\\b`).test(text)) continue
    const full = new RegExp(`^\\s*import\\s+([\\w.]+\\.${n})\\s*;`, 'm').exec(from)?.[1]
    if (full && full.replace(/\.[^.]+$/, '') !== pack) add.push(`import ${full};`)
    // In the same package as the caller it stood without an import; there it needs one unless Java brings it along.
    else if (!full && own && own !== pack && !LANG.has(n)) add.push(...[...from.matchAll(/^\s*import\s+([\w.]+)\.\*\s*;/gm)].map(m => `import ${m[1]}.*;`))
  }
  const fresh = [...new Set(add)].filter(a => !text.includes(a))
  if (fresh.length) { const at = [...out.matchAll(/^\s*import\s+[^;]+;[^\n]*$/gm)].at(-1), pk = /^\s*package\s+[^;]+;[^\n]*$/m.exec(out), i = at ? at.index + at[0].length : pk ? pk.index + pk[0].length : 0; out = `${out.slice(0, i)}${i ? eol : ''}${at || !pk ? '' : eol}${fresh.join(eol)}${i ? '' : eol}${out.slice(i)}` }
  return out
}
const LANG = new Set(['String', 'Object', 'Integer', 'Long', 'Boolean', 'Double', 'Float', 'Short', 'Byte', 'Character', 'Number', 'Exception', 'Iterable', 'Void'])
/** A `<select>` at the end of a mapper; the table is one the file already reads. */
export function withSelect(xml: string, id: string, type: string, result: string): string {
  const end = Math.max(xml.lastIndexOf('</mapper'), xml.lastIndexOf('</sqlMap'))
  if (end < 0) throw new Error('매퍼 XML의 끝(</mapper>)을 찾지 못했습니다.')
  const plain = xml.replace(/<!--[\s\S]*?-->/g, ''), table = /\bFROM\s+([\w$.가-힣]+)/i.exec(plain)?.[1] ?? 'TABLE_NAME'
  const one = /<([\w.]+)>\s*$/.exec(result)?.[1] ?? result, bean = one.split('.').at(-1)!, map = [...plain.matchAll(/<resultMap\b([^>]*)>/g)].map(m => [/\bid\s*=\s*["']([^"']+)/.exec(m[1]!)?.[1], /\b(?:type|class)\s*=\s*["']([^"']+)/.exec(m[1]!)?.[1]] as const).find(m => m[1]?.split('.').at(-1)?.toLowerCase() === bean.toLowerCase())?.[0]
  const same = (n: string) => new RegExp(`\\b(?:resultType|parameterType|resultClass|parameterClass|type|class)\\s*=\\s*["']([\\w.$]*\\b${n})["']`, 'i').exec(plain)?.[1], known: Record<string, string> = { int: 'int', integer: 'int', long: 'long', string: 'string', boolean: 'boolean', map: 'map', object: 'map', void: 'map' }
  const named = (whole: string) => { const n = whole.split('.').at(-1)!; return known[n.toLowerCase()] ?? same(n) ?? whole }, tag = xml.lastIndexOf('</sqlMap') === end
  const attrs = [`id="${id}"`, type ? `${tag ? 'parameterClass' : 'parameterType'}="${named(type.replace(/<.*$/s, ''))}"` : '', map ? `resultMap="${map}"` : `${tag ? 'resultClass' : 'resultType'}="${named(one)}"`].filter(Boolean).join(' ')
  const lead = /\n([ \t]+)<(?:select|insert|update|sql|resultMap)\b/.exec(xml)?.[1] ?? '\t', body = xml.slice(0, end).replace(/\s*$/, '')
  return `${body}\n\n${lead}<select ${attrs}>\n${lead}${lead}<!-- 조회할 컬럼과 조건을 고치세요. -->\n${lead}${lead}SELECT *\n${lead}${lead}  FROM ${table}\n${lead}</select>\n${xml.slice(end)}`
}

/** The namespace a DAO class writes before the ids of its statements, or "" when it is none. */
export const daoSpace = (text: string) => /\bclass\s+\w+\s+extends\s+\w*(?:Abstract(?:Mapper|DAO)|SqlSessionDaoSupport)\b/.test(text) ? /\b(?:selectList|selectOne|selectByPk|list|select|insert|update|delete)\s*\(\s*"([\w.]+)\.\w+"/.exec(text)?.[1] ?? '' : ''
/** A method of such a class: it calls the statement the way the others do. */
export function daoMethod(text: string, space: string, name: string, params: { type: string; name: string }[], returns: string, throws: string, unit: string): string {
  const has = (c: string) => new RegExp(`\\b${c}\\s*\\(\\s*"`).test(text), many = /^(?:List|Collection)\b/.test(returns.split('.').at(-1)!.length < returns.length && !returns.includes('<') ? returns.split('.').at(-1)! : returns.replace(/^[\w.]*\.(?=List\b|Collection\b)/, '')), box: Record<string, string> = { int: 'Integer', long: 'Long', boolean: 'Boolean', double: 'Double', float: 'Float' }
  const write = /^(insert|update|delete)/.exec(name)?.[1], call = write ?? (many ? has('list') && !has('selectList') ? 'list' : 'selectList' : !has('selectOne') && has('selectByPk') ? 'selectByPk' : !has('selectOne') && has('select') ? 'select' : 'selectOne')
  const run = `${call}("${space}.${name}"${params.length ? ', ' + params[0]!.name : ''})`, cast = many ? `(${returns}) (List<?>) ` : returns === 'Object' ? '' : `(${box[returns] ?? returns}) `
  return `${many ? `${unit}@SuppressWarnings("unchecked")\n` : ''}${unit}public ${returns} ${name}(${params.map(p => `${p.type} ${p.name}`).join(', ')})${throws} {\n${unit}${unit}${returns === 'void' ? run : `return ${cast}${run}`};\n${unit}}`
}
export interface MakeNeeds { host: Pick<Host, 'mappers' | 'read'>; java: Java; root(path: string): string; text(path: string): Promise<string>; apply(e: WorkspaceEdit): Promise<number>; go(path: string, mark: string): Promise<unknown>; tell(text: string): void }
export interface Fix { title: string; run(): Promise<void> }
/** Puts the whole new text of files into one edit. */
const editOf = async (files: Map<string, { path: string; text: string }>, old: (p: string) => Promise<string>): Promise<WorkspaceEdit> => ({ documentChanges: await Promise.all([...files.values()].map(async f => { const o = await old(f.path); let a = 0, b = 0; while (a < o.length && a < f.text.length && o[a] === f.text[a]) a++; while (b < o.length - a && b < f.text.length - a && o[o.length - 1 - b] === f.text[f.text.length - 1 - b]) b++; const at = (i: number) => { const t = o.slice(0, i); return { line: t.split('\n').length - 1, character: i - t.lastIndexOf('\n') - 1 } }; return { textDocument: { uri: toUri(f.path) }, edits: [{ range: { start: at(a), end: at(o.length - b) }, newText: f.text.slice(a, f.text.length - b) }] } })) }) as WorkspaceEdit
/** Ways to make a missing method through all the layers. Empty when the place has none. */
export async function layerFixes(doc: Doc, need: MakeNeeds): Promise<Fix[]> {
  const { java } = need, head = doc.state.selection.main.head, l = doc.state.doc.lineAt(head), here = java.problems.get(key(doc.path))?.filter(d => d.range.start.line === l.number - 1) ?? []
  const w = here.map(d => wantedIn(d.message, l.text)).find(Boolean) ?? null, root = need.root(doc.path)
  if (!root) return []
  const own = doc.state.doc.toString(), find = async (name: string) => { const simple = name.split('.').at(-1)!; for (const s of await java.types(simple) ?? []) if (s.name === simple) { const p = toPath(s.location.uri); if (p && key(p).startsWith(key(root))) return { path: p, text: await need.text(p), location: s.location } } return null }
  const mappers = await need.host.mappers(root).catch(() => []), spaceOf = (text: string) => `${/^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1] ?? ''}.${/\binterface\s+([\w$]+)/.exec(text)?.[1] ?? ''}`.replace(/^\./, '')
  const xmlOf = (text: string) => mappers.filter(m => m.ns === (daoSpace(text) || spaceOf(text))), unit = /\n(\t| {2,4})\S/.exec(own)?.[1] ?? '\t'
  // The mapper needs the package too, unless it already uses a short name of its own.
  const whole = async (type: string) => { const one = /<([\w$]+)>\s*$/.exec(type)?.[1] ?? (/^[A-Z][\w$]*$/.test(type) ? type : ''); if (!one || LANG.has(one) || one === 'Map') return type; const pack = /^\s*package\s+([\w.]+)\s*;/m.exec((await find(one))?.text ?? '')?.[1]; return pack ? type.replace(new RegExp(`\\b${one.replace(/\$/g, '\\$')}(?=>?\\s*$)`), () => `${pack}.${one}`) : type }
  const select = (files: { path: string }[], name: string, type: string, result: string): Fix => ({ title: '매퍼 XML에 select 구문 추가', run: async () => {
    const made = new Map<string, { path: string; text: string }>()
    for (const f of files) made.set(key(f.path), { path: f.path, text: withSelect(await need.text(f.path), name, await whole(type), await whole(result)) })
    await need.apply(await editOf(made, need.text)); need.tell(`${files.map(f => base(f.path)).join(', ')}에 ${josa(name, '을')} 추가했습니다. 조회할 컬럼과 조건을 고치세요.`); await need.go(files[0]!.path, `id="${name}"`)
  } })
  if (!w) {
    // On a method of a mapper that has no statement yet.
    const m = /^\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:public\s+)?([\w$.<>,\s[\]]+?)\s+([\w$]+)\s*\(([^)]*)\)\s*(?:throws [\w., ]+)?;/.exec(l.text), files = m && /\binterface\s/.test(own) ? xmlOf(own).filter(x => !x.ids.some(i => i[0] === m[2])) : []
    return m && files.length && !/@(Select|Insert|Update|Delete)\b/.test(own) ? [select(files, m[2]!, split(m[3]!.replace(/@\w+(\([^)]*\))?\s*/g, ''))[0]?.replace(/\s+[\w$]+$/, '') ?? '', m[1]!)] : []
  }
  const top = await find(w.owner)
  if (!top || !/\binterface\s/.test(top.text)) return []
  const params = parameters(w), sign = (r: string) => `${r} ${w.name}(${params.map(p => `${p.type} ${p.name}`).join(', ')})`, throws = /\)\s*throws\s+Exception\s*;/.test(top.text) ? ' throws Exception' : '', needs = [w.returns, ...w.types], call = params.map(p => p.name).join(', ')
  const direct = xmlOf(top.text)
  if (direct.length) return [
    { title: '매퍼에 새 메서드 만들기', run: async () => { await need.apply(await editOf(new Map([[key(top.path), { path: top.path, text: withMethod(top.text, `${unit}${sign(w.returns)}${throws};`, needs, own) }]]), need.text)); need.tell(`${base(top.path)}에 ${josa(w.name, '을')} 만들었습니다.`) } }, select(direct, w.name, w.types[0] ?? '', w.returns)]
  const impls = await java.ask<{ uri: string }[] | null>('textDocument/implementation', { textDocument: { uri: top.location.uri }, position: top.location.range.start }).catch(() => null), implPath = (impls ?? []).map(i => toPath(i.uri)).find(p => p && key(p) !== key(top.path))
  if (!implPath) return []
  const impl = await need.text(implPath), field = /^\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:private|protected|public)?\s*(?:final\s+)?([\w$]*(?:Mapper|DAO|Dao))\s+([\w$]+)\s*;/m.exec(impl), low = field && await find(field[1]!)
  const space = low ? daoSpace(low.text) : ''
  if (!field || !low || !space && !/\binterface\s/.test(low.text)) return []
  // Only one value goes into a statement called by its name.
  if (space && params.length > 1) return []
  const files = xmlOf(low.text)
  return [{ title: '서비스와 매퍼에 새 메서드 만들기', run: async () => {
    const made = new Map<string, { path: string; text: string }>(), put = (path: string, text: string) => made.set(key(path), { path, text }), lowThrows = /\)\s*throws\s+Exception\s*;/.test(low.text) ? ' throws Exception' : ''
    put(top.path, withMethod(top.text, `${unit}${sign(w.returns)}${throws};`, needs, own))
    put(implPath, withMethod(impl, `${unit}@Override\n${unit}public ${sign(w.returns)}${throws} {\n${unit}${unit}${w.returns === 'void' ? '' : 'return '}${field[2]}.${w.name}(${call});\n${unit}}`, needs, own))
    put(low.path, withMethod(low.text, space ? daoMethod(low.text, space, w.name, params, w.returns, /\bthrows\s+Exception\s*\{/.test(low.text) ? ' throws Exception' : '', unit) : `${unit}${sign(w.returns)}${lowThrows};`, space && !/\bimport\s+java\.util\.(List|\*)\s*;/.test(low.text) ? [...needs, 'List'] : needs, own))
    await need.apply(await editOf(made, need.text)); need.tell(`${[...made.values()].map(f => base(f.path)).join(', ')}에 ${josa(w.name, '을')} 만들었습니다.${files.length ? ' SQL은 매퍼 XML에 따로 추가하세요.' : ''}`)
  } }, ...files.length && !files.every(f => f.ids.some(i => i[0] === w.name)) ? [select(files, w.name, w.types[0] ?? '', w.returns)] : []]
}
/** The titles of the server in Korean, where they are common. */
export function fixTitle(t: string): string {
  const to: [RegExp, string][] = [[/^Change to '([^']+)'(?: \(([^)]+)\))?$/, '‘$1’로 바꾸기'], [/^Generate Getters$/, 'getter 만들기'], [/^Generate Setters$/, 'setter 만들기'], [/^Generate toString\(\)\.*$/, 'toString() 만들기'], [/^Generate hashCode\(\) and equals\(\)\.*$/, 'hashCode()와 equals() 만들기'], [/^Generate [Cc]onstructors?(?: using [Ff]ields)?\.*$/, '생성자 만들기'], [/^Override\/Implement Methods\.*$/, '메서드 재정의하기'], [/^Generate Delegate Methods\.*$/, '위임 메서드 만들기'], [/^Change modifiers to final where possible$/, '고칠 수 있는 곳에 final 붙이기'], [/^Add Javadoc for '([^']+)'$/, '‘$1’ 설명 주석 추가'], [/^Inline local variable$/, '지역 변수 없애고 값으로 바꾸기'], [/^Extract to local variable \(replace all occurrences\)$/, '같은 곳을 모두 지역 변수로 빼기'], [/^Extract to field$/, '필드로 빼기'], [/^Convert to static import(.*)$/, 'static import로 바꾸기$1'], [/^Sort Members(?: for '[^']+')?$/, '멤버 순서 맞추기'], [/^Split variable declaration$/, '선언과 대입 나누기'], [/^Convert local variable to field$/, '지역 변수를 필드로 바꾸기'], [/^Assign statement to new local variable$/, '결과를 새 지역 변수에 담기'], [/^Assign statement to new field$/, '결과를 새 필드에 담기'], [/^Assign parameter to new field$/, '인자를 새 필드에 담기'], [/^Introduce Parameter\.*$/, '인자로 빼기'], [/^Convert to enhanced for loop$/, '향상된 for로 바꾸기'],  [/^Import '([^']+)' \(([^)]+)\)$/, '‘$1’ 가져오기 ($2)'], [/^Create method '([^']+)' in type '([^']+)'$/, '‘$2’에 메서드 ‘$1’ 만들기'], [/^Create method '([^']+)'$/, '메서드 ‘$1’ 만들기'], [/^Create class '([^']+)'$/, '클래스 ‘$1’ 만들기'], [/^Create interface '([^']+)'$/, '인터페이스 ‘$1’ 만들기'], [/^Create local variable '([^']+)'$/, '지역 변수 ‘$1’ 만들기'], [/^Create field '([^']+)'$/, '필드 ‘$1’ 만들기'], [/^Add unimplemented methods$/, '구현하지 않은 메서드 추가'], [/^Remove unused import$/, '쓰지 않는 import 지우기'], [/^Remove all unused imports$/, '쓰지 않는 import 모두 지우기'], [/^Organize imports$/, 'import 정리'], [/^Add throws declaration$/, 'throws 추가'], [/^Surround with try\/catch$/, 'try/catch로 감싸기'], [/^Remove '([^']+)'.*$/, '‘$1’ 지우기'], [/^Add cast to '([^']+)'$/, '‘$1’에 형 변환 넣기'], [/^Change type of '([^']+)' to '([^']+)'$/, '‘$1’의 형을 ‘$2’(으)로 바꾸기'], [/^Initialize variable$/, '변수에 첫 값 넣기'], [/^Generate Getters and Setters$/, 'getter와 setter 만들기'], [/^Extract to method$/, '메서드로 빼기'], [/^Extract to local variable$/, '지역 변수로 빼기'], [/^Extract to constant$/, '상수로 빼기']]
  for (const [r, k] of to) if (r.test(t)) return t.replace(r, k).replace(/‘([^’]+)’\(으\)로/g, (_, w: string) => `‘${w}’${josa(w, '으로').slice(w.length)}`)
  return t
}
