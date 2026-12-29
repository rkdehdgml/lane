import { expect, it } from 'vitest'
import { kindOf, places } from '../src/places'
import { Tree } from '../src/tree'

const files = ['src/main/java/com/example/board/Board.java', 'src/main/java/com/example/board/impl/A.java', 'src/main/java/org/one/two/B.java', 'src/main/resources/a.xml', 'src/main/webapp/web.xml', 'src/test/java/com/T.java', 'pom.xml', 'web/src/pages/x.ts']
const disk = (all = files) => async (dir: string) => {
  const under = dir.replace('C:\\p', '').replace(/\\/g, '/').replace(/^\//, ''), pre = under ? under + '/' : '', names = new Map<string, boolean>()
  for (const f of all) if (f.startsWith(pre)) { const rest = f.slice(pre.length).split('/'); names.set(rest[0]!, rest.length > 1) }
  return [...names].map(([name, dir_]) => ({ name, path: dir + '\\' + name, dir: dir_ }))
}
const names = async (dir: string, all = files) => (await places(disk(all))(dir, false)).map(e => e.name)

it('folders of sources stand in one row, in the order of the mockup', async () => {
  expect(await names('C:\\p')).toEqual(['src/main/java', 'src/main/resources', 'src/test/java', 'src/main/webapp', 'pom.xml', 'web'])
  expect(await names('C:\\p\\web')).toEqual(['src'])
})
it('a file that would lose its row keeps the folders as they are', async () => {
  expect(await names('C:\\p', [...files, 'src/readme.txt'])).toContain('src')
  expect(await names('C:\\p', [...files, 'src/main/readme.txt'])).toContain('src')
})
it('a package stands in one row down to the first folder that holds more', async () => {
  expect(await names('C:\\p\\src\\main\\java')).toEqual(['com.example.board', 'org.one.two'])
  expect(await names('C:\\p\\src\\main\\java\\com\\example\\board')).toEqual(['Board.java', 'impl'])
})
it('finds a file below the joined rows, and closes all', async () => {
  const t = new Tree([{ name: 'p', path: 'C:\\p', dir: true }], places(disk()), () => undefined)
  expect(await t.reveal('C:\\p\\src\\main\\java\\org\\one\\two\\B.java')).toBe(true)
  expect(t.rows.map(r => r.entry.name).slice(0, 5)).toEqual(['p', 'src/main/java', 'com.example.board', 'org.one.two', 'B.java'])
  t.closeAll(); expect(t.rows.map(r => r.entry.name)).toEqual(['p'])
})
it('says what a folder is', () => {
  expect(['C:\\p\\src\\main\\java', 'C:\\p\\src\\main\\java\\com', 'C:\\p\\src\\main\\webapp', 'C:\\p\\src\\main\\resources\\sql'].map(p => kindOf(p, false))).toEqual(['source', 'package', 'folder', 'folder'])
  expect(kindOf('C:\\p', true)).toBe('project')
})
