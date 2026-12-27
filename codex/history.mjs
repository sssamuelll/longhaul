import { emptyFacts, growthPerStep, guardDecision, isTaskDone, observeTool } from '../hooks/guard.ts'
import { classify } from '../hooks/classifier.ts'
import { DEFAULT_RULES } from '../hooks/rules.ts'
import { startup } from './health.mjs'
import { identifier, limits, pos, project, week } from './settings.mjs'
import { readEvents, recentFiles, validFile } from './files.mjs'

const noTokens = () => ({ input: 0, cached: 0, output: 0 })
export function addTokens(sum, t) {
  sum.input += t.input
  sum.cached += t.cached
  sum.output += t.output
  return sum
}

const readTokens = u => ({
  input: pos(u?.input_tokens),
  cached: Math.min(pos(u?.cached_input_tokens), pos(u?.input_tokens)),
  output: pos(u?.output_tokens)
})
const signature = t => t ? [t.input_tokens, t.cached_input_tokens, t.output_tokens].join('/') : ''
const bump = (map, key) => {
  if (identifier(key) && (key in map || Object.keys(map).length < 128)) map[key] = (map[key] || 0) + 1
}

function commandText(command) {
  if (typeof command === 'string') return command.trim()
  if (!Array.isArray(command) || !command.every(s => typeof s === 'string')) return ''
  const flag = command.findIndex(s => /^-(?:command|l?c)$/i.test(s))
  return (flag < 0 ? command.join(' ') : command[flag + 1] || '').trim()
}

// Only trust the command that actually ran. Output, comments and quoted examples are not checks.
function observe(facts, item) {
  if (item.type === 'FileChange') return emptyFacts()
  const cmd = commandText(item.command)
  if (item.exit_code !== 0 || (item.status && item.status !== 'completed')) return emptyFacts()
  if (/[\n\r;&|<>]/.test(cmd)) return facts
  const head = cmd.match(/^(?:git\s+(?:-C\s+\S+\s+)?commit|gh\s+pr\s+(?:create|merge)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test(?::\S+)?|(?:npx\s+|uv\s+run\s+|python3?\s+-m\s+)?(?:pytest|vitest|jest)|(?:go|cargo)\s+test|claude\s+plugin\s+test|node\s+--test)(?=\s|$)/)?.[0]
  if (!head || /(?:^|\s)--(?:help|version|dry-run|list-tests|collect-only|no-run)\b/.test(cmd)) return facts
  if (head === 'node --test') return { ...facts, testsPassed: true }
  return observeTool(facts, { tool: 'Bash', input: { command: head } })
}

export function weeklyReading(limits, at = Date.now()) {
  if (!limits || (limits.limit_id && limits.limit_id !== 'codex')) return null
  for (const w of [limits.primary, limits.secondary, limits.primary_limit, limits.secondary_limit]) {
    if (w?.window_minutes !== 10080 || !Number.isFinite(w.used_percent) || w.used_percent < 0 || w.used_percent > 10000) continue
    const resetsAt = pos(w.resets_at) * 1000
    if (resetsAt > at && resetsAt <= at + week + 60000) return { percent: w.used_percent, resetsAt, at }
  }
  return null
}

