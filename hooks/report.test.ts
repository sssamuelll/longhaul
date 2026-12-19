import { test, expect } from 'claude-code/testing'
import { measuredShares, ELSEWHERE, buildReport, renderText } from './report'
import { newRecord, type SessionRecord, type Decision } from './ledger'
import { PRICES_AS_OF } from './prices'
import type { ReportData } from './report'

const DAY = 86_400_000
const sug = [
  { key: 'blender', name: 'blender', tools: 10, why: 'was not called in the last 21 days', command: '/longhaul mcp blender off' },
  { key: 'claude_ai_Higgsfield', name: 'claude.ai Higgsfield', tools: 170, why: 'was called only in media in the last 21 days', command: '/longhaul mcp claude.ai Higgsfield only media' },
  { key: 'kicad', name: 'kicad', why: 'was not called in the last 21 days', command: '/longhaul mcp kicad off' },
]
const fix = (d: ReportData) => d.sections.find((s) => s.title === 'Fix first')!.lines.map((l) => l.text)
const resets = new Date(2026, 9, 23, 4, 0).getTime()
const mk = (id: string, o: Partial<SessionRecord> = {}): SessionRecord => ({
  ...newRecord(id, 'proj', new Date(2026, 9, 19, 14, 5).getTime()),
  ...o,
})
const dec = (outcome: Decision['outcome'], ruleIds = ['en.search']): Decision => ({
  at: 1, verdict: 'sonnet', ruleIds, mode: 'auto', outcome, subFiles: [], turnsSince: 3,
})
const big = mk('a', {
  steps: 40, peakCtx: 310_000,
  cost: { input: 0.1, write: 2.0, read: 6.3, output: 1.6 },
  byBucket: { lt100k: 1, '100to200k': 2, '200to400k': 5, gt400k: 2 },
  compactions: { auto: 1, manual: 0, plugin: 1 },
  rate: [[resets - 3 * DAY, 30, 1], [resets - 2 * DAY, 36, 10]],
  weekResetsAt: new Date(resets).toISOString(),
  decisions: [dec('redone'), dec('redone'), dec('accepted'), dec('pending')],
  mcpCalls: { github: 2 },
})
const now = resets - DAY

test('measured share splits overlapping increases by cost', async () => {
  const a = mk('A', { rate: [[10, 36, 0], [20, 38, 3]] })
  const b = mk('B', { rate: [[10, 36, 0], [20, 38, 1]] })
  const m = measuredShares([a, b])
  expect(m.A.percent).toBe(1.5)
  expect(m.B.percent).toBe(0.5)
  expect(m.A.points).toBe(2)
})

test('single session, ignoring a reset drop', async () => {
  const s = mk('S', { rate: [[1, 30, 0], [2, 33, 2]] })
  expect(measuredShares([s]).S).toEqual({ points: 3, percent: 3 })
  const r = mk('R', { rate: [[1, 30, 0], [2, 5, 2], [3, 6, 3]] })
  expect(measuredShares([r]).R.percent).toBe(1)
})

test("a rise with no cost growth goes to the elsewhere bucket", async () => {
  const a = mk('A', { rate: [[1, 10, 5]] })
  const b = mk('B', { rate: [[2, 12, 0]] })
  const m = measuredShares([a, b])
  expect(m.B).toBeUndefined()
  expect(m[ELSEWHERE].percent).toBe(2)
})

test('buildReport shares fold input into new context', async () => {
  const d = buildReport([big], now, [])
  expect(d.where).toEqual({ read: 63, newContext: 21, output: 16 })
})

const text = renderText(buildReport([big], now, sug.slice(0, 1), { guardMode: 'off', softLimit: 150_000 }))

test('Fix first prints the command for each suggestion', async () => {
  expect(fix(buildReport([mk('f')], now, sug.slice(0, 1)))).toEqual(['MCP server blender (10 tools) was not called in the last 21 days: /longhaul mcp blender off'])
  expect(fix(buildReport([mk('f')], now, sug.slice(2)))).toEqual(['MCP server kicad was not called in the last 21 days: /longhaul mcp kicad off'])
  expect(fix(buildReport([], now, sug))).toEqual(['Nothing to fix this week.'])
})

