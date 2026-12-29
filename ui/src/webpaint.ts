import { syntaxTree } from '@codemirror/language'
import type { Extension } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, MatchDecorator, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { ext } from './paths'

const mark = (c: string) => Decoration.mark({ class: c }), key = mark('p-key'), str = mark('p-str'), name = mark('p-name'), note = mark('p-note'), num = mark('p-num')
const live = (d: MatchDecorator) => ViewPlugin.fromClass(class { all: DecorationSet; constructor(v: EditorView) { this.all = d.createDeco(v) } update(u: ViewUpdate) { this.all = d.updateDeco(u, this.all) } }, { decorations: p => p.all })
const WORDS = 'SELECT DISTINCT FROM WHERE AND OR NOT NULL IS IN LIKE BETWEEN EXISTS ORDER BY GROUP HAVING ASC DESC LIMIT OFFSET FETCH FIRST NEXT ROWS ROW ONLY UNION ALL INTERSECT MINUS JOIN INNER LEFT RIGHT FULL OUTER CROSS ON USING AS CASE WHEN THEN ELSE END INSERT INTO VALUES UPDATE SET DELETE MERGE MATCHED WITH OVER PARTITION CONNECT PRIOR START'.split(' ')
/** SQL of a mapper: only in the text between the tags, never in names or attributes of XML. */
const sql = live(new MatchDecorator({
  regexp: new RegExp(`[#$]\\{[^}\\n]*\\}|'[^'\\n]*'|\\b(?:${WORDS.join('|')})\\b|\\b\\d+(?:\\.\\d+)?\\b`, 'gi'),
  decorate: (add, from, to, m, view) => {
    const at = syntaxTree(view.state).resolveInner(from, 1).name
    if (!/^(Text|CDATA|Cdata|CDSect)$/i.test(at)) return
    const t = m[0]
    add(from, to, /^[#$]/.test(t) ? name : t[0] === "'" ? str : /^\d/.test(t) ? num : key)
  },
}))
/** Directives of a page: <%@ page contentType="…" %>. */
const page = live(new MatchDecorator({
  regexp: /<%@\s*(\w+)((?:"[^"\n]*"|'[^'\n]*'|[^%"'\n]|%(?!>))*)%>/g,
  decorate: (add, from, to, m) => {
    add(from, from + 3, note)
    const word = from + m[0].indexOf(m[1]!, 3)
    add(word, word + m[1]!.length, name)
    const start = word + m[1]!.length
    for (const a of m[2]!.matchAll(/([\w:]+)(\s*=\s*)("[^"]*"|'[^']*')/g)) { const p = start + a.index; add(p, p + a[1]!.length, note); const v = p + a[1]!.length + a[2]!.length; add(v, v + a[3]!.length, str) }
    add(to - 2, to, note)
  },
}))
/** Colours that the grammars of XML and HTML do not give. */
export function webPaint(path: string, text: string): Extension {
  const e = ext(path)
  return e === 'xml' && /<mapper\b/.test(text.slice(0, 5000)) ? sql : /^(jspf?|tag)$/.test(e) ? page : []
}
