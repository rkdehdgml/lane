import { EditorState } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { expect, test } from 'vitest'
import { chord, matches } from '../src/keys'
import { languageOf } from '../src/languages'

const e = (code: string, held = '') => ({ code, ctrlKey: held.includes('c'), shiftKey: held.includes('s'), altKey: held.includes('a'), metaKey: false })
test('two keys one after the other', () => {
  const k = 'Alt+Shift+X, R'
  expect([matches(k, e('KeyR')), chord(k, e('KeyX', 'as'), false), chord(k, e('KeyX', 'a'), false)]).toEqual([false, true, false])
  expect([chord(k, e('KeyR'), true), chord(k, e('KeyR', 'as'), true), chord(k, e('KeyT'), true)]).toEqual([true, true, false])
  expect([chord('Ctrl+,', e('Comma', 'c'), false), matches('Ctrl+,', e('Comma', 'c'))]).toEqual([false, true])
})
test('names and values of .env and .gitignore have colours', async () => {
  const kinds = async (path: string, doc: string) => { const s = EditorState.create({ doc, extensions: await languageOf(path).load!() }), all: string[] = []; syntaxTree(s).iterate({ enter: n => { if (n.name !== 'Document') all.push(`${n.name}:${doc.slice(n.from, n.to)}`) } }); return all }
  const env = await kinds('C:\\p\\.env', '# a\nexport DB_URL=jdbc:x\nPORT=8080\n')
  expect(env.some(x => /comment:# a/.test(x)) && env.some(x => x.endsWith(':DB_URL')) && env.some(x => /string:/.test(x)) && env.some(x => /number:8080/.test(x)), env.join()).toBe(true)
  const git = await kinds('C:\\p\\.gitignore', 'target/\n!keep.txt\n*.log\n')
  expect(git.some(x => x.endsWith(':target')) && git.some(x => /keyword:!/.test(x)), git.join()).toBe(true)
  expect((await kinds('C:\\p\\a.properties', 'a.b=c\n')).some(x => x.endsWith(':a.b'))).toBe(true)
})
