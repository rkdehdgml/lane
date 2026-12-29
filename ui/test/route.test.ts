import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { RouteLine } from '../src/routeline'
import type { Step } from '../src/types'

const R = 'C:\\p', at = (path: string, line: number) => ({ path: `${R}\\${path}`, line, col: 0 })
const chain = (url: string, line: number): Step[] => [{ kind: 'url', label: url, path: `${R}\\A.java`, line: line - 1 }, { kind: 'controller', label: url + '()', path: `${R}\\A.java`, line }, { kind: 'view', label: 'x.jsp', path: `${R}\\x.jsp`, line: 1 }]
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function make() {
  const steps = vi.fn(async (_: string, path: string, line: number) => path.endsWith('A.java') ? chain(line < 20 ? 'one' : 'two', line < 20 ? 10 : 30) : chain('one', 10))
  return { steps, line: new RouteLine({ host: { steps }, root: () => R, go: () => undefined }) }
}

test('a page shared by two requests stays with the one the user came from', async () => {
  const { steps, line } = make()
  line.at(at('A.java', 30)); await vi.runAllTimersAsync()
  expect(line.steps[0]!.label).toBe('two')
  line.at(at('x.jsp', 1)); await vi.runAllTimersAsync()
  line.at(at('x.jsp', 40)); await vi.runAllTimersAsync()
  line.at(at('x.jsp', 40), true); await vi.runAllTimersAsync()
  expect(line.steps[0]!.label).toBe('two')
  expect(await line.files(at('x.jsp', 40))).toEqual([`${R}\\A.java`, `${R}\\x.jsp`])
  line.at(at('A.java', 12)); await vi.runAllTimersAsync()
  expect(line.steps[0]!.label).toBe('one')
  expect(steps).toHaveBeenCalled()
})

test('an answer still on its way does not change the kept request', async () => {
  const { line } = make()
  line.at(at('A.java', 30)); await vi.runAllTimersAsync()
  line.at(at('A.java', 31)); await vi.advanceTimersByTimeAsync(299)
  line.at(at('x.jsp', 1)); await vi.runAllTimersAsync()
  expect(line.steps[0]!.label).toBe('two')
})
