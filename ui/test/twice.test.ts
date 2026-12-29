import { expect, test, vi } from 'vitest'
import { within } from '../src/agents/context'
import type { AgentsNeeds } from '../src/agents/host'
import { Debug } from '../src/debug'
import { RouteLine } from '../src/routeline'
import type { Step } from '../src/types'

const wait = (ms = 5) => new Promise(r => setTimeout(r, ms))
test('debugger: the same class in two projects, the file with the breakpoint is shown, also after a step', async () => {
  const one = 'C:\\one\\src\\main\\java\\a\\Go.java', two = 'C:\\two\\src\\main\\java\\a\\Go.java', other = 'C:\\two\\src\\main\\java\\a\\Other.java'
  let hear: (m: string) => void = () => undefined, line = 9, points = [{ path: one, line: 9, condition: '' }]
  const d = new Debug({ breaks: () => points, path: s => s, tell: () => undefined, changed: () => undefined })
  await d.attach(async h => { hear = h; return { pid: 1, stop: async () => undefined, send: async t => {
    const m = JSON.parse(t) as { seq: number; command: string }, body = m.command === 'stackTrace' ? { stackFrames: [{ id: 1, name: 'go()', line, source: { path: two } }, { id: 2, name: 'x()', line: 4, source: { path: other } }] } : m.command === 'threads' ? { threads: [] } : {}
    setTimeout(() => { h(JSON.stringify({ type: 'response', request_seq: m.seq, success: true, body })); if (m.command === 'attach') hear(JSON.stringify({ type: 'event', event: 'initialized', body: {} })) }, 1)
  } } }, 5)
  const stop = async (reason: string) => { hear(JSON.stringify({ type: 'event', event: 'stopped', body: { threadId: 7, reason } })); await wait(40); return d.frames.map(f => f.path) }
  expect(await stop('breakpoint')).toEqual([one, other])
  line = 10; expect(await stop('step')).toEqual([one, other])
  // Both have one there: nothing speaks against what the debugger says.
  line = 9; points = [...points, { path: two, line: 9, condition: '' }]; expect(await stop('breakpoint')).toEqual([two, other])
})
test('debugger: two projects in one Tomcat with the same class, both with a breakpoint: whose request it is decides', async () => {
  const one = 'C:\\w\\one', two = 'C:\\w\\two', at = '\\src\\main\\java\\a\\Go.java', told: string[] = []
  let hear: (m: string) => void = () => undefined, line = 9, context = '/two', asked = 0, points = [{ path: one + at, line: 9, condition: '' }, { path: two + at, line: 12, condition: '' }]
  const d = new Debug({ breaks: () => points, path: s => s, tell: t => void told.push(t), changed: () => undefined, modules: [{ context: '/one', dir: one }, { context: '/two', dir: two }], exists: async p => p.endsWith('Go.java') })
  await d.attach(async h => { hear = h; return { pid: 1, stop: async () => undefined, send: async t => {
    const m = JSON.parse(t) as { seq: number; command: string; arguments?: { variablesReference?: number } }; if (m.command === 'scopes') asked++
    const body = m.command === 'stackTrace' ? { stackFrames: [{ id: 1, name: 'go()', line, source: { path: one + at } }, { id: 2, name: 'x()', line: 4, source: { path: one + at.replace('Go', 'Only') } }, { id: 3, name: 'StandardContextValve.invoke(Request,Response)', line: 90 }] } : m.command === 'scopes' ? { scopes: [{ variablesReference: 1 }] }
      // The valve answers with itself first, as the debugger does for what is slow to read.
      : m.command === 'variables' ? { variables: [[], [{ name: 'this', value: 'V', variablesReference: 2 }], [{ name: '', value: 'V null', variablesReference: 3 }], [{ name: 'next', value: '', variablesReference: 0 }, { name: 'container', value: 'C', variablesReference: 4 }], [{ name: 'path', value: `"${context}"`, variablesReference: 0 }]][m.arguments!.variablesReference!] } : m.command === 'threads' ? { threads: [] } : {}
    setTimeout(() => { h(JSON.stringify({ type: 'response', request_seq: m.seq, success: true, body })); if (m.command === 'attach') hear(JSON.stringify({ type: 'event', event: 'initialized', body: {} })) }, 1)
  } } }, 5)
  const stop = async (reason: string) => { hear(JSON.stringify({ type: 'event', event: 'stopped', body: { threadId: 7, reason } })); await wait(500); return d.frames.map(f => f.path) }
  // Only what the other project has too is taken from there.
  expect(await stop('breakpoint')).toEqual([two + at, one + at.replace('Go', 'Only'), ''])
  context = '/one'; line = 12; expect((await stop('step'))[0]).toBe(one + at); expect(asked).toBe(2); expect(told).toEqual([])
  points = [...points, { path: two + at, line: 14, condition: '' }]; await d.sync(two + at); expect(told.length).toBe(1); expect(told[0]).toContain('한쪽에만')
  points = points.slice(0, 2); await d.sync(two + at); expect(told.length).toBe(1)
})
test('a page made or deleted outside comes into the request line and goes out of it', async () => {
  let page = false
  const steps = async (): Promise<Step[]> => [{ kind: 'controller', label: 'one()', path: 'C:\\p\\A.java', line: 10 }, ...page ? [{ kind: 'view' as const, label: 'x.jsp', path: 'C:\\p\\x.jsp', line: 1 }] : []]
  const line = new RouteLine({ host: { steps: vi.fn(steps) }, root: () => 'C:\\p', go: () => undefined }), at = { path: 'C:\\p\\A.java', line: 10, col: 0 }
  line.at(at); await wait(350); expect(line.steps.length).toBe(1)
  page = true; line.at(at, true); expect(line.steps.length).toBe(1); await wait(350); expect(line.steps.length).toBe(2)
  page = false; line.at(at, true); await wait(350); expect(line.steps.length).toBe(1)
})
test('an agent of one project is told nothing of another', async () => {
  const mine = 'C:\\shop\\a.java', theirs = 'C:\\shop2\\b.java', spot = (path: string) => ({ path, line: 1, text: 't', error: true })
  const need = { here: () => ({ path: theirs, line: 1, to: 1, text: 'secret' }), route: async () => [mine, theirs], problems: () => [spot(mine), spot(theirs)] } as unknown as AgentsNeeds, w = within(need, 'C:\\shop')
  expect(w.here()).toBeNull(); expect(await w.route()).toEqual([mine]); expect(w.problems().map(p => p.path)).toEqual([mine])
})