test('renderText headings in order, estimates marked, footer', async () => {
  const heads = ['This week', 'Where it went', 'Why', 'Biggest sessions', 'Sonnet handoffs', 'Compactions', 'Fix first']
  const at = heads.map((h) => text.split('\n').indexOf(h))
  expect(at.every((i) => i >= 0)).toBe(true)
  expect([...at].sort((x, y) => x - y)).toEqual(at)
  const lines = text.split('\n')
  const bullets = lines.slice(at[1], at[4]).filter((l) => l.startsWith('- '))
  expect(bullets.length).toBeGreaterThan(5)
  expect(bullets.every((l) => l.endsWith('(est.)'))).toBe(true)
  expect(text).toContain(PRICES_AS_OF)
  expect(text).toContain('by context size, main session'.replace('by', 'Cost by'))
})

test('sessions are labelled project, weekday and time', async () => {
  expect(text).toContain('proj · Mon 14:05')
  expect(text).toContain('measured: 6.0% of the week, from 6 points')
})

test('fix first ranks what applies', async () => {
  const fix = text.slice(text.indexOf('Fix first'))
  expect(fix).toContain('Turn the context guard on')
  expect(fix).toContain('en.search was redone in 2 of 3')
  expect(fix).toContain('/longhaul mcp blender off')
  expect(fix.indexOf('guard')).toBeLessThan(fix.indexOf('blender'))
  const none = renderText(buildReport([big], now, [], { guardMode: 'auto', softLimit: 150_000 }))
  expect(none).toContain('en.search')
  const clean = renderText(buildReport([mk('c')], now, []))
  expect(clean).toContain('Nothing to fix this week.')
})

test('report without rate points', async () => {
  const t = renderText(buildReport([mk('x', { steps: 3, cost: { input: 1, write: 0, read: 0, output: 0 } })], now, []))
  expect(t).toContain('Weekly figures need a Pro or Max plan.')
  for (const h of ['Where it went', 'Why', 'Biggest sessions', 'Sonnet handoffs', 'Compactions', 'Fix first']) expect(t).toContain(h)
})

test('records outside the week are excluded', async () => {
  const old = mk('old', { startedAt: resets - 20 * DAY, cost: { input: 50, write: 0, read: 0, output: 0 } })
  const t = renderText(buildReport([big, old], now, []))
  expect(t).toContain('across 1 session')
})

function stub(on: any) {
  const store = new Map<string, unknown>([['session:a', { ...big, startedAt: Date.now(), rate: [], weekResetsAt: undefined }]])
  on('store.keys', async () => ({ value: [...store.keys()] }))
  on('store.get', async (_$: any, e: any) => ({ value: store.get(e.key) }))
  on('store.delete', async (_$: any, e: any) => (store.delete(e.key), { value: undefined }))
  on('clock.now', async () => ({ value: Date.now() }))
  on('ui.log', async () => ({ value: undefined }))
  on('command.register', async () => ({ value: undefined }))
}

test('/longhaul prints the text report when it gets no argument', async ($, on) => {
  stub(on)
  for (const args of ['', '   ']) {
    const r = await $.command.run({ command: 'longhaul', args })
    expect(r.text).toContain('Biggest sessions')
    expect(r.text).not.toContain('report.html')
  }
})

test('dollar figure and footer say API equivalent', async () => {
  expect(text).toContain('About $10.00 at API prices across 1 session (an equivalent, not a bill) (est.)')
  expect(text).toContain(`Prices as of ${PRICES_AS_OF}, at public API prices.`)
})

test('a stale reset moves forward a whole week and old points do not count', async () => {
  const stale = resets - 9 * DAY // 2 days before `now2`
  const now2 = stale + 2 * DAY
  const r = mk('s', {
    startedAt: stale - 6 * DAY,
    weekResetsAt: new Date(stale).toISOString(),
    rate: [[stale - 3 * DAY, 80, 1]],
    cost: { input: 1, write: 0, read: 0, output: 0 },
  })
  const t = renderText(buildReport([r], now2, []))
  expect(t).toContain('Weekly figures need a Pro or Max plan.')
  expect(t).not.toContain('Used 80%')
  const fresh = mk('f', { startedAt: now2 - DAY, weekResetsAt: new Date(stale).toISOString(), rate: [[now2 - DAY, 12, 1]] })
  const t2 = renderText(buildReport([r, fresh], now2, []))
  expect(t2).toContain('Used 12% of the weekly limit, resets ')
  expect(t2).toContain('across 1 session')
})

test('an unexplained rise shows as its own line in Biggest sessions', async () => {
  const a = mk('A', { rate: [[resets - 3 * DAY, 10, 5]], weekResetsAt: new Date(resets).toISOString() })
  const b = mk('B', { rate: [[resets - 2 * DAY, 12, 0]], weekResetsAt: new Date(resets).toISOString() })
  const out = renderText(buildReport([a, b], now, []))
  expect(out).toContain('elsewhere or between sessions: 2.0% of the week, from 2 points')
  expect(renderText(buildReport([big], now, []))).not.toContain('elsewhere or between sessions')
})

