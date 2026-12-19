import { test, expect } from 'claude-code/testing'
import { emptyFacts, observeTool, isTaskDone, isNewTask, guardDecision, growthPerStep } from './guard'

const bash = (command: string, isError?: true) => ({ tool: 'Bash', input: { command }, ...(isError ? { isError } : {}) })

test('observeTool: commit and PR creation', async () => {
  expect(observeTool(emptyFacts(), bash('git commit -m x')).committed).toBe(true)
  expect(observeTool(emptyFacts(), bash('git -C /repo commit -m x')).committed).toBe(true)
  expect(observeTool(emptyFacts(), bash('gh pr create --fill')).committed).toBe(true)
  expect(observeTool(emptyFacts(), bash('gh pr merge 7 --squash')).committed).toBe(true)
  expect(observeTool(emptyFacts(), bash('git commit -m x', true)).committed).toBe(false)
  expect(observeTool(emptyFacts(), bash('git status')).committed).toBe(false)
})

test('observeTool: test runs', async () => {
  for (const c of [
    'npm test',
    'npm run test:unit',
    'pnpm test:ci',
    'pytest -q',
    'uv run pytest',
    'python -m pytest',
    'npx vitest run',
    'cargo test',
    'claude plugin test .',
  ]) {
    expect(observeTool(emptyFacts(), bash(c)).testsPassed).toBe(true)
    expect(observeTool(emptyFacts(), bash(c, true)).testsPassed).toBe(false)
  }
})

test('observeTool: edits after tests', async () => {
  const f0 = emptyFacts()
  const f1 = observeTool(f0, bash('npm test'))
  const f2 = observeTool(f1, { tool: 'Edit', input: { file_path: 'a.ts' } })
  expect(f2.editedAfterTests).toBe(true)
  expect(f2.editedFiles).toEqual(['a.ts'])
  expect(observeTool(f2, { tool: 'Write', input: { file_path: 'a.ts' } }).editedFiles).toEqual(['a.ts'])
  expect(isTaskDone(f1)).toBe(true)
  expect(isTaskDone(f2)).toBe(false)
  expect(f1.testsPassed).toBe(true)
  expect(f0.testsPassed).toBe(false)
})

test('observeTool: todos and malformed input', async () => {
  const done = { tool: 'TodoWrite', input: { todos: [{ content: 'a', status: 'completed' }] } }
  const open = { tool: 'TodoWrite', input: { todos: [{ content: 'a', status: 'completed' }, { content: 'b', status: 'pending' }] } }
  expect(observeTool(emptyFacts(), done).todosDone).toBe(true)
  expect(observeTool(emptyFacts(), open).todosDone).toBe(false)
  expect(observeTool(emptyFacts(), { tool: 'TodoWrite', input: { todos: [] } }).todosDone).toBe(false)
  expect(observeTool(emptyFacts(), { tool: 'Bash', input: { command: 5 } })).toEqual(emptyFacts())
  expect(observeTool(emptyFacts(), { tool: 'Edit', input: {} })).toEqual(emptyFacts())
  expect(observeTool(emptyFacts(), { tool: 'TodoWrite', input: { todos: 'x' } })).toEqual(emptyFacts())
})

test('isNewTask', async () => {
  expect(isNewTask("what's next?", [])).toBe(true)
  expect(isNewTask('whats next?', [])).toBe(true)
  expect(isNewTask("now let's do the README", [])).toBe(true)
  expect(isNewTask('otra cosa: los tests', [])).toBe(true)
  expect(isNewTask('nueva tarea', [])).toBe(true)
  expect(isNewTask('fix #42', ['look at #41'])).toBe(true)
  expect(isNewTask('fix #41', ['look at #41'])).toBe(false)
  expect(isNewTask('and also the footer', ['fix the header'])).toBe(false)
  expect(isNewTask('refactor database migration scripts today', ['polish landing page hero animation'])).toBe(true)
  expect(isNewTask('refactor database migration scripts today', [])).toBe(false)
})

test('isNewTask: in-task follow-ups are not new tasks', async () => {
  const r = ['fix the header layout please']
  for (const x of ['el siguiente paso es arreglar el header', 'arregla lo que sigue fallando', 'use #333 for the border', 'do #2 first', 'this is unrelated to the cache but fine'])
    expect(isNewTask(x, r)).toBe(false)
  expect(isNewTask('another thing: the footer', r)).toBe(true)
  expect(isNewTask('what’s next?', [])).toBe(true)
  expect(isNewTask('now let’s do the docs', [])).toBe(true)
  expect(isNewTask('fix #41', ['look at #42'])).toBe(true)
  expect(isNewTask('fix #41', ['look at the header'])).toBe(false)
  expect(isNewTask('qué sigue?', [])).toBe(true)
})

test('observeTool: a failing test run clears testsPassed', async () => {
  const f = observeTool(observeTool(emptyFacts(), bash('npm test')), bash('npm test', true))
  expect(f.testsPassed).toBe(false)
  expect(isTaskDone(f)).toBe(false)
})

const base = { mode: 'auto' as const, ctx: 200000, soft: 150000, hard: 300000, at: 'turn-end' as const, taskDone: false, newTask: false, declinedThisTask: false, declinedHard: false }
const d = (o: object) => guardDecision({ ...base, ...o })

