import type { Language } from '@codemirror/language'
import { highlightTree, tagHighlighter, tags as t } from '@lezer/highlight'
import { languageOf } from './languages'

/** The colours of the editor as classes, for code that is only looked at in a list. */
const classes = tagHighlighter([
  { tag: [t.keyword, t.modifier, t.operatorKeyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.self, t.null, t.bool], class: 'p-key' },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], class: 'p-str' },
  { tag: [t.annotation, t.meta, t.processingInstruction, t.attributeName], class: 'p-note' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: 'p-com' },
  { tag: [t.typeName, t.tagName, t.className, t.definition(t.propertyName), t.special(t.variableName)], class: 'p-name' },
  { tag: [t.number, t.atom, t.color, t.unit], class: 'p-num' },
])
export interface Paint { from: number; to: number; class: string }

/** Coloured stretches between two places of a text, in order. */
export async function paint(path: string, text: string, from: number, to: number): Promise<Paint[]> {
  const pack = await languageOf(path).load?.() as { language?: Language; parser?: Language['parser'] } | undefined, parser = pack?.language?.parser ?? pack?.parser
  if (!parser || text.length > 1_000_000) return []
  const out: Paint[] = []
  highlightTree(parser.parse(text.slice(0, to)), classes, (a, b, c) => { if (b > from) out.push({ from: Math.max(a, from), to: b, class: c }) })
  return out
}
