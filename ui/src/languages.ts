import { LanguageDescription, type StreamParser } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { languages } from '@codemirror/language-data'
import { base, ext } from './paths'

interface Lang { label: string; load?: () => Promise<Extension> }
const old = (get: () => Promise<StreamParser<unknown>>) => async () => (await import('@codemirror/language')).StreamLanguage.define(await get())
/** Each pack is its own file and is read when the first such file is opened. */
const loadOnce = (label: string, get: () => Promise<Extension>): Lang => {
  let got: Promise<Extension> | undefined
  return { label, load: () => got ??= get().catch(e => { got = undefined; throw e }) }
}

const plain: Lang = { label: '일반 텍스트' }
const xml = loadOnce('XML', async () => (await import('@codemirror/lang-xml')).xml())
const htmlPack = async () => (await import('@codemirror/lang-html')).html()
const props = loadOnce('Properties', old(async () => {
  const { properties: p } = await import('@codemirror/legacy-modes/mode/properties')
  // Its own names for the parts have no colour here.
  return { ...p, token: (s, st) => { const t = p.token(s, st); return t === 'def' ? 'propertyName.definition' : t === 'quote' ? 'string' : t === 'header' ? 'keyword' : t } } as StreamParser<unknown>
}))
/** NAME=value, as shells read it. */
const env = loadOnce('Properties', old(async () => ({
  startState: () => ({ value: false }),
  token: (s, st) => {
    const v = st as { value: boolean }
    if (s.sol()) { v.value = false; s.eatSpace(); if (s.peek() === '#') { s.skipToEnd(); return 'comment' } if (s.match(/export\s+/)) return 'keyword' }
    if (!v.value) { if (s.match(/[^=\s]+/)) return 'propertyName.definition'; if (s.eat('=')) { v.value = true; return 'operator' } s.next(); return null }
    if (s.match(/\$\{?\w+\}?/)) return 'variableName.special'
    if (s.match(/(?:\d+(?:\.\d+)?|true|false)\s*$/)) return 'number'
    if (s.match(/\s+#.*/)) return 'comment'
    s.next(); s.match(/[^$#\s]+/); return 'string'
  },
}) as StreamParser<unknown>))
/** Lists of file patterns; "!" takes one back in. */
const ignores = loadOnce('Properties', old(async () => ({
  token: s => { if (s.sol()) { if (s.peek() === '#') { s.skipToEnd(); return 'comment' } if (s.eat('!')) return 'keyword' } if (s.match(/[*?]+|\[[^\]]*\]/)) return 'keyword'; if (s.eat('/')) return 'operator'; s.next(); s.match(/[^*?\[/]+/); return 'propertyName.definition' },
}) as StreamParser<unknown>))
const js = (label: string, jsx: boolean, typescript: boolean) => loadOnce(label, async () => (await import('@codemirror/lang-javascript')).javascript({ jsx, typescript }))
const shell = loadOnce('Shell', old(async () => (await import('@codemirror/legacy-modes/mode/shell')).shell))
const jsp = loadOnce('JSP', htmlPack), html = loadOnce('HTML', htmlPack), script = js('JavaScript', true, false)
const yaml = loadOnce('YAML', old(async () => (await import('@codemirror/legacy-modes/mode/yaml')).yaml))

const java = loadOnce('Java', async () => (await import('@codemirror/lang-java')).java())

const byExt: Record<string, Lang> = {
  java, class: java,
  jsp, jspf: jsp, tag: jsp, html, htm: html, xhtml: html,
  xml, xsd: xml, xsl: xml, xslt: xml, tld: xml, wsdl: xml, svg: xml, xmi: xml, classpath: xml, project: xml, launch: xml,
  js: script, mjs: script, cjs: script, jsx: script, ts: js('TypeScript', false, true), tsx: js('TypeScript', true, true),
  css: loadOnce('CSS', async () => (await import('@codemirror/lang-css')).css()),
  json: loadOnce('JSON', async () => (await import('@codemirror/lang-json')).json()),
  sql: loadOnce('SQL', async () => (await import('@codemirror/lang-sql')).sql()),
  properties: props, ini: props, conf: props, prefs: props,
  yml: yaml, yaml, sh: shell,
  gradle: loadOnce('Groovy', old(async () => (await import('@codemirror/legacy-modes/mode/groovy')).groovy)),
  py: loadOnce('Python', old(async () => (await import('@codemirror/legacy-modes/mode/python')).python)),
}

byExt.m = loadOnce('Objective-C', old(async () => (await import('@codemirror/legacy-modes/mode/clike')).objectiveC))
for (const e of ['bat', 'cmd']) byExt[e] = { label: 'Batch' }
for (const [e, l] of Object.entries({ jl: 'Julia', sol: 'Solidity', graphql: 'GraphQL', gql: 'GraphQL', asm: 'Assembly' })) byExt[e] ??= { label: l }
/** Languages without a line above come from the large collection, each read when it is needed. */
const others = new Map<string, Lang>()
export function languageOf(path: string): Lang {
  const known = byExt[ext(path)]
  if (known) return known
  if (/^\.env(\.|$)/.test(base(path))) return env
  if (/^\.(git|docker|npm|eslint|prettier)ignore$/.test(base(path))) return ignores
  if (/^\.(gitattributes|editorconfig|npmrc)$/.test(base(path))) return props
  const d = LanguageDescription.matchFilename(languages, base(path))
  if (!d) return plain
  let l = others.get(d.name)
  if (!l) others.set(d.name, l = loadOnce(d.name === 'Properties files' ? 'Properties' : d.name, () => d.load()))
  return l
}
