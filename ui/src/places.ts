import { inside } from './paths'
import type { Entry } from './types'

type List = (dir: string, all: boolean) => Promise<Entry[]>
const PACKAGES = /[\\/]src[\\/][^\\/]+[\\/]java(?=[\\/]|$)/i

/** What the sign before a folder says about it. */
export const kindOf = (path: string, top: boolean) => top ? 'project' as const : /[\\/]src[\\/][^\\/]+[\\/](java|resources)$/i.test(path) ? 'source' as const : PACKAGES.test(path) ? 'package' as const : 'folder' as const

/** Lists folders the way Eclipse does: src/main/java stands in one row, and so does a package whose upper folders hold nothing else. No file is ever left out. */
export function places(list: List): List {
  const quiet = (dir: string, all: boolean) => list(dir, all).catch(() => null)
  const sources = async (src: Entry, all: boolean): Promise<Entry[]> => {
    const sets = await quiet(src.path, all)
    if (!sets?.length || !sets.every(s => s.dir && /^(main|test)$/i.test(s.name))) return [src]
    const parts = await Promise.all(sets.map(async s => ({ s, kids: await quiet(s.path, all) })))
    // A file beside java and resources would have no row of its own.
    if (parts.some(p => !p.kids?.length || p.kids.some(k => !k.dir))) return [src]
    const rows = parts.flatMap(({ s, kids }) => kids!.map(k => ({ ...k, name: `${src.name}/${s.name}/${k.name}` })))
    const rank = (n: string) => /\/java$/i.test(n) ? 0 : /\/resources$/i.test(n) ? 1 : 2
    return rows.sort((a, b) => Number(rank(a.name) === 2) - Number(rank(b.name) === 2) || Number(/\/test\//i.test(a.name)) - Number(/\/test\//i.test(b.name)) || rank(a.name) - rank(b.name))
  }
  const joined = async (e: Entry, all: boolean): Promise<Entry> => {
    let now = e
    for (let i = 0; i < 40; i++) {
      const kids = await quiet(now.path, all), only = kids?.length === 1 ? kids[0]! : null
      if (!only?.dir || !inside(now.path, only.path)) break
      now = { ...only, name: `${now.name}.${only.name}` }
    }
    return now
  }
  return async (dir, all) => {
    const found = await list(dir, all)
    if (PACKAGES.test(dir)) return Promise.all(found.map(e => e.dir ? joined(e, all) : e))
    return (await Promise.all(found.map(e => e.dir && e.name.toLowerCase() === 'src' ? sources(e, all) : [e]))).flat()
  }
}