test('measured figures use only meter readings inside the week', async () => {
  const old = mk('O', { rate: [[resets - 20 * DAY, 80, 0], [resets - 19 * DAY, 90, 5], [resets - 3 * DAY, 30, 6], [resets - 2 * DAY, 36, 16]], weekResetsAt: new Date(resets).toISOString() })
  const out = renderText(buildReport([old], now, []))
  expect(out).toContain('measured: 6.0% of the week, from 6 points')
  expect(out).toContain('Used 36% of the weekly limit')
})

test('the headline is the latest reading when the meter drops inside the week', async () => {
  // the account's meter can fall back mid-week while resetsAt stays the same (100 → 2, then 59 → 10)
  const at = (d: number) => resets - d * DAY
  const a = mk('A', { rate: [[at(4), 100, 1], [at(3.5), 2, 2]], weekResetsAt: new Date(resets).toISOString() })
  const b = mk('B', { rate: [[at(3), 59, 3], [at(2), 10, 4]], weekResetsAt: new Date(resets).toISOString() })
  const out = renderText(buildReport([b, a], now, []))
  expect(out).toContain('Used 10% of the weekly limit')
})

test('a fresh install, with no records, does not suggest MCP commands', async () => {
  const out = renderText(buildReport([], now, sug))
  expect(out).not.toContain('/longhaul mcp')
})

test('Compactions section: counts by reason, medians, hard-limit sessions; empty message', async () => {
  const e = (reason: any, before?: number, after?: number) => ({ at: 1, trigger: 'plugin' as const, reason, ...(before ? { before } : {}), ...(after ? { after } : {}) })
  const a = mk('a', { compactionLog: [e('task-done', 300_000, 40_000), e('hard-limit', 500_000, 60_000), e('auto')], rate: [[resets - 2 * DAY, 30, 1]], weekResetsAt: new Date(resets).toISOString() })
  const b = mk('b', { compactionLog: [e('task-done', 100_000, 20_000)], rate: [[resets - 2 * DAY, 31, 2]], weekResetsAt: new Date(resets).toISOString() })
  const t = renderText(buildReport([a, b], now, []))
  const sec = t.slice(t.indexOf('Compactions'), t.indexOf('Fix first'))
  expect(sec).toContain('4 compactions: 2 task finished, 1 hard limit, 1 Claude Code auto-compact.')
  expect(sec).toContain("Typically 300k down to 40k (Claude Code's figure, the summary only).") // records from before landings were measured
  expect(sec).toContain('1 session reached the hard limit.')
  expect(renderText(buildReport([mk('c')], now, []))).toContain('No compactions this week.')
})

test('Compactions section: a measured landing replaces the summary size, and only measured entries count', async () => {
  const at = { rate: [[resets - 2 * DAY, 30, 1]] as SessionRecord['rate'], weekResetsAt: new Date(resets).toISOString() }
  const e = (before: number, after: number, landed?: number) => ({ at: 1, trigger: 'plugin' as const, reason: 'task-done' as const, before, after, ...(landed ? { landed } : {}) })
  const a = mk('a', { ...at, compactionLog: [e(300_000, 45_000, 118_000), e(500_000, 60_000)] })
  const sec = renderText(buildReport([a], now, []))
  expect(sec).toContain('Typically 300k down to 118k.')
  expect(sec).not.toContain("Claude Code's figure")
})

test('Compactions section: the skills left out after compacting, after the typical size', async () => {
  const at = { rate: [[resets - 2 * DAY, 30, 1]] as SessionRecord['rate'], weekResetsAt: new Date(resets).toISOString() }
  const log = [{ at: 1, trigger: 'plugin' as const, reason: 'task-done' as const, before: 300_000, after: 45_000, landed: 118_000 }]
  const a = mk('a', { ...at, compactionLog: log, trims: { count: 5, skills: 30, tokens: 70_000, reopened: 1 } })
  const b = mk('b', { ...at, compactionLog: log, trims: { count: 4, skills: 11, tokens: 26_400, reopened: 2 } })
  const t = renderText(buildReport([a, b], now, []))
  const line = 'Skills left out after compacting: 41, about 96k tokens; 3 opened again.'
  expect(t).toContain(line)
  expect(t.indexOf(line)).toBeGreaterThan(t.indexOf('Typically 300k down to 118k.'))
  expect(renderText(buildReport([mk('c', { ...at, compactionLog: log })], now, []))).not.toContain('Skills left out')
})
