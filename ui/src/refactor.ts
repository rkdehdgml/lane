import { h } from './dom'
import { icon } from './icons'
import { openLayer } from './layers'
import { Calm } from './latest'
import { type DocSymbol, steps, type TextEdit, toPath, toUri, type WorkspaceEdit } from './lsp'
import { base, key } from './paths'
import { joined, type NamePlan, type Spot } from './tools'
import { errorText } from './types'
import { replaced } from './workedit'

/** What is to change for one new name. */
export interface Found { java: WorkspaceEdit; plan: NamePlan; /** the same word in texts that are no code */ words: Spot[] }
export interface FileChange { path: string; edits: TextEdit[]; what: string; /** 'java' always belongs; 'more' goes with the check box */ kind: 'java' | 'more' | 'doubt'; /** the file itself moves, so it cannot be left out */ fixed: boolean }
export interface RefactorNeeds {
  title: string; target: string; old: string
  /** Whether other files than code can know the name. */
  together: boolean
  /** The file that declares it. */
  home: string
  find(name: string): Promise<Found | null>
  text(path: string): Promise<string>
  compare(parent: HTMLElement, path: string, old: string, now: string): { destroy(): void }
}
const at = (t: string[], e: TextEdit['range']) => e.start.line === e.end.line ? (t[e.start.line] ?? '').slice(e.start.character, e.end.character) : ''
const range = (s: Spot, n: number) => ({ start: { line: s.line - 1, character: s.col }, end: { line: s.line - 1, character: s.col + n } })
/** The changes by file. `texts` are the files as they are now, `together` takes the getters, the pages and the mappers in. */
/** One edit may hold a whole file. A rename leaves every other word alone, so it is told apart word by word. */
export function fine(edits: TextEdit[], t: string[]): TextEdit[] {
  return edits.flatMap(e => {
    const { start: a, end: b } = e.range, old = a.line === b.line ? (t[a.line] ?? '').slice(a.character, b.character) : [(t[a.line] ?? '').slice(a.character), ...t.slice(a.line + 1, b.line), (t[b.line] ?? '').slice(0, b.character)].join('\n')
    const cut = (s: string) => s.replace(/\r/g, '').match(/[\p{L}\p{N}_$]+|[^\p{L}\p{N}_$]/gu) ?? [], x = cut(old), y = cut(e.newText)
    if (x.length < 2 || x.length !== y.length) return [e]
    const out: TextEdit[] = []
    let line = a.line, character = a.character
    for (const [i, w] of x.entries()) {
      if (w !== y[i]) out.push({ range: { start: { line, character }, end: { line, character: character + w.length } }, newText: y[i]! })
      if (w === '\n') { line++; character = 0 } else character += w.length
    }
    // A change of anything but words is no rename: it stays whole.
    return out.every(o => /^[\p{L}\p{N}_$]+$/u.test(o.newText)) ? out : [e]
  })
}
export function changesOf(f: Found, old: string, name: string, home: string, together: boolean, texts: Map<string, string[]>): FileChange[] {
  const out = new Map<string, FileChange>(), moved = new Set(steps(f.java).flatMap(s => 'kind' in s && s.kind === 'rename' ? [key(toPath(s.oldUri))] : []))
  const add = (path: string, kind: FileChange['kind'], what: string, edits: TextEdit[]) => { const k = key(path) + (kind === 'doubt' ? '?' : ''), had = out.get(k); if (had) { had.edits.push(...edits); if (what && !had.what.includes(what)) had.what += `, ${what}` } else out.set(k, { path, kind, what, edits: [...edits], fixed: moved.has(key(path)) }) }
  for (const s of steps(f.java)) if ('edits' in s && s.edits.length) {
    const path = toPath(s.textDocument.uri), t = texts.get(key(path)) ?? [], all = fine(s.edits, t), words = all.map(e => at(t, e.range))
    // Java renames the getter and the setter along; without `together` only the name itself.
    const mine = all.filter((_, i) => together || !words[i] || words[i] === old)
    if (!mine.length) continue
    const has = (r: RegExp) => together && words.some(w => w !== old && r.test(w)), own = key(path) === key(home)
    const getter = own && has(/^(get|is)[A-Z]/), setter = own && has(/^set[A-Z]/), uses = mine.length - Number(own) - Number(getter) - Number(setter), parts = [own ? '선언' : '', getter ? 'getter' : '', setter ? 'setter' : '', uses > 0 ? `참조 ${uses}곳` : '']
    add(path, 'java', parts.filter(Boolean).join(', '), mine)
  }
  if (together) {
    const by = new Map<string, NamePlan['edits']>()
    for (const e of f.plan.edits) { const k = key(e.from.path); by.set(k, [...by.get(k) ?? [], e]) }
    for (const all of by.values()) {
      const kinds = new Map<string, number>(); for (const e of all) kinds.set(e.what || '이름', (kinds.get(e.what || '이름') ?? 0) + 1)
      const had = out.get(key(all[0]!.from.path)), edits = all.map(e => ({ range: { start: { line: e.from.line - 1, character: e.from.col }, end: { line: e.to.line - 1, character: e.to.col } }, newText: e.text })).filter(e => !had?.edits.some(o => o.range.start.line === e.range.start.line && o.range.start.character < e.range.end.character && e.range.start.character < o.range.end.character))
      if (edits.length) add(all[0]!.from.path, 'more', [...kinds].map(([w, n]) => `${w} ${n}곳`).join(', '), edits)
    }
  }
  const spots = new Map<string, { s: Spot; why: string }[]>(), taken = [...out.values()]
  for (const d of [...f.plan.doubts.map(d => ({ s: d.at, why: d.why })), ...f.words.map(s => ({ s, why: '문서의 단어' }))]) {
    // Only where the very word stands can it be put in place of.
    if ((texts.get(key(d.s.path))?.[d.s.line - 1] ?? '').slice(d.s.col, d.s.col + old.length) !== old) continue
    if (taken.some(c => key(c.path) === key(d.s.path) && c.edits.some(e => e.range.start.line === d.s.line - 1 && e.range.start.character <= d.s.col && d.s.col < e.range.end.character))) continue
    const all = spots.get(key(d.s.path)) ?? []
    if (!all.some(o => o.s.line === d.s.line && o.s.col === d.s.col)) spots.set(key(d.s.path), [...all, d])
  }
  for (const all of spots.values()) add(all[0]!.s.path, 'doubt', `${all[0]!.why} ${all.length}곳, 확인 필요`, all.map(d => ({ range: range(d.s, old.length), newText: name })))
  const rank = { java: 0, more: 1, doubt: 2 }
  return [...out.values()].sort((a, b) => Number(key(b.path) === key(home)) - Number(key(a.path) === key(home)) || rank[a.kind] - rank[b.kind] || base(a.path).localeCompare(base(b.path)))
}
/** The one edit of the files that are taken. */
export function editOf(java: WorkspaceEdit, taken: FileChange[]): WorkspaceEdit {
  const mine = new Map<string, TextEdit[]>()
  for (const c of taken) mine.set(key(c.path), [...mine.get(key(c.path)) ?? [], ...c.edits])
  const rest = new Map([...taken].map(c => [key(c.path), c.path] as const))
  const kept = steps(java).flatMap((s): ReturnType<typeof steps> => { if (!('edits' in s)) return [s]; const k = key(toPath(s.textDocument.uri)), e = mine.get(k); if (!e) return []; mine.delete(k); return [{ ...s, edits: e }] })
  const more = [...mine].map(([k, edits]) => ({ textDocument: { uri: toUri(rest.get(k)!) }, edits }))
  return joined({ documentChanges: [...more, ...kept] } as WorkspaceEdit, { edits: [], doubts: [] })
}
/** The members of the class that holds the name at a place, without that one itself. */
export function kin(symbols: DocSymbol[], at: { line: number; character: number }): { me: DocSymbol; all: DocSymbol[] } | null {
  for (const s of symbols) {
    const r = s.selectionRange
    if (r.start.line === at.line && r.start.character <= at.character && at.character <= r.end.character) return { me: s, all: symbols.filter(o => o !== s) }
    const inner = kin(s.children ?? [], at)
    if (inner) return inner
  }
  return null
}
export const nameKind = (symbols: DocSymbol[], line: number, character: number): string => {
  for (const s of symbols) {
    const r = s.selectionRange, inner = nameKind(s.children ?? [], line, character)
    if (inner) return inner
    if (r.start.line === line && r.start.character <= character && character <= r.end.character) return ({ 5: '클래스', 6: '메서드', 8: '필드', 9: '클래스', 10: '열거형', 11: '인터페이스', 22: '상수' } as Record<number, string>)[s.kind] ?? ''
  }
  return ''
}

