import { key } from '../paths'
import type { Location, ServerPlan, TomcatHome, WebModule } from './host'

export interface Module extends WebModule { /** "/" or "/name" */ path: string; reload: boolean; /** from outside the opened folder */ external: boolean }
export type Auto = 'never' | 'change' | 'build'
export interface Server {
  id: string; name: string; host: string; home: string; config: string; location: Location; custom: string; deploy: string
  /** serve the projects where they are */ direct: boolean; separate: boolean; /** for modules added from now on */ reload: boolean; security: boolean; /** more in the log */ debug: boolean
  auto: Auto; /** seconds */ interval: number; start: number; stop: number
  modules: Module[]; /** everything was published */ synced: boolean; /** its modules are shown in the list */ open: boolean
}
export const KINDS = [['tomcat', 'Apache Tomcat'], ['java', 'Java Application'], ['junit', 'JUnit'], ['maven', 'Maven Build'], ['npm', 'npm'], ['program', '외부 프로그램']] as const
export type Kind = typeof KINDS[number][0]
/** What a configuration of each kind says: name, label, and an example to show in an empty field. */
export const FIELDS: Record<Kind, [name: string, label: string, hint: string][]> = {
  tomcat: [['server', 'Server:', ''], ['vm', 'VM arguments:', '-Dspring.profiles.active=local']],
  java: [['project', 'Project:', ''], ['main', 'Main class:', 'com.example.Main'], ['args', 'Program arguments:', 'a "b c"'], ['vm', 'VM arguments:', '-Xmx512m']],
  junit: [['project', 'Project:', ''], ['test', 'Test class:', 'com.example.SomeTest'], ['runner', 'Test runner:', '']],
  maven: [['dir', 'Base directory:', ''], ['goals', 'Goals:', 'clean package']],
  npm: [['dir', '폴더:', ''], ['command', '명령:', 'npm run dev']],
  program: [['location', 'Location:', 'python.exe'], ['dir', 'Working Directory:', ''], ['args', 'Arguments:', '']],
}
export interface Config { id: string; kind: Kind; name: string; v: Record<string, string> }
export interface Here { servers: Server[]; configs: Config[]; /** run on this server without asking */ always: string }

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
export const freshServer = (id: string, name: string, home: string): Server => ({
  id, name, host: 'localhost', home, config: '', location: 'metadata', custom: '', deploy: 'wtpwebapps',
  direct: false, separate: false, reload: true, security: false, debug: false, auto: 'change', interval: 1, start: 45, stop: 15, modules: [], synced: false, open: true,
})
export const plan = (s: Server, jdk = '', modules: ServerPlan['modules'] = []): ServerPlan => ({ id: s.id, home: s.home, host: s.host, jdk, config: s.config, location: s.location, custom: s.custom, deploy: s.deploy, direct: s.direct, separate: s.separate, security: s.security, debug: s.debug, modules })
/** The server types of the New Server window. Tomcat 8.5 is here for projects that still need it. */
export const TYPES = ['8.5', '9.0', '10.0', '10.1', '11.0']
export const typeName = (line: string) => `Tomcat v${line} Server`
export const usualName = (t: Pick<TomcatHome, 'line'> | undefined) => t?.line ? `Apache Tomcat v${t.line}` : 'Apache Tomcat'
export const runtimeName = (t: Pick<TomcatHome, 'line' | 'name'> | undefined) => t?.name || usualName(t)
/** The oldest Java that a Tomcat starts with. */
export const LEAST: Record<string, number> = { '8.5': 7, '9.0': 8, '10.0': 8, '10.1': 11, '11.0': 17 }
/** Installed Tomcats for a list. The folder is said only where two would read alike. */
export const runtimeChoices = (all: TomcatHome[]) => all.map(t => ({ value: t.home, text: all.some(o => o !== t && runtimeName(o) === runtimeName(t)) ? `${runtimeName(t)} (${t.home})` : runtimeName(t) }))
export const supports = (t: TomcatHome) => { const what: Record<string, string> = { '7.0': 'Java EE 6', '8.0': 'Java EE 7', '8.5': 'Java EE 7', '9.0': 'Java EE 8', '10.0': 'Jakarta EE 9', '10.1': 'Jakarta EE 10', '11.0': 'Jakarta EE 11' }; return what[t.line] ? `${usualName(t)} supports ${what[t.line]} Web modules.` : `${usualName(t)}: 지원 규격을 알 수 없는 버전입니다.` }
/** A name nobody in the list has. */
export function unlike(name: string, taken: string[]) { if (!taken.includes(name)) return name; const bare = name.replace(/ \(\d+\)$/, ''); for (let n = 2; ; n++) if (!taken.includes(`${bare} (${n})`)) return `${bare} (${n})` }
/** The path a new module gets: its name as far as it can stand in an address. */
export function pathFor(name: string, taken: string[]) { const c = '/' + name.trim().replace(/[^\p{L}\p{N}\-_.~]+/gu, '-').replace(/^[-.]+|-+$/g, ''); for (let n = 1; ; n++) { const p = n > 1 ? `${c}-${n}` : c; if (!taken.some(t => t.toLowerCase() === p.toLowerCase())) return p } }
export const asModule = (m: WebModule, s: Server, external = false): Module => ({ ...m, path: pathFor(m.name, s.modules.map(x => x.path)), reload: s.reload, external })

