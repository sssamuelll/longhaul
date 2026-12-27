import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../index.mjs', import.meta.url))
const id = '11111111-2222-4333-8444-555555555555'
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'longhaul-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const dir = join(home, 'sessions', '2026', '12', '27')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'rollout-2026-12-27T12-30-02-' + id + '.jsonl')
  const rows = (...events) => appendFileSync(file, events.map(e => JSON.stringify({ timestamp: new Date().toISOString(), ...e }) + '\n').join(''))
  rows({ type: 'session_meta', payload: { id, cwd: '/work/board', source: 'cli' } })
  function run(args = [], input = '') {
    return spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, CODEX_HOME: home, CODEX_THREAD_ID: id }, input, timeout: 8000 })
  }
  function hook(name, args = {}) {
    const input = { hook_event_name: name, session_id: id, transcript_path: file, cwd: '/work/board', turn_id: 't1', ...args }
    const result = run(['hook'], JSON.stringify(input))
    assert.equal(result.status, 0, result.stderr)
    return JSON.parse(result.stdout || '{}')
  }
  function settings(value) {
    mkdirSync(join(home, 'longhaul'), { recursive: true })
    writeFileSync(join(home, 'longhaul', 'settings.json'), JSON.stringify(value))
  }
  return { home, file, rows, run, hook, settings }
}
const event = (type, fields = {}) => ({ type: 'event_msg', payload: { type, ...fields } })
const item = (type, fields) => event('item_completed', { item: { type, ...fields } })
const usage = (input_tokens, cached_input_tokens = 0, output_tokens = 100) => ({ input_tokens, cached_input_tokens, output_tokens })
const count = (input, cached = 0, total = input, rate_limits = null) => event('token_count', {
  info: { last_token_usage: usage(input, cached), total_token_usage: usage(total), model_context_window: 258400 },
  rate_limits
})

export { fixture, id, event, item, count, usage, test, assert }