/** The window that shows what a new name changes, file by file. Gives the edit to make, or null. */
export function refactorBox(need: RefactorNeeds): Promise<{ edit: WorkspaceEdit; name: string } | null> {
  return new Promise(done => {
    const input = h('input', { type: 'text', class: 'field', 'aria-label': 'New name', value: need.old, spellcheck: 'false', autocomplete: 'off' })
    const all = h('input', { type: 'checkbox', checked: need.together, onchange: () => void list() }), says = h('span', { class: 'side', role: 'status' }), files = h('div', { class: 'rf-files' }), head = h('h2', null, ''), body = h('div', { class: 'rf-diff' })
    const yes = h('button', { class: 'button main', disabled: true, onclick: () => finish() }, 'Refactor')
    const texts = new Map<string, string[]>(), off = new Set<string>(), on = new Set<string>()
    let found: Found | null = null, name = '', shown = '', view: { destroy(): void } | null = null, changes: FileChange[] = [], turn = 0, over = false
    const id = (c: FileChange) => key(c.path) + (c.kind === 'doubt' ? '?' : ''), taken = (c: FileChange) => c.fixed || (c.kind === 'doubt' ? on.has(id(c)) : !off.has(id(c)))
    const wrong = () => { const t = input.value.trim(); return !/^[\p{L}_$][\p{L}\p{N}_$]*$/u.test(t) ? '이름에 쓸 수 없는 글자가 있습니다.' : '' }
    const end = (v: { edit: WorkspaceEdit; name: string } | null) => { over = true; calm.stop(); view?.destroy(); close(); done(v) }
    const finish = () => { if (!yes.disabled && found) end({ edit: editOf(found.java, changes.filter(taken)), name }) }
    const diff = () => {
      const c = changes.find(c => id(c) === shown) ?? changes[0]
      view?.destroy(); view = null; body.replaceChildren(); head.textContent = c ? base(c.path) : ''
      if (!c) return
      shown = id(c)
      const old = (texts.get(key(c.path)) ?? []).join('\n')
      view = need.compare(body, c.path, old, input.value.trim() === need.old ? old : replaced(old, c.edits))
    }
    const ready = () => { yes.disabled = !found || name !== input.value.trim() || name === need.old || !!wrong() || !changes.some(taken) }
    const list = () => {
      changes = found ? changesOf(found, need.old, name, need.home, !need.together || all.checked, texts) : []
      files.replaceChildren(...changes.map(c => h('div', { class: id(c) === shown ? 'rf-file on' : 'rf-file' }, h('input', { type: 'checkbox', checked: taken(c), disabled: c.fixed, 'aria-label': base(c.path), title: c.fixed ? '파일 이름도 함께 바뀌어 뺄 수 없습니다.' : '', onchange: (e: Event) => { const yes = (e.target as HTMLInputElement).checked, set = c.kind === 'doubt' ? on : off; if (yes === (c.kind === 'doubt')) set.add(id(c)); else set.delete(id(c)); ready() } }), h('button', { title: c.path, onclick: () => { shown = id(c); for (const f of files.children) f.classList.toggle('on', f === files.children[changes.indexOf(c)]); diff() } }, base(c.path), h('span', { class: 'side' }, c.what)))))
      diff(); ready()
    }
    const look = async () => {
      const why = wrong(), mine = ++turn
      says.textContent = why; says.classList.toggle('red', !!why); ready()
      if (why) return
      // For the present name nothing would change; another one tells where it stands.
      const now = input.value.trim(), probe = now === need.old ? now + '2' : now
      says.textContent = '바뀔 곳을 찾는 중입니다.'
      try {
        const got = await need.find(probe)
        if (over || mine !== turn) return
        if (!got) { found = null; says.textContent = '바꿀 곳을 찾지 못했습니다.'; list(); return }
        const paths = new Map([...steps(got.java).flatMap(s => 'edits' in s ? [toPath(s.textDocument.uri)] : []), ...got.plan.edits.map(e => e.from.path), ...got.plan.doubts.map(d => d.at.path), ...got.words.map(w => w.path)].map(p => [key(p), p]))
        await Promise.all([...paths].map(async ([k, p]) => { if (!texts.has(k)) try { texts.set(k, (await need.text(p)).split('\n')) } catch { /* it is left out of what can be compared */ } }))
        if (over || mine !== turn) return
        found = got; name = now === need.old ? need.old : probe
        says.textContent = now === need.old ? '새 이름을 적으면 바뀔 모습이 보입니다.' : ''
        list()
      } catch (e) { if (!over && mine === turn) { found = null; says.textContent = errorText(e); says.classList.add('red'); list() } }
    }
    const calm = new Calm(350, () => look())
    input.addEventListener('input', () => { ready(); calm.poke() })
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); finish() } })
    const box = h('div', { class: 'shade' }, h('div', { class: 'rf-box', role: 'dialog', 'aria-modal': 'true', 'aria-label': need.title },
      h('div', { class: 'rf-head' }, h('h1', null, need.title), h('span', { class: 'side' }, need.target), h('span', { class: 'gap' }), h('button', { class: 'tool', 'aria-label': '닫기', title: '닫기', onclick: () => end(null) }, icon('close'))),
      h('div', { class: 'rf-body' }, h('label', { class: 'rf-name' }, h('span', null, 'New name'), input), need.together ? h('label', { class: 'check' }, all, 'getter와 setter, JSP, 매퍼 XML도 함께 변경') : null,
        h('div', { class: 'rf-cols' }, h('div', { class: 'rf-left' }, h('h2', null, '바뀌는 파일'), files), h('div', { class: 'rf-right' }, head, body))),
      h('div', { class: 'rf-foot' }, says, h('span', { class: 'gap' }), h('button', { class: 'button', onclick: () => end(null) }, 'Cancel'), yes)))
    const close = openLayer(box, () => end(null))
    input.focus(); input.select()
    void look()
  })
}
