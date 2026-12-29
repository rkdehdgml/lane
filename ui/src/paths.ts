/** The same file always gives the same key: Windows ignores case and takes both slashes. */
export const key = (path: string) => path.replace(/^[\\/]{2}\?[\\/]/, '').replace(/\//g, '\\').replace(/(?<!^)(?<!:)\\+$/, '').toLowerCase()
export const same = (a: string, b: string) => a === b || key(a) === key(b)
export const base = (path: string) => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || path
export function folder(path: string) {
  const p = path.replace(/(?<=[^\\/:])[\\/]+$/, ''), i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  const up = p.slice(0, Math.max(i, 0))
  return i < 0 ? p : up === '' || up.endsWith(':') ? p.slice(0, i + 1) : up
}
export const ext = (path: string) => { const n = base(path), i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i + 1).toLowerCase() }
export function inside(root: string, path: string) {
  const r = key(root), p = key(path)
  return p === r || p.startsWith(r.endsWith('\\') ? r : r + '\\')
}
/** The path below `root`, or the whole path when it lies elsewhere. */
export function below(root: string, path: string) {
  if (!root || !inside(root, path)) return path
  const clean = path.replace(/^[\\/]{2}\?[\\/]/, '')
  return clean.slice(key(root).length).replace(/^[\\/]+/, '')
}
