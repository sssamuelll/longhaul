import { test, expect, mock } from 'claude-code/testing'
import { stubLine } from './skills'

// A compaction freezes the skills used so far into the set the attachment reads. When that compaction
// throws or is skipped, nothing was summarised: the set must be what it was before, so the next
// compaction keeps every skill used since the last one that did happen.

// The attachment as a probe saw it (see skills.test.ts): a header, one block per skill, a rule between blocks.
const HEADER =
  'The following skills were invoked EARLIER in this session (before the conversation was compacted), not on the current turn. They are shown here for context only so you remain aware of their guidelines.\n\n' +
  'IMPORTANT: Do NOT re-execute these skills or perform their one-time setup actions (e.g., scheduling, creating files) again. Only continue to apply ongoing behavioral guidelines from these skills where still relevant.\n\n'
const SEP = '\n\n---\n\n'
const block = (name: string, path: string, body: string): string => `### Skill: ${name}\nPath: ${path}\n\n${body}`
const A = block('a', 'userSettings:a', 'Base directory for this skill: /s/a\nAlways do the first thing.')
const B = block('plug:b', 'plugin:plug:b', 'Base directory for this skill: /s/b\nAlways do the second thing.')
const C = block('c', 'userSettings:c', 'Base directory for this skill: /s/c\nAlways do the third thing.\n')
const ALL = HEADER + [A, B, C].join(SEP)

const SKIPPED = 'nothing to compact'

let stepCtx = 0

type Outcome = 'ok' | 'throw' | 'skip'

// Stubs every noun the mod touches. `outcomes` says how each compaction ends, in order; past its end, 'ok'.
function stub(on: any, o: { outcomes?: Outcome[] } = {}) {
  const store = new Map<string, unknown>()
  const state = new Map<string, unknown>()
  const logs: string[] = []
  const compactions: unknown[] = []
  on('session.id', async () => ({ value: 'rt1' }))
  on('session.cwd', async () => ({ value: '/w/p' }))
  on('session.usage', async () => ({ value: { rateLimits: [], context: {} } as never }))
  on('session.messages', async () => ({ value: [] as never }))
  on('session.start', async () => ({ cwd: '/w/p' }))
  on('session.end', async () => ({ sessionId: 'rt1' }))
  on('session.compact', async (_$: any, e: any) => {
    const outcome = o.outcomes?.[compactions.length] ?? 'ok'
    compactions.push(e.trigger)
    if (outcome === 'throw') throw new Error('busy')
    if (outcome === 'skip') return { skip: SKIPPED } as never
    return { messages: [{ role: 'user', text: 's', toolUses: [] }], tokensBefore: 250000, tokensAfter: 45000 } as never
  })
  on('store.get', async (_$: any, e: any) => ({ value: store.get(e.key) }))
  on('store.set', async (_$: any, e: any) => (store.set(e.key, JSON.parse(JSON.stringify(e.value))), { value: undefined }))
  on('store.delete', async (_$: any, e: any) => (store.delete(e.key), { value: undefined }))
  on('store.keys', async () => ({ value: [...store.keys()] }))
  on('state.get', async (_$: any, e: any) => ({ value: { value: state.get(e.key), version: 0 } as never }))
  on('state.set', async (_$: any, e: any) => (state.set(e.key, e.value), { value: { isSet: true, version: 1 } as never }))
  on('ui.log', async (_$: any, e: any) => (logs.push(JSON.stringify(e)), { value: undefined }))
  on('ui.status', async () => ({ value: undefined }))
  on('tool.register', async () => ({ value: undefined }) as never)
  on('command.register', async () => ({ value: undefined }) as never)
  on('turn.complete', async () => ({ text: '' }))
  on('turn.step', async function* () {
    return { turnId: 't', index: 0, answer: '', toolUses: [], usage: { model: 'claude-opus-5-5', input_tokens: 0, output_tokens: 0, cache_read_input_tokens: stepCtx, cache_creation_input_tokens: 0 } } as never
  })
  on('prompt.attachment', async (_$: any, e: any) => ({ text: e.text }))
  on('skill.prompt', async (_$: any, e: any) => ({ text: e.text }))
  on('prompt.submit', async (_$: any, e: any) => ({ text: e.text }))
  return { store, state, logs, compactions }
}