type Box = Pick<Storage, 'getItem' | 'setItem'>
const text = (v: unknown, or = '') => typeof v === 'string' ? v : or, num = (v: unknown, or: number, least: number) => typeof v === 'number' && Number.isInteger(v) && v >= least && v <= 86_400 ? v : or, flag = (v: unknown, or: boolean) => typeof v === 'boolean' ? v : or
const list = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
function server(o: Record<string, unknown>): Server | null {
  if (!/^[a-z0-9-]+$/i.test(text(o.id)) || !text(o.name)) return null
  const d = freshServer(text(o.id), text(o.name), text(o.home)), one = <T extends string>(v: unknown, all: readonly T[], or: T) => all.includes(v as T) ? v as T : or
  return { ...d, host: text(o.host, d.host), config: text(o.config), location: one(o.location, ['metadata', 'install', 'custom'], d.location), custom: text(o.custom), deploy: text(o.deploy, d.deploy), direct: flag(o.direct, d.direct), separate: flag(o.separate, false), reload: flag(o.reload, true), security: flag(o.security, false), debug: flag(o.debug, false),
    auto: one(o.auto, ['never', 'change', 'build'], d.auto), interval: num(o.interval, 1, 0), start: num(o.start, 45, 1), stop: num(o.stop, 15, 1), synced: flag(o.synced, false), open: flag(o.open, true),
    modules: list(o.modules).filter(m => text(m.dir) && text(m.webapp)).map(m => ({ name: text(m.name, '?'), dir: text(m.dir), webapp: text(m.webapp), java: flag(m.java, false), path: text(m.path, '/'), reload: flag(m.reload, true), external: flag(m.external, false) })) }
}
function config(o: Record<string, unknown>): Config | null {
  const kind = KINDS.find(k => k[0] === o.kind)?.[0], v = (o.v ?? {}) as Record<string, unknown>
  return kind && text(o.id) && text(o.name) ? { id: text(o.id), kind, name: text(o.name), v: Object.fromEntries(FIELDS[kind].map(([n]) => [n, text(v[n])])) } : null
}
interface About { name: string; jre: string }
/** Servers and run configurations of every opened folder, kept between starts. */
export class Saved {
  private roots: Record<string, Here> = {}
  homes: string[] = []
  /** What was said about a Tomcat besides its folder, by the key of the folder. */
  about: Record<string, About> = {}
  /** Folders that were taken off the list and may not come back from older settings. */
  dropped: string[] = []
  constructor(private box: Box | null = safeBox(), private name = 'lane.servers') {
    try {
      const old = JSON.parse(box?.getItem(name) ?? '{}') as { roots?: Record<string, Record<string, unknown>>; homes?: unknown; about?: Record<string, Record<string, unknown>>; dropped?: unknown } | null
      this.homes = (Array.isArray(old?.homes) ? old.homes : []).filter(h => typeof h === 'string')
      this.dropped = (Array.isArray(old?.dropped) ? old.dropped : []).filter(h => typeof h === 'string')
      for (const [k, a] of Object.entries(old?.about ?? {})) this.about[k] = { name: text(a?.name), jre: text(a?.jre) }
      for (const [k, r] of Object.entries(old?.roots ?? {})) this.roots[k] = { servers: list(r?.servers).map(server).filter(s => s !== null), configs: list(r?.configs).map(config).filter(c => c !== null), always: text(r?.always) }
    } catch { /* start fresh */ }
  }
  here(root: string): Here { return this.roots[key(root)] ??= { servers: [], configs: [], always: '' } }
  /** Everything that is kept, by the key of its project. */
  entries() { return Object.entries(this.roots) }
  addHome(home: string, about?: About) { this.homes = [home, ...this.homes.filter(h => key(h) !== key(home))]; this.dropped = this.dropped.filter(h => h !== key(home)); if (about) this.about[key(home)] = about; this.write() }
  dropHome(home: string) { const k = key(home); this.homes = this.homes.filter(h => key(h) !== k); delete this.about[k]; this.dropped = [...this.dropped.filter(h => h !== k), k]; this.write() }
  write() { try { this.box?.setItem(this.name, JSON.stringify({ homes: this.homes, about: this.about, dropped: this.dropped, roots: Object.fromEntries(Object.entries(this.roots).filter(([, r]) => r.servers.length || r.configs.length)) })) } catch { /* full or blocked: only this run remembers */ } }
}
function safeBox() { try { return window.localStorage } catch { return null } }
