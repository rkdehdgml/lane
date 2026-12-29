import { boxed, markdown } from './agents/md'
import { h, LongList } from './dom'
import { icon } from './icons'
import { languageOf } from './languages'
import { base, below, ext } from './paths'
import type { Doc } from './tabs'
import { errorText, type FileText, type Host } from './types'

export type Way = 'code' | 'plain' | 'table' | 'preview' | 'image' | 'outside' | 'other'
const PICTURES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif', svg: 'image/svg+xml' }
const OUTSIDE: Record<string, [name: string, program: string]> = {
  hwp: ['한글 문서', '한글'], hwpx: ['한글 문서', '한글'], pdf: ['PDF', 'PDF 프로그램'], doc: ['Word 문서', 'Word'], docx: ['Word 문서', 'Word'], xls: ['Excel 문서', 'Excel'], xlsx: ['Excel 문서', 'Excel'], ppt: ['PowerPoint 문서', 'PowerPoint'], pptx: ['PowerPoint 문서', 'PowerPoint'],
  zip: ['압축 파일', '압축 프로그램'], '7z': ['압축 파일', '압축 프로그램'], jar: ['Java 압축 파일', '압축 프로그램'], war: ['Java 압축 파일', '압축 프로그램'],
}
const names: Record<Way, string> = { code: 'Generic Editor', plain: 'Text Editor', table: '표로 보기', preview: '미리 보기', image: '이미지 보기', outside: '연결된 프로그램', other: '다른 프로그램으로 열기' }

/** The ways to look at a file, the usual one first. `binary`: its text could not be read. */
export function waysOf(path: string, binary = false): Way[] {
  const e = ext(path)
  if (e === 'svg') return ['image', 'plain', 'other']
  if (PICTURES[e]) return ['image', 'other']
  if (binary || OUTSIDE[e]) return ['outside', 'other']
  if (e === 'csv' || e === 'tsv') return ['table', 'plain']
  if (e === 'md' || e === 'markdown') return ['preview', 'plain']
  return ['code', 'plain', 'other']
}
/** Files whose text is of no use: only their place counts, and they are never written. */
export const noText = (path: string) => { const w = waysOf(path)[0]; return w === 'outside' || w === 'image' && ext(path) !== 'svg' }
export const blank = (path: string): FileText => ({ path, text: '', encoding: '', bom: false, eol: '\n', stamp: '', readOnly: '글자가 아닌 파일입니다.' })
/** CP949 by the name that says what it is, unless the file itself names EUC-KR. */
export const encodingName = (f: Pick<FileText, 'encoding' | 'bom'>, text: string) => (f.encoding === 'EUC-KR' && !/euc-?kr/i.test(text.slice(0, 1000)) ? 'MS949' : f.encoding) + (f.bom ? ' (BOM)' : '')
export const kindOf = (path: string, binary = false) => { const e = ext(path), out = OUTSIDE[e]; return out ? out[0] : PICTURES[e] ? `${e === 'jpg' ? 'JPEG' : e.toUpperCase()} 이미지` : binary ? '글자가 아닌 파일' : e === 'csv' ? 'CSV' : e === 'tsv' ? 'TSV' : languageOf(path).label }

/** Rows of a table in text; the separator is the one that the first line uses most. Quotes may hold separators, line breaks and doubled quotes. */
export function rowsOf(text: string): string[][] {
  const first = text.slice(0, /\r?\n/.exec(text)?.index ?? text.length), count = (c: string) => first.split(c).length, sep = [',', '\t', ';', '|'].sort((a, b) => count(b) - count(a))[0]!
  const rows: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++ } else quoted = false }
    else if (c === '"' && !cell) quoted = true
    else if (c === sep) { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = '' }
    else cell += c
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  return rows.filter(r => r.length > 1 || r[0])
}

