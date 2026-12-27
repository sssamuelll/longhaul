import { localDate, pace, shortDay } from '../hooks/budget.ts'
import { readEvents, recentFiles, validFile } from './files.mjs'
import { weeklyReading, currentSession, status } from './history.mjs'
import { label, limits, nativeLimits, pos, project, week } from './settings.mjs'

export const k = n => n >= 1000000 ? (n / 1000000).toFixed(1) + 'M' : n >= 1000 ? Math.round(n / 1000) + 'k' : String(n)
const percent = n => Math.round(n) + '%'
const text = (value, color) => ({ type: 'text', props: { color }, children: [value] })
const gauge = fraction => {
  const count = Math.max(0, Math.min(4, Math.round(4 * fraction)))
  return '━'.repeat(count) + '┄'.repeat(4 - count)
}

// A week can start in either slot. Never extrapolate this week's use from token counts.
export function budget(readings, now = Date.now(), live = null) {
  const latest = live ?? readings.filter(r => r.resetsAt > now && r.at <= now).sort((a,b) => b.at - a.at)[0]
  if (!latest || latest.resetsAt <= now) return null
  const midnight = new Date(now).setHours(0,0,0,0)
  const same = readings.filter(r => r.resetsAt === latest.resetsAt && r.at <= now && r.percent <= latest.percent)
  const before = same.filter(r => r.at < midnight).sort((a,b) => b.at - a.at)[0]
  const first = same.filter(r => r.at >= midnight).sort((a,b) => a.at - b.at)[0]
  const resetToday = latest.resetsAt - week >= midnight
  const base = resetToday ? 0 : (before ?? first)?.percent
  const p = pace({ ...latest, now, midnightPercent: base ?? latest.percent })
  return { ...p, today: base == null ? null : p.today, lowerBound: !resetToday && !before, at: latest.at }
}

export function budgetLine(p) {
  if (!p) return []
  const parts = ['week ' + percent(p.weekly)]
  if (p.today !== null) {
    parts.push('today ' + (p.lowerBound ? '≥' : '') + percent(p.today) + '/' + percent(p.allowance))
  }
  if (p.runsOutAt && p.runsOutAt < p.resetsAt) parts.push('lasts to ' + shortDay(p.runsOutAt))
  else parts.push('resets ' + shortDay(p.resetsAt))
  return parts
}

// Read only token_count events for the local daily baseline. The footer has a short deadline.
let cache
function baseline(now, reset) {
  const key = localDate(now)
  if (cache?.key === key && (reset ? cache.reset === reset : now - cache.at < 60000)) return cache.readings
  const readings = []
  const start = performance.now()
  let remaining = 128 * 1024 * 1024
  for (const {file, id, size} of recentFiles(now - week).slice(0,512)) {
    if (remaining <= 0 || performance.now() - start > 1000) break
    if (!validFile(file,id)) continue
    try {
      readEvents(file,({timestamp,payload}) => {
        const r = weeklyReading(payload.rate_limits,Date.parse(timestamp))
        if (r && r.resetsAt > now && r.at <= now) readings.push(r)
      },Math.min(remaining, 32 * 1024 * 1024),undefined,true)
    } catch { /* The weekly reading still works if no local baseline is available. */ }
    remaining -= Math.min(size,32*1024*1024)
  }
  cache = { key, reset, readings, at: now }
  return readings
}

// The status line is polled. Recheck local facts only at idle transitions, never on every draw.
let notice
function idleNotice(thread, config, now) {
  if (!thread?.id || thread.agent?.state !== 'ready') {
    notice = undefined
    return ''
  }
  const key = thread.id + '/' + thread.usage?.context?.used_tokens
  if (notice?.key === key) return now < notice.expires ? notice.text : ''
  notice = {key, text: '', expires: now + 20000}
  const state = currentSession(thread.id, undefined, { withStartup: config.health_mode !== 'off' })
  if (!state || state.worker || state.summary.partial) return ''
  const { guard } = status(state,config)
  const { startup, firstInput, compactions, steps } = state.summary
  const last = compactions.at(-1)
  if (guard.action === 'ask' && state.phase === 'complete') {
    notice.text = (guard.reason === 'task-done' ? 'Task finished' : 'Context near limit') + ' · /compact'
  } else if (last?.before && last?.after && state.segmentSteps <= 1 && config.guard_mode !== 'off') {
    notice.text = 'Compacted ' + k(last.before) + ' → ' + k(last.after)
  } else if (startup && steps === 1 && (firstInput >= 60000 || startup.duplicate.estimate >= 500)) {
    notice.text = 'First request ' + k(firstInput) + ' · longhaul health'
  }
  return notice.text
}

export function render(state, config, now = Date.now()) {
  const thread = state?.thread
  const name = label(thread?.model?.display_name || thread?.model?.id) || 'Codex'
  const reasoning = label(thread?.model?.reasoning_level)
  const metadata = [text([name, reasoning].filter(Boolean).join(' '), 'status-model')]
  if (thread?.workspace?.cwd) metadata.push(text(project(thread.workspace.cwd), 'status-path'))
  const children = []
  const note = idleNotice(thread, config, now)
  let hasBudget = false
  if (config.budget_mode !== 'off') {
    const ctx = thread?.usage?.context
    const used = pos(ctx?.used_tokens)
    // The TUI can send the raw window while token_count carries the usable one.
    const hard = Math.min(limits(ctx?.context_window_size, config).hard, nativeLimits(config).model_auto_compact_token_limit)
    if (used || ctx?.used_tokens === 0) {
      children.push(text(gauge(used/hard) + ' ctx ' + k(used) + '/' + k(hard), '#4FBFAF'))
    } else if (thread?.id) {
      children.push(text('ctx —/' + k(hard), '#4FBFAF'))
    }
    const windows = state?.account?.rate_limits
    const live = Array.isArray(windows) && windows.map(w => weeklyReading(w, now)).find(Boolean)
    const previous = !live && thread?.id && Array.isArray(windows) && !windows.length
    const p = live || previous ? budget(baseline(now, live?.resetsAt), now, live || null) : null
    if (p) {
      hasBudget = true
      const parts = budgetLine(p)
      children.push(text(gauge(p.weekly/100) + (live ? ' ' : ' last reading · ') + parts[0], '#A58AE8'))
      if (p.today != null) {
        children.push(text(gauge(p.today / Math.max(0.01,p.allowance)) + ' ' + parts[1], '#D6B16E'))
      }
      if (!note) children.push(text(parts.at(-1), 'status-metadata'))
    }
  }
  if (note) children.push(text(note,'status-progress'))
  // The TUI can clip the row at terminal width. Keep today's reading ahead of long paths.
  if (hasBudget || note) children.push(...metadata)
  else children.unshift(...metadata)
  return { type: 'row', props: { gap: 1, wrap: 'wrap', rowGap: 0 }, children }
}
