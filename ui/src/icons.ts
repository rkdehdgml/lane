import { base, ext } from './paths'

const NS = 'http://www.w3.org/2000/svg'
function node(tag: string, attrs: Record<string, string | number>, text = '') {
  const e = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  if (text) e.textContent = text
  return e
}
function svg(size: number, box: string, ...kids: Element[]) {
  const s = node('svg', { width: size, height: size, viewBox: box, 'aria-hidden': 'true', class: 'icon' })
  s.append(...kids)
  return s
}

const lines = {
  cube: 'M8 2 13.300 5v6L8 14 2.700 11V5zM2.900 5.100 8 8l5.100-2.900M8 8v6', check: 'm3 8.500 3.500 3.500L13 4.500',
  code: 'M5.500 4.500 2 8l3.500 3.500M10.500 4.500 14 8l-3.500 3.500', server: 'M3.300 2.500h9.400c.5 0 .8.300.8.800v2.900c0 .5-.3.800-.8.800H3.300c-.5 0-.8-.3-.8-.8V3.300c0-.5.300-.8.800-.8zM3.300 9h9.400c.5 0 .8.300.8.800v2.900c0 .5-.3.800-.8.800H3.300c-.5 0-.8-.3-.8-.8V9.800c0-.5.300-.8.800-.8zM5 4.750h.1M5 11.250h.1',
  chevron: 'm6 4 4 4-4 4', folder: 'M1.8 12.3V4.2c0-.6.4-1 1-1h3l1.5 1.6h5.9c.6 0 1 .4 1 1v6.500c0 .6-.4 1-1 1H2.800c-.6 0-1-.4-1-1z',
  search: 'M7 2.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9zM10.300 10.300 14 14', save: 'M2.500 2.500h9l2 2v9h-11zM5 2.500v4h5v-4M5 13.500v-4.500h6v4.500',
  back: 'M9.500 3.500 5 8l4.500 4.500', forward: 'M6.500 3.500 11 8l-4.500 4.500', close: 'm4 4 8 8M12 4l-8 8', refresh: 'M13 8a5 5 0 1 1-1.600-3.700M13 2.500v2.800h-2.800',
  aim: 'M8 3.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9zM8 1.500v3M8 11.500v3M1.500 8h3M11.500 8h3', eye: 'M1.500 8S4 3.800 8 3.800 14.500 8 14.500 8 12 12.200 8 12.200 1.500 8 1.500 8zM8 6.200a1.800 1.800 0 1 0 0 3.600 1.800 1.800 0 0 0 0-3.600z',
  chat: 'M3.500 2.800h9c.7 0 1.200.5 1.200 1.200v5.500c0 .7-.5 1.200-1.200 1.200H8L4.800 13.300v-2.600H3.500c-.7 0-1.200-.5-1.200-1.200V4c0-.7.5-1.200 1.200-1.200z', note: 'M4 2h8c.6 0 1 .4 1 1v10c0 .6-.4 1-1 1H4c-.6 0-1-.4-1-1V3c0-.6.4-1 1-1zM5.800 5.500h4.400M5.800 8h4.400M5.800 10.500h2.500', plug: 'M5.500 2v3.500M10.500 2v3.500M3.500 5.500h9V8a4.500 4.500 0 0 1-9 0zM8 12.500V15',
  flow: 'M2.500 2.500h4v3.500h-4zM9.500 10h4v3.500h-4zM4.500 6v3a2.700 2.700 0 0 0 2.700 2.700h2.300',
  branch: 'M5 5.500v5M5 5.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3zM5 13.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3zM11.500 6.500a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3zM11.500 6.500c0 2.500-6.500 1.500-6.500 4',
  user: 'M8 7.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5zM3 13.500c.3-2.500 2.300-4 5-4s4.700 1.500 5 4z', down: 'm4 6 4 4 4-4', over: 'M2.500 8a5.500 5 0 0 1 10.500-1.500M13.300 3.300v3.400H9.900M8 11.500v.01', into: 'M8 2v7M5 6.500 8 9.500l3-3M8 13v.01', out: 'M8 9.500v-7M5 5l3-3 3 3M8 13v.01', globe: 'M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM2 8h12M8 2c-4 4-4 8 0 12M8 2c4 4 4 8 0 12', terminal: 'M3 2.500h10c.6 0 1 .4 1 1v9c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1v-9c0-.6.4-1 1-1zM4.800 6 7 8l-2.200 2M8.500 10.300h2.700', play: 'M4.500 3.300c0-.6.6-.9 1.100-.6l7 4.700c.4.300.4.900 0 1.200l-7 4.700c-.5.300-1.100 0-1.100-.6z', stop: 'M4 4h8v8H4z', pause: 'M5.500 3.500v9M10.500 3.500v9', bug: 'M5.200 6.500h5.600v3.700a2.800 2.800 0 0 1-5.600 0zM6 6.300a2 2 0 0 1 4 0M2.500 5.500l2.700 1.700M13.500 5.500l-2.700 1.700M2 9.500h3.200M14 9.500h-3.200M2.800 13.300l2.700-1.800M13.200 13.300l-2.700-1.800', plus: 'M8 3v10M3 8h10', database: 'M13 4v8c0 1-2.200 2-5 2s-5-1-5-2V4c0-1 2.200-2 5-2s5 1 5 2-2.200 2-5 2-5-1-5-2M3 8c0 1 2.200 2 5 2s5-1 5-2', send: 'm2.500 8 11-5-3.500 10.500L7.500 9z', gear: 'M8 5.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM8 1.500v2M8 12.500v2M1.500 8h2M12.500 8h2M3.400 3.400l1.400 1.400M11.200 11.200l1.400 1.400M12.600 3.400l-1.400 1.400M4.800 11.200l-1.400 1.400', warn: 'M8 2.500 14 13H2zM8 6.500v3M8 11.200v.3',
  files: 'M5.500 2h5l2.500 2.500V11h-7.500zM10.300 2v2.700H13M3 5v9h7', theme: 'M8 2.500a5.500 5.500 0 1 0 0 11zM8 2.500a5.500 5.500 0 0 1 0 11', command: 'm3 4.500 3.500 3.500L3 11.500M8 12h5', panel: 'M2 3h12v10H2zM6 3v10', next: 'M3 8h9M8.500 4.500 12 8l-3.500 3.500',
  grid: 'M3 2.500h3.500v4.500H2.500V3zM9.500 2.500H13l.5.500v4H9.500zM2.500 9.500h4v4H3l-.5-.5zM9.500 9.500h4V13l-.5.500H9.500z', bell: 'M4 7a4 4 0 0 1 8 0c0 3 1.200 4 1.200 4H2.800S4 10 4 7zM6.800 13.500h2.400', filter: 'M2 3h12L9.500 8.500V13l-3-1.500v-3z',
  link: 'M6.500 9.500l3-3M7 4.500 8.500 3a3 3 0 0 1 4.500 4.500L11.500 9M9 11.500 7.500 13A3 3 0 0 1 3 8.500L4.500 7', more: 'M3.500 8h.1M8 8h.1M12.500 8h.1', doc: 'M4 2h5l3.500 3.500V13c0 .6-.4 1-1 1H4c-.6 0-1-.4-1-1V3c0-.6.4-1 1-1zM6 8.500h4M6 11h3',
  image: 'M2.500 3h11v10h-11zM2.500 11l3.300-3.300 2.700 2.700 1.700-1.700 3.300 3.300M10.500 6h.1', sheet: 'M2.500 3h11v10h-11zM2.500 6.300h11M2.500 9.700h11M6.500 3v10',
} as const
export type IconName = keyof typeof lines
export const icon = (name: IconName, size = 16) => svg(size, '0 0 16 16', node('path', { d: lines[name], fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
export const testIcon = (size = 16) => svg(size, '0 0 16 16', node('circle', { cx: 8, cy: 8, r: 6, fill: '#1F9D6B' }), node('path', { d: 'm5.300 8.200 1.900 1.900 3.500-3.900', fill: 'none', stroke: '#fff', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
export const tinted = (name: IconName, colour: string, size = 16) => { const i = icon(name, size); i.firstElementChild!.setAttribute('stroke', colour); return i }
/** The yellow triangle of the mockup. */
export const warnIcon = (size = 16) => svg(size, '0 0 16 16', node('path', { d: 'M8 2.200 14.200 13H1.800z', fill: '#F2B54A', stroke: '#F2B54A', 'stroke-width': 1.5, 'stroke-linejoin': 'round' }), node('path', { d: 'M8 6.200v3.300M8 11.300v.2', stroke: '#3D2A00', 'stroke-width': 1.5, 'stroke-linecap': 'round' }))
/** Blue for a project, a dash for a folder of sources, a box for a package, grey for the rest. */
export const placeIcon = (kind: 'project' | 'source' | 'package' | 'folder') => {
  if (kind === 'project') return folderIcon()
  const i = tinted(kind === 'package' ? 'cube' : 'folder', '#7C869B')
  if (kind === 'source') i.firstElementChild!.setAttribute('d', lines.folder + 'M6 9h4')
  return i
}
/** The signs before the names of the tabs below. */
export const tabIcon = (id: string) => id === 'problems' ? warnIcon(15) : id === 'servers' ? tinted('server', '#1F9D6B', 15) : id === 'data' ? tinted('database', '#C07A14', 15) : icon(id === 'terminal' || id === 'shell' ? 'terminal' : 'doc', 15)
export const folderIcon = () => svg(16, '0 0 16 16', node('path', { d: lines.folder, fill: '#2F6FE4', 'fill-opacity': .18, stroke: '#4A84F0', 'stroke-width': 1.35, 'stroke-linejoin': 'round' }))

export const badge = (letter: string, colour: string) => svg(16, '0 0 16 16', node('rect', { x: 1, y: 1, width: 14, height: 14, rx: 4, fill: colour }),
  node('text', { x: 8, y: 11.600, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 700, fill: '#fff', 'font-family': 'JetBrains Mono,Consolas,monospace' }, letter))

/** A sign on a coloured field, for the two agents. */
export const markIcon = (d: string, colour: string) => svg(16, '0 0 16 16', node('rect', { x: 1, y: 1, width: 14, height: 14, rx: 4, fill: colour }), node('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': 1.3, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
/** A small ring for a value, a dot for a breakpoint. */
export const valueIcon = () => svg(16, '0 0 16 16', node('rect', { x: 5, y: 5, width: 6, height: 6, rx: 1.5, fill: 'none', stroke: '#C98A1B', 'stroke-width': 1.7 }))
export const failIcon = (size = 16) => svg(size, '0 0 16 16', node('circle', { cx: 8, cy: 8, r: 6, fill: '#D93B4A' }), node('path', { d: 'm5.900 5.900 4.200 4.200M10.100 5.900 5.900 10.100', fill: 'none', stroke: '#fff', 'stroke-width': 1.5, 'stroke-linecap': 'round' }))
export const runIcon = (size = 16) => svg(size, '0 0 16 16', node('path', { d: 'M4.500 2.800v10.400L13 8z', fill: '#1F9D6B' }))
export const haltIcon = (size = 16) => svg(size, '0 0 16 16', node('rect', { x: 3.5, y: 3.5, width: 9, height: 9, rx: 1.5, fill: '#D8404E' }))
export const resumeIcon = (size = 16) => svg(size, '0 0 16 16', node('path', { d: 'M3.500 3v10M6.500 3.300v9.400L13.500 8z', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
export const ringIcon = () => svg(16, '0 0 16 16', node('circle', { cx: 8, cy: 8, r: 3, fill: 'none', stroke: '#1F9D6B', 'stroke-width': 1.8 }))
export const serverIcon = (size = 16) => tinted('server', '#1F9D6B', size)
export const databaseIcon = (size = 16) => tinted('database', '#C07A14', size)
export const bulbIcon = () => svg(16, '0 0 16 16', node('path', { d: 'M8 1.800a4.200 4.200 0 0 0-2.400 7.600c.5.400.8.900.8 1.500h3.200c0-.6.3-1.100.8-1.500A4.200 4.200 0 0 0 8 1.800zM6.500 12.900h3M7.200 14.500h1.600', fill: 'none', stroke: '#C98A1B', 'stroke-width': 1.35, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
/** Something to know, not wrong. */
export const infoIcon = (size = 16) => svg(size, '0 0 16 16', node('circle', { cx: 8, cy: 8, r: 6, fill: '#2F6FE4' }), node('path', { d: 'M8 7.300v3.600M8 5.100v.1', stroke: '#fff', 'stroke-width': 1.5, 'stroke-linecap': 'round' }))
export const dotIcon = () => svg(16, '0 0 16 16', node('circle', { cx: 8, cy: 8, r: 4, fill: '#D93B4A' }))
export const bugIcon = () => tinted('bug', '#E07A2F')

const signs: Record<string, [IconName, string]> = {
  xml: ['code', '#7C869B'], html: ['code', '#7C869B'], htm: ['code', '#7C869B'], csv: ['sheet', '#C07A14'], tsv: ['sheet', '#C07A14'], xls: ['sheet', '#C07A14'], xlsx: ['sheet', '#C07A14'], md: ['note', 'currentColor'], sql: ['database', '#C07A14'],
  png: ['image', 'currentColor'], jpg: ['image', 'currentColor'], jpeg: ['image', 'currentColor'], gif: ['image', 'currentColor'], svg: ['image', 'currentColor'], webp: ['image', 'currentColor'], bmp: ['image', 'currentColor'], ico: ['image', 'currentColor'],
}
/** A letter for what a file does in a web project, a plain sign for any other. */
export function fileIcon(path: string) {
  const name = base(path), end = ext(path)
  if (/Controller\.java$/i.test(name)) return badge('C', '#2F6FE4')
  if (/Service(Impl)?\.java$/i.test(name)) return badge('S', '#7A4FE0')
  if (/(Mapper|DAO)\.java$/i.test(name) || /(Mapper|_SQL)[^\\/]*\.xml$/i.test(name)) return badge('M', '#0B7F74')
  if (end === 'java') return badge('J', '#667085')
  if (/^(jspf?|tag)$/.test(end)) return badge('P', '#C2386A')
  return tinted(...signs[end] ?? ['doc', '#7C869B'])
}
const steps: Record<string, [string, string]> = { controller: ['C', '#2F6FE4'], service: ['S', '#7A4FE0'], mapper: ['M', '#0B7F74'], sql: ['Q', '#A05A00'], table: ['T', '#A05A00'], view: ['P', '#C2386A'] }
export const stepColour = (kind: string) => (steps[kind] ?? ['U', '#667085'])[1]
export const stepIcon = (kind: string) => kind === 'url' || !steps[kind] ? icon('link', 15) : badge(...steps[kind] ?? ['U', '#667085'])

export const logo = (size: number) => svg(size, '0 0 24 24',
  node('rect', { x: .15, y: .15, width: 23.700, height: 23.700, rx: 6.850, fill: '#fff', stroke: '#cfd6e2', 'stroke-width': .3 }),
  ...[['M5 6.500h2.200c4 0 3.600 5.500 7.600 5.500', '#8FB4FF'], ['M5 17.500h2.200c4 0 3.600-5.500 7.600-5.500', '#0E1A38'], ['M5 12h13', '#2F6FE4']].map(([d, c]) => node('path', { d: d!, stroke: c!, fill: 'none', 'stroke-width': 2.300, 'stroke-linecap': 'round' })),
  node('circle', { cx: 18, cy: 12, r: 2.500, fill: '#2F6FE4' }))
