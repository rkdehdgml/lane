import type { Store } from './store'
import { savedRun } from './runs'

/** What a team shares: how the project is started and where it answers. No accounts, no passwords, no paths of one computer. */
export function teamText(store: Store, root: string) {
  const r = store.now.runs[root] ?? savedRun({})
  const clean = (url: string) => !/password|pwd|user=/i.test(url) && !/\/\/[^/@]*@|:[^:/@]+\/[^@]+@/.test(url)
  return JSON.stringify({ port: r.port, context: r.context, vm: /password|secret|token/i.test(r.vm) ? '' : r.vm, args: Object.fromEntries(Object.entries(r.args).filter(([, a]) => !/password|secret|token/i.test(a.args + a.vm))), http: store.now.http.base, databases: store.now.dbs.map(d => d.url).filter(clean) }, null, 2) + '\n'
}
/** Takes it over; gives the addresses of databases for the person to log in to. */
export function takeTeam(store: Store, root: string, text: string) {
  let o: Record<string, unknown>
  try { o = JSON.parse(text) as Record<string, unknown>; if (!o || typeof o !== 'object' || Array.isArray(o)) throw 0 } catch { throw new Error('팀 설정에서 실행 부분의 형식이 올바르지 않습니다.') }
  const old = store.now.runs[root] ?? savedRun({}), dbs = Array.isArray(o.databases) ? o.databases.filter((u): u is string => typeof u === 'string' && /^jdbc:/i.test(u)) : []
  store.set({ runs: { ...store.now.runs, [root]: { ...savedRun(o), home: old.home, mvn: old.mvn } }, ...typeof o.http === 'string' && /^https?:\/\//i.test(o.http) && { http: { ...store.now.http, base: o.http } },
    dbs: [...store.now.dbs, ...dbs.filter(u => !store.now.dbs.some(d => d.url === u)).map(url => ({ url, user: '', jar: '' }))].slice(0, 10) })
}