export interface AnyNeeds { /** the project a file belongs to, or "" */ root(path: string): string; host: Pick<Host, 'bytes' | 'openOutside' | 'showInFolder'>; tell(text: string): void; openNamed(name: string, line: number): void; /** the way of a file was changed */ changed(d: Doc): void; edit(d: Doc, text: string): void }
/** The line above an ordinary file, and what stands in place of the editor for a table, a picture or a text to read. */
export class AnyFile {
  readonly bar = h('div', { class: 'anybar', hidden: true })
  readonly view = h('div', { class: 'anyview', hidden: true })
  private chosen = new WeakMap<Doc, Way>()
  private drawn: { doc: Doc; way: Way; text: unknown } | null = null
  private url = ''
  constructor(private need: AnyNeeds) {}
  private binary(d: Doc) { return !d.info.encoding }
  way(d: Doc): Way { return this.chosen.get(d) ?? waysOf(d.path, this.binary(d))[0]! }
  /** Whether the editor itself shows the file. */
  inEditor(d: Doc) { const w = this.way(d); return w === 'code' || w === 'plain' }
  private outside(how: 'open' | 'with' | 'folder', path: string) { (how === 'folder' ? this.need.host.showInFolder(path) : this.need.host.openOutside(path, how === 'with')).catch(e => this.need.tell(errorText(e))) }
  /** `line`: the information line belongs to this file. */
  draw(d: Doc | null, line: boolean) {
    this.bar.hidden = !d || !line && this.inEditor(d)
    this.view.hidden = !d || this.inEditor(d)
    if (!d) { this.forget(); return }
    const way = this.way(d), ways = waysOf(d.path, this.binary(d))
    if (!this.bar.hidden) {
      const pick = h('select', { class: 'field', 'aria-label': 'Open With', onchange: () => {
        const to = pick.value as Way
        if (to === 'other') { pick.value = way; this.outside('with', d.path); return }
        this.chosen.set(d, to); this.need.changed(d)
      } }, ...ways.map(w => h('option', { value: w, selected: w === way }, names[w])))
      this.bar.replaceChildren(h('span', { class: 'path', title: d.path }, (r => r ? [base(r), ...below(r, d.path).split(/[\\/]/).slice(0, -1)].filter(Boolean).join(' / ') : d.path)(this.need.root(d.path))), h('span', { class: 'gap' }), h('span', { class: 'side' }, [kindOf(d.path, this.binary(d)), d.info.encoding && encodingName(d.info, d.state.doc.sliceString(0, 1000))].filter(Boolean).join(', ')), pick)
    }
    if (this.view.hidden) { this.forget(); return }
    if (this.drawn?.doc === d && this.drawn.way === way && this.drawn.text === d.state.doc) return
    const again = this.drawn?.doc === d && this.drawn.way === way, top = this.view.scrollTop
    this.forget()
    this.drawn = { doc: d, way, text: d.state.doc }
    if (way === 'table') this.table(d.state.doc.toString())
    else if (way === 'preview') {
      this.view.replaceChildren(h('article', { class: 'mdview ag-article' }, ...markdown(d.state.doc.toString(), (n, l) => this.need.openNamed(n, l), (l, on) => { const t = boxed(d.state.doc.toString(), l, on); if (t !== null && !d.info.readOnly) this.need.edit(d, t) })))
      if (again) this.view.scrollTop = top
    } else if (way === 'image') void this.picture(d)
    else {
      const out = OUTSIDE[ext(d.path)]
      this.view.replaceChildren(h('div', { class: 'outside' }, icon('files', 40), h('b', null, out ? `이 파일은 ${out[1]}에서 열립니다` : '이 파일은 글자가 아니어서 여기서 볼 수 없습니다'), h('span', { class: 'side' }, base(d.path)),
        h('div', { class: 'buttons' }, h('button', { class: 'button main', onclick: () => this.outside('open', d.path) }, '연결된 프로그램으로 열기'), h('button', { class: 'button', onclick: () => this.outside('folder', d.path) }, '폴더에서 보기'))))
    }
  }
  private forget() { if (this.url) URL.revokeObjectURL(this.url); this.url = ''; if (this.drawn) { this.drawn = null; this.view.replaceChildren() } }
  private async picture(d: Doc) {
    const mine = this.drawn
    try {
      const got = await this.need.host.bytes(d.path)
      if (mine !== this.drawn) return
      this.url = URL.createObjectURL(new Blob([got as BlobPart], { type: PICTURES[ext(d.path)] }))
      const size = h('span', { class: 'side' }), img = h('img', { src: this.url, alt: base(d.path), onload: () => { size.textContent = `${img.naturalWidth} x ${img.naturalHeight}, ${Math.max(1, Math.round(got.length / 1024)).toLocaleString()}KB` }, onerror: () => { this.view.replaceChildren(h('div', { class: 'outside' }, h('b', null, '이미지를 읽을 수 없습니다'), h('span', { class: 'side' }, '파일이 깨졌거나 이름과 다른 형식입니다.'))) } })
      this.view.replaceChildren(h('div', { class: 'picture' }, img, size))
    } catch (e) { if (mine === this.drawn) this.view.replaceChildren(h('div', { class: 'outside' }, h('b', null, errorText(e)))) }
  }
  private table(text: string) {
    const all = rowsOf(text), head = all[0] ?? [], rows = all.slice(1), wide = all.slice(0, 300).reduce((n, r) => Math.max(n, r.length), 0)
    // Korean letters are two columns wide.
    const length = (t: string) => [...t.split('\n', 1)[0]!].reduce((n, c) => n + (c > '\u1100' ? 1.8 : 1), 0)
    const widths = Array.from({ length: wide }, (_, i) => Math.round(Math.min(420, Math.max(70, all.slice(0, 200).reduce((n, r) => Math.max(n, length(r[i] ?? '')), 0) * 7.6 + 24))))
    const number = widths.map((_, i) => rows.length > 0 && rows.slice(0, 100).every(r => !r[i] || /^-?[\d,]+(\.\d+)?%?$/.test(r[i]!.trim())))
    const line = (r: string[], n: string, c: string) => h('div', { class: c }, h('span', { class: 'gno' }, n), ...widths.map((w, i) => h('span', { class: number[i] ? 'num' : '', style: `width:${w}px`, title: r[i] ?? '' }, r[i] ?? '')))
    const grid = h('div', { class: 'grid', tabindex: '0', 'aria-label': '표', style: `--w:${widths.reduce((a, b) => a + b, 57)}px` }, line(head, '', 'ghead'))
    this.view.replaceChildren(grid, h('div', { class: 'rinfo' }, `${rows.length.toLocaleString()}줄, 열 ${wide}개`))
    new LongList(grid, 27, () => rows.length, i => line(rows[i]!, String(i + 1), 'gline')).update()
  }
}