export function readSession(file, id, { since = 0, max, onReading, withStartup = false } = {}) {
  if (!validFile(file, id)) return null
  const initial = withStartup ? startup() : null
  const summary = {
    worker: false, opportunities: 0, skillUse: { distinct: 0, reopened: 0 }, project: '?', steps: 0, tokens: noTokens(), mcp: {}, agents: {}, compactions: [], firstInput: null, partial: false
  }
  const state = {
    summary, id, context: 0, window: 0, turn: null, phase: null, facts: emptyFacts(), worker: false,
    recent: [], skills: new Set(), segmentSkills: new Set(), lastSkills: new Set(), floor: 0, start: 0, segment: 0, segmentSteps: 0, compacted: false
  }
  const seen = new Set()
  let countOnly, previousTotal, awaitingCount, meta = false, foreign = false, pending = null

  function step(usage, inRange) {
    const t = readTokens(usage)
    if (!t.input) return
    if (!state.start) state.start = t.input
    if (inRange) {
      if (!state.context && !state.compacted) summary.firstInput = t.input
      summary.steps++
      addTokens(summary.tokens, t)
    }
    if (pending) {
      pending.after = t.input
      state.floor = t.input
      pending = null
    }
    state.context = t.input
    if (!state.segmentSteps) state.segment = t.input
    state.segmentSteps++
  }

  function observeItem(item, inRange) {
    if (item?.type === 'UserMessage') {
      const text = Array.isArray(item.content)
        ? item.content.filter(c => c?.type === 'text' && typeof c.text === 'string').map(c => c.text).join(' ')
        : item.message
      if (typeof text === 'string') {
        state.recent = [...state.recent.slice(-2), text.slice(0, 4096)]
        if (inRange && text.length <= 12000 && classify(text, DEFAULT_RULES).verdict === 'sonnet') summary.opportunities++
      }
    } else if (item?.type === 'CommandExecution' || item?.type === 'FileChange') {
      state.facts = observe(state.facts, item)
      if (item.exit_code !== 0 || item.status === 'failed') return
      const cmd = commandText(item.command).replaceAll('\\','/').slice(0,4096)
      if (!/^(?:get-content|cat|type|head|sed|more)\s/i.test(cmd) || /[;|\x60\r\n&$<>]/.test(cmd)) return
      for (const match of cmd.matchAll(/(?:^|\/)(?:([a-z0-9._-]+)\/\d+\.[\d.]+\/)?skills\/([a-z0-9._-]+)\/SKILL\.md\b/gi)) {
        if (state.skills.size >= 128 || !identifier(match[2])) break
        const name = identifier(match[1]) ? match[1] + ':' + match[2] : match[2]
        if (inRange && state.skills.has(name) && !state.segmentSkills.has(name)) summary.skillUse.reopened++
        if (inRange && !state.skills.has(name)) summary.skillUse.distinct++
        state.skills.add(name)
        state.segmentSkills.add(name)
      }
    } else if (inRange && item?.type === 'McpToolCall') bump(summary.mcp, item.server)
    else if (inRange && item?.type === 'SubAgentActivity' && item.kind === 'started') bump(summary.agents, item.model)
  }

  const partial = readEvents(file, ({ type, payload: p, timestamp }) => {
    if (!state.start) initial?.observe(type, p)
    const at = Date.parse(timestamp)
    const inRange = !since || at >= since
    if (type === 'session_meta') {
      if (p.id !== id || meta) foreign = true
      meta = true
      summary.worker = state.worker = Boolean(p.source?.subagent || p.source === 'subagent')
      state.cwd = typeof p.cwd === 'string' ? p.cwd : ''
      summary.project = project(p.cwd)
    } else if (type === 'compacted') {
      pending = { before: state.context || null, after: null }
      if (inRange) summary.compactions.push(pending)
      state.context = 0
      state.segmentSteps = 0
      state.facts = emptyFacts()
      state.lastSkills = state.segmentSkills
      state.segmentSkills = new Set()
      state.compacted = true
    } else if (type === 'token_usage_record') {
      // Modern rollouts pair a response record with a token_count event. A fork can carry
      // both rows for a parent request. Consume the pair even when skipping that request.
      awaitingCount = signature(p.usage)
      const total = signature(p.thread_token_usage)
      if (total) previousTotal = total
      if (p.thread_id && p.thread_id !== id) return
      if (p.response_id && seen.has(p.response_id)) return
      if (p.response_id) seen.add(p.response_id)
      if (!total || total !== countOnly) step(p.usage, inRange)
      countOnly = null
    } else if (type === 'event_msg') {
      if (p.type === 'token_count') {
        const reading = weeklyReading(p.rate_limits, at)
        if (reading && onReading) onReading(reading)
        if (!p.info) return
        state.window = pos(p.info.model_context_window) || state.window
        const usage = p.info.last_token_usage
        const total = signature(p.info.total_token_usage)
        if (signature(usage) !== awaitingCount && (!total || total !== previousTotal)) {
          step(usage, inRange)
          countOnly = total
        }
        if (total) previousTotal = total
        awaitingCount = null
      } else if (p.type === 'task_started') {
        state.window = pos(p.model_context_window) || state.window
        state.turn = p.turn_id
        state.phase = 'started'
        state.facts = emptyFacts()
      } else if (p.type === 'task_complete' || p.type === 'turn_aborted') {
        state.phase = p.type === 'task_complete' && state.turn === p.turn_id ? 'complete' : 'aborted'
      } else if (p.type === 'item_completed') observeItem(p.item, inRange)
      else if (p.type === 'exec_command_end') observeItem({ ...p, type: 'CommandExecution' }, inRange)
      else if (p.type === 'patch_apply_end') observeItem({ type: 'FileChange' }, inRange)
      else if (p.type === 'user_message') observeItem({ ...p, type: 'UserMessage' }, inRange)
      else if (p.type === 'mcp_tool_call_end') observeItem({ type: 'McpToolCall', server: p.invocation?.server }, inRange)
    }
  }, max, () => initial !== null && !state.start)
  if (initial) summary.startup = initial.finish()
  summary.partial = partial || foreign || !meta
  if (!meta || foreign) summary.firstInput = null
  return state
}

export function currentSession(id = process.env.CODEX_THREAD_ID, file, options) {
  if (!id) return null
  try { return readSession(file ?? recentFiles(0, id)[0]?.file, id, options) } catch { return null }
}

export function status(state, config = {}, newTask = false) {
  const { soft, hard } = limits(state?.window, config)
  const context = state?.context || 0
  const guard = { soft, hard, reason: null, action: 'none' }
  if (state && !state.summary.partial && !state.worker && state.phase !== 'aborted') {
    guard.action = guardDecision({
      mode: config.guard_mode ?? 'auto', ctx: context, soft, hard, at: newTask ? 'prompt' : 'turn-end',
      taskDone: isTaskDone(state.facts), newTask, declinedThisTask: false, declinedHard: false,
      floor: state.floor, startCtx: state.start, growth: growthPerStep(context, state.segment, state.segmentSteps)
    })
    if (guard.action !== 'none') guard.reason = context >= hard ? 'hard-limit' : newTask ? 'new-task' : 'task-done'
  }
  return { context, window: state?.window || null, guard, partial: state?.summary.partial ?? true }
}

export function report({ since = Date.now() - week, onReading, withStartup = false } = {}) {
  const sessions = []
  const tokens = noTokens()
  let remaining = 256 * 1024 * 1024
  let skipped = 0
  const files = recentFiles(since)
  for (const {file, id, size} of files.slice(0, 512)) {
    if (remaining <= 0) break
    try {
      const s = readSession(file, id, { since, onReading, withStartup, max: remaining })?.summary
      if (!s) { skipped++; continue }
      if (!s.steps && !s.partial && !s.compactions.length && !Object.keys(s.mcp).length) continue
      sessions.push(s)
      addTokens(tokens, s.tokens)
    } catch { skipped++ }
    finally { remaining -= Math.min(size, 64 * 1024 * 1024) }
  }
  return { sessions: sessions.sort((a, b) => b.tokens.input - a.tokens.input), tokens,
    partial: Boolean(skipped || files.length > 512 || remaining <= 0 || sessions.some(s => s.partial)) }
}
