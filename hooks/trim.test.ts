import { test, expect, mock } from 'claude-code/testing'
import { stubLine } from './skills'
import { CHARS_PER_TOKEN } from './session'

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

let stepCtx = 0

// Stubs every noun the mod touches. `messages` is how long the conversation is at session.start: 0 is a fresh session.
function stub(on: any, o: { messages?: number } = {}) {
  const store = new Map<string, unknown>()
  const state = new Map<string, unknown>()
  const logs: string[] = []
  const compactions: unknown[] = []
  on('session.id', async () => ({ value: 'tr1' }))
  on('session.cwd', async () => ({ value: '/w/p' }))
  on('session.usage', async () => ({ value: { rateLimits: [], context: {} } as never }))
  on('session.messages', async () => ({ value: Array.from({ length: o.messages ?? 0 }, () => ({ role: 'user', text: 'm', toolUses: [] })) as never }))
  on('session.start', async () => ({ cwd: '/w/p' }))
  on('session.end', async () => ({ sessionId: 'tr1' }))
  on('session.compact', async (_$: any, e: any) => (compactions.push(e.trigger), { messages: [{ role: 'user', text: 's', toolUses: [] }], tokensBefore: 250000, tokensAfter: 45000 }) as never)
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
  return { store, state, logs, compactions }
}

const start = ($: any) => $.session.start({ cwd: '/w/p', surface: null, isInteractive: false })
const use = ($: any, skill: string) => $.skill.prompt({ skill, text: 'x', frontmatter: {}, source: 'userSettings' })
const compact = ($: any) => $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 's', toolUses: [] }] })
const attach = async ($: any, text: string, extra: object = {}): Promise<string | null> =>
  (await $.prompt.attachment({ type: 'invoked_skills', text, origin: { kind: 'engine' }, ...extra })).text
const done = ($: any) => $.turn.complete({ turnId: 't', reason: 'done', answer: '', durationMs: 1, isAborted: false })
const trimsOf = (s: { store: Map<string, unknown> }): unknown => (s.store.get('session:tr1') as { trims?: unknown }).trims

test('a skill used before the first compaction is trimmed at the second', async ($, on) => {
  stub(on)
  await start($)
  await use($, 'a')
  await compact($)
  expect(await attach($, HEADER + A)).toBe(HEADER + A)
  await use($, 'c')
  await compact($)
  expect(await attach($, ALL)).toBe(HEADER + C + SEP + stubLine(['a', 'plug:b']))
})

test('keep_skills keeps a skill never used', { options: { keep_skills: 'plug:*' } }, async ($, on) => {
  stub(on)
  await start($)
  await use($, 'c')
  await compact($)
  expect(await attach($, ALL)).toBe(HEADER + B + SEP + C + SEP + stubLine(['a']))
})

test('trim_mode off passes every attachment through and counts nothing', { options: { trim_mode: 'off' } }, async ($, on) => {
  const s = stub(on)
  await start($)
  await use($, 'c')
  await compact($)
  expect(await attach($, ALL)).toBe(ALL)
  await done($)
  expect(trimsOf(s)).toEqual({ count: 0, skills: 0, tokens: 0, reopened: 0 })
})

test("a subagent's attachment passes through", async ($, on) => {
  stub(on)
  await start($)
  await use($, 'c')
  await compact($)
  expect(await attach($, ALL, { agentId: 'a1' })).toBe(ALL)
})

test('the first compaction after a resume passes through', async ($, on) => {
  stub(on, { messages: 3 })
  await start($)
  await compact($)
  expect(await attach($, ALL)).toBe(ALL) // what was used before the resume is not known
  await compact($)
  expect(await attach($, ALL)).toBe(HEADER + SEP + stubLine(['a', 'plug:b', 'c']))
})

test('unparsed text passes through and logs one debug line per session', async ($, on) => {
  const s = stub(on)
  await start($)
  await compact($)
  expect(await attach($, 'hello')).toBe('hello')
  expect(await attach($, 'hello again')).toBe('hello again')
  const notes = s.logs.filter((l) => l.includes('could not read the skills attachment'))
  expect(notes.length).toBe(1)
  expect(notes[0]).toContain('debug')
})

test('a second attachment for the same compaction uses the same keep set', async ($, on) => {
  stub(on)
  await start($)
  await use($, 'a')
  await compact($)
  const want = HEADER + A + SEP + stubLine(['plug:b', 'c'])
  expect(await attach($, ALL)).toBe(want)
  expect(await attach($, ALL)).toBe(want) // a retried request
})

test("the mod's own compaction freezes the set too", { options: { guard_mode: 'auto', soft_limit: 100000, hard_limit: 200000 } }, async ($, on) => {
  const clock = mock.clock(on)
  const s = stub(on)
  await start($)
  await use($, 'a')
  stepCtx = 250000
  for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'claude-opus-5-5', messageCount: 1 } as never)) void _
  await done($) // past the hard limit: the guard compacts from a timer
  await clock.advance(10)
  await clock.settle()
  expect(s.compactions.length).toBe(1)
  expect(await attach($, ALL)).toBe(HEADER + A + SEP + stubLine(['plug:b', 'c']))
})

test('a trimmed skill opened again counts as a re-open, once', async ($, on) => {
  const s = stub(on)
  await start($)
  await use($, 'a')
  await compact($)
  await compact($) // nothing used since: a is left out now
  expect(await attach($, HEADER + [A, B].join(SEP))).toBe(HEADER + SEP + stubLine(['a', 'plug:b']))
  await use($, 'a')
  await use($, 'a')
  await done($)
  expect(trimsOf(s)).toEqual({ count: 1, skills: 2, tokens: Math.round((A.length + B.length) / CHARS_PER_TOKEN), reopened: 1 })
})

test('/clear starts tracking afresh', async ($, on) => {
  stub(on)
  await start($)
  await use($, 'a')
  await $.session.end({ reason: 'clear', sessionId: 'tr1', resume: false })
  await compact($)
  expect(await attach($, HEADER + A)).toBe(HEADER + SEP + stubLine(['a']))
})