test('guardDecision', async () => {
  expect(d({ ctx: 140000, taskDone: true, newTask: true })).toBe('none')
  expect(d({ at: 'prompt', newTask: true })).toBe('compact-before-prompt')
  expect(d({ taskDone: true })).toBe('compact-at-turn-end')
  expect(d({ mode: 'ask', taskDone: true })).toBe('ask')
  expect(d({ mode: 'ask', taskDone: true, declinedThisTask: true })).toBe('none')
  expect(d({ ctx: 310000 })).toBe('compact-at-turn-end')
  expect(d({ mode: 'ask', ctx: 310000, declinedThisTask: true })).toBe('ask')
  expect(d({ mode: 'ask', ctx: 310000, declinedThisTask: true, declinedHard: true })).toBe('none')
  expect(d({ mode: 'ask', at: 'prompt', newTask: true })).toBe('none')
  expect(d({ mode: 'off', ctx: 310000, taskDone: true, newTask: true })).toBe('none')
  expect(d({ ctx: 150000, taskDone: true })).toBe('compact-at-turn-end')
  expect(d({ soft: 1000000, hard: 1000000, ctx: 1000000 })).toBe('compact-at-turn-end')
  expect(d({ at: 'prompt', ctx: 310000 })).toBe('none')
})

const gainBase = { mode: 'auto', soft: 150_000, hard: 300_000, at: 'turn-end', taskDone: true, newTask: false, declinedThisTask: false, declinedHard: false } as const

// Each pair is one token under and one at the point where the compaction pays for itself.
test('guardDecision: a safe moment compacts once the compaction pays for itself', async () => {
  const at = (o: object) => guardDecision({ ...gainBase, ...o } as never)
  // after a compaction: the measured floor and the growth per step since
  expect(at({ ctx: 260_203, floor: 130_000, growth: 2_600 })).toBe('none')
  expect(at({ ctx: 260_204, floor: 130_000, growth: 2_600 })).toBe('compact-at-turn-end')
  expect(at({ ctx: 238_615, floor: 115_000, growth: 2_600 })).toBe('none')
  expect(at({ ctx: 238_616, floor: 115_000, growth: 2_600 })).toBe('compact-at-turn-end')
  // the less it keeps after compacting, the sooner it pays
  expect(at({ ctx: 155_544, floor: 60_000, growth: 2_600 })).toBe('none')
  expect(at({ ctx: 155_545, floor: 60_000, growth: 2_600 })).toBe('compact-at-turn-end')
  // the slower it grows, the sooner it pays
  expect(at({ ctx: 210_126, floor: 130_000, growth: 1_000 })).toBe('none')
  expect(at({ ctx: 210_127, floor: 130_000, growth: 1_000 })).toBe('compact-at-turn-end')
  // before the first one: the start load plus a summary, and the default growth
  expect(at({ ctx: 249_401, startCtx: 89_000 })).toBe('none')
  expect(at({ ctx: 249_402, startCtx: 89_000 })).toBe('compact-at-turn-end')
  expect(at({ ctx: 249_402, startCtx: 89_000, at: 'prompt', newTask: true })).toBe('compact-before-prompt')
  expect(at({ ctx: 249_401, startCtx: 89_000, at: 'prompt', newTask: true })).toBe('none')
})

test('guardDecision: the computed threshold never fires below the soft limit', async () => {
  // the formula alone would compact from 120,376
  expect(guardDecision({ ...gainBase, ctx: 149_999, floor: 45_000, growth: 2_000 } as never)).toBe('none')
  expect(guardDecision({ ...gainBase, ctx: 150_000, floor: 45_000, growth: 2_000 } as never)).toBe('compact-at-turn-end')
})

test('guardDecision: ask mode uses the same threshold', async () => {
  expect(guardDecision({ ...gainBase, mode: 'ask', ctx: 260_203, floor: 130_000, growth: 2_600 } as never)).toBe('none')
  expect(guardDecision({ ...gainBase, mode: 'ask', ctx: 260_204, floor: 130_000, growth: 2_600 } as never)).toBe('ask')
})

test('growthPerStep: a default until five steps, then the measured growth within its bounds', async () => {
  expect(growthPerStep(300_000, 130_000, 4)).toBe(2_000)
  expect(growthPerStep(156_000, 130_000, 10)).toBe(2_600)
  expect(growthPerStep(131_000, 130_000, 10)).toBe(500)
  expect(growthPerStep(330_000, 130_000, 10)).toBe(10_000)
  expect(growthPerStep(100_000, 130_000, 10)).toBe(500) // the context fell below the segment's first step
})

test('guardDecision: at the hard limit an estimate never blocks; only a context that cannot shrink is skipped', async () => {
  const b = { ...gainBase, taskDone: false }
  expect(guardDecision({ ...b, ctx: 300_000, startCtx: 215_000 })).toBe('compact-at-turn-end')
  expect(guardDecision({ ...b, ctx: 300_000, floor: 215_000 })).toBe('compact-at-turn-end')
  expect(guardDecision({ ...b, ctx: 309_999, floor: 290_000 })).toBe('none')
  expect(guardDecision({ ...b, ctx: 310_000, floor: 290_000 })).toBe('compact-at-turn-end')
  expect(guardDecision({ ...b, mode: 'ask', ctx: 300_000, startCtx: 215_000 })).toBe('ask')
})
