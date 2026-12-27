import { fixture, id, event, item, count, usage, test, assert } from './fixture.mjs'
import { appendFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

test('report pairs both usage formats, ignores duplicates and measures the first real step after a compact', t => {
  const { rows, run } = fixture(t)
  const record = { type: 'token_usage_record', payload: { response_id: 'resp1', usage: usage(244168, 243306) } }
  rows(event('task_started', { turn_id: 't1' }), record, record, count(244168, 243306), count(244168, 243306),
    item('McpToolCall', { server: 'files', tool: 'read', arguments: { secret: 'private_prompt' } }),
    item('ContextCompaction', {}), { type: 'compacted', payload: { message: 'private_summary' } },
    count(0, 0, 244168), count(29541, 0, 273709))
  const result = run(['report', '--json'])
  assert.equal(result.status, 0, result.stderr)
  const r = JSON.parse(result.stdout)
  assert.equal(r.sessions.length, 1)
  const s = r.sessions[0]
  assert.equal(s.project, 'board')
  assert.equal(s.steps, 2)
  assert.deepEqual(s.tokens, { input: 273709, cached: 243306, output: 200 })
  assert.equal(s.compactions.length, 1)
  assert.equal(s.compactions[0].before, 244168)
  assert.equal(s.compactions[0].after, 29541)
  assert.equal(s.mcp.files, 1)
  assert.doesNotMatch(result.stdout, /private_|11111111|\/work\//)
})

test('old token counts survive torn lines, missing fields and commands that try to fake a task boundary', t => {
  const { rows, file, run } = fixture(t)
  rows(event('task_started', { turn_id: 't1' }), count(42000, 54000), event('token_count', { info: null }),
    item('CommandExecution', { command: ['git','commit','-m','private_text'], exit_code: 1, status: 'failed' }),
    item('McpToolCall', { server: '__proto__' }))
  appendFileSync(file, '{bad\n{"timestamp":"unfinished')
  const result = run(['report','--json'])
  assert.equal(result.status, 0, result.stderr)
  const s = JSON.parse(result.stdout).sessions[0]
  assert.equal(s.tokens.input, 42000)
  assert.equal(s.tokens.cached, 42000)
  assert.equal(s.partial, true)
  assert.doesNotMatch(result.stdout, /private_text|__proto__/)
})

test('the reader ignores a transcript outside the Codex session tree', t => {
  const { home, file, run, hook } = fixture(t)
  const outside = join(home, 'rollout-unrelated-' + id + '.jsonl')
  writeFileSync(outside, JSON.stringify(count(252000)) + '\n')
  assert.equal(run(['report']).status, 0)
  assert.deepEqual(hook('SessionStart', { source: 'compact', transcript_path: outside }), {})
  assert.deepEqual(hook('SessionStart', { source: 'compact', transcript_path: file, session_id: '../outside' }), {})
})