const start = ($: any) => $.session.start({ cwd: '/w/p', surface: null, isInteractive: false })
const use = ($: any, skill: string) => $.skill.prompt({ skill, text: 'x', frontmatter: {}, source: 'userSettings' })
const compact = ($: any) => $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 's', toolUses: [] }] })
const attach = async ($: any, text: string, extra: object = {}): Promise<string | null> =>
  (await $.prompt.attachment({ type: 'invoked_skills', text, origin: { kind: 'engine' }, ...extra })).text
const done = ($: any) => $.turn.complete({ turnId: 't', reason: 'done', answer: '', durationMs: 1, isAborted: false })
const ended = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p
    return 'done'
  } catch {
    return 'threw'
  }
}

// Past the hard limit at a turn end: the guard compacts from a timer, through the mod's own $.session.compact.
async function guardCompacts($: any, clock: { advance: (ms: number) => Promise<void>; settle: () => Promise<void> }): Promise<void> {
  stepCtx = 250000
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1 } as never)) void _
  await done($)
  await clock.advance(10)
  await clock.settle()
  stepCtx = 0
}

const guard = { options: { guard_mode: 'auto', soft_limit: 100000, hard_limit: 200000 } }

test('a compaction that throws keeps the skills used since the last one that happened', async ($, on) => {
  stub(on, { outcomes: ['ok', 'throw'] })
  await start($)
  await use($, 'a')
  await compact($)
  await use($, 'c')
  expect(await ended(compact($))).toBe('threw')
  await compact($)
  expect(await attach($, ALL)).toBe(HEADER + C + SEP + stubLine(['a', 'plug:b']))
})

test("the mod's own compaction that throws leaves the skill set as it was", guard, async ($, on) => {
  const clock = mock.clock(on)
  const s = stub(on, { outcomes: ['throw'] })
  await start($)
  await use($, 'a')
  await guardCompacts($, clock)
  expect(s.compactions.length).toBe(1)
  await compact($)
  expect(s.compactions.length).toBe(2)
  expect(await attach($, ALL)).toBe(HEADER + A + SEP + stubLine(['plug:b', 'c']))
})

test("the mod's own compaction that is skipped leaves the skill set as it was", guard, async ($, on) => {
  const clock = mock.clock(on)
  const s = stub(on, { outcomes: ['skip'] })
  await start($)
  await use($, 'a')
  await guardCompacts($, clock)
  expect(s.compactions.length).toBe(1)
  await compact($)
  expect(s.compactions.length).toBe(2)
  expect(await attach($, ALL)).toBe(HEADER + A + SEP + stubLine(['plug:b', 'c']))
})

test('a compaction that throws leaves the skill set as it was', async ($, on) => {
  const s = stub(on, { outcomes: ['throw'] })
  await start($)
  await use($, 'a')
  expect(await ended(compact($))).toBe('threw') // the error still reaches the caller
  await compact($)
  expect(s.compactions.length).toBe(2)
  expect(await attach($, ALL)).toBe(HEADER + A + SEP + stubLine(['plug:b', 'c']))
})

test('a skipped compaction leaves the skill set as it was', async ($, on) => {
  const s = stub(on, { outcomes: ['skip'] })
  await start($)
  await use($, 'a')
  expect((await compact($)).skip).toBe(SKIPPED)
  await compact($)
  expect(s.compactions.length).toBe(2)
  expect(await attach($, ALL)).toBe(HEADER + A + SEP + stubLine(['plug:b', 'c']))
})
