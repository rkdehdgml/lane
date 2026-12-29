/** A statement for the end of a mapper file: where it goes, its text, and the line (from 1) it then stands in. */
export function mapperEdit(text: string, sql: string, id: string): { at: number; insert: string; line: number } {
  const bare = text.replace(/<!--[\s\S]*?-->/g, c => c.replace(/[^\n]/g, ' ')), end = [...bare.matchAll(/<\/(mapper|sqlMap)\s*>/g)].at(-1)
  if (!end) throw new Error('매퍼 XML의 끝(</mapper>)을 찾지 못했습니다.')
  if (new RegExp(`\\bid\\s*=\\s*["']${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`).test(bare)) throw new Error(`이 매퍼에 이미 있는 id입니다: ${id}`)
  const kind = /^\s*(insert|update|delete)\b/i.exec(plain(sql))?.[1]?.toLowerCase() ?? 'select', old = end[1] === 'sqlMap'
  const type = kind !== 'select' ? '' : old ? ' resultClass="java.util.HashMap"' : ' resultType="map"'
  const body = sql.trim().replace(/;\s*$/, ''), safe = /[<&]/.test(body) ? `<![CDATA[\n${body.replace(/\]\]>/g, ']]]]><![CDATA[>')}\n    ]]>` : body
  const start = bare.lastIndexOf('\n', end.index) + 1, at = bare.slice(start, end.index).trim() ? end.index : start, gap = at && text[at - 1] !== '\n' ? '\n' : ''
  const lines = safe.split('\n').map(l => l ? '    ' + l.trimEnd() : '').join('\n').replace(/^ +(\]\]>)/m, '    $1')
  const insert = `${gap}\n  <${kind} id="${id}"${type}>\n${lines}\n  </${kind}>\n`
  return { at, insert, line: text.slice(0, at).split('\n').length + gap.length + 1 }
}
const plain = (s: string) => s.replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ')
/** A name to begin with, after what the statement does and its table. */
export function mapperId(sql: string) {
  const s = plain(sql), kind = /^\s*(\w+)/.exec(s)?.[1]?.toLowerCase() ?? 'select', table = /\b(?:from|into|update)\s+(?:["`\w]+\.)?["`]?(\w+)/i.exec(s)?.[1] ?? ''
  const name = table.toLowerCase().split('_').filter(Boolean).map(w => w[0]!.toUpperCase() + w.slice(1)).join('')
  return (['insert', 'update', 'delete'].includes(kind) ? kind : 'select') + name + (kind === 'select' || kind === 'with' ? 'List' : '')
}
