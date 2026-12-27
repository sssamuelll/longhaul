import { budget, budgetLine, k } from './budget.mjs'
import { currentSession, report, status } from './history.mjs'
import { configuredServers, rules } from './folders.mjs'
import { health } from './health.mjs'
import { readSettings, week } from './settings.mjs'

const count = n => n.toLocaleString('en-US')
const line = (n, label) => count(n) + ' ' + label
const steps = s => line(s.steps, s.steps === 1 ? 'step' : 'steps')
const tokens = t => [line(t.input, 'input'), line(t.cached, 'cached'), line(t.output, 'output')].join(' · ')
const sizes = n => n ? k(n) : 'pending'
const estimate = n => n == null ? 'unmeasured' : '~' + count(n) + ' tokens'

export function snapshot(command, config = readSettings()) {
  if (command === 'status') return status(currentSession(), config)
  const readings = []
  const data = report({
    since: Date.now() - week * (command === 'mcp' ? 3 : 1),
    withStartup: command !== 'report', onReading: r => readings.push(r)
  })
  if (command === 'report') return { ...data, budget: budget(readings) }
  const current = currentSession(undefined, undefined, { withStartup: true })?.summary
  const info = health(data.sessions, current)
  if (command === 'health') return { ...info, partial: data.partial }
  const servers = info.servers
  const configured = configuredServers()
  const saved = rules(config)
  for (const name of [...configured,...Object.keys(saved)]) {
    servers[name] ??= { namespaces: null, estimate: null, calls: 0 }
    servers[name].rule = saved[name] ?? null
    servers[name].configured = configured.includes(name)
  }
  for (const [name, server] of Object.entries(servers)) {
    const byProject = new Map()
    for (const s of data.sessions) {
      if (s.mcp[name]) byProject.set(s.project, (byProject.get(s.project) || 0) + s.mcp[name])
    }
    server.projects = [...byProject].sort((a,b) => b[1] - a[1])
  }
  return { servers, partial: data.partial, enabled: config.mcp_mode === 'on' }
}

function reportText(r) {
  const lines = ['Longhaul · last 7 days', tokens(r.tokens) + '  (cached counts toward input)']
  if (r.budget) lines.push('Codex plan · ' + budgetLine(r.budget).join(' · '))
  if (!r.sessions.length) lines.push('No local usage recorded yet.')
  const sum = key => r.sessions.reduce((n, s) => n + s[key], 0)
  const agents = new Map()
  for (const s of r.sessions) {
    for (const [model, n] of Object.entries(s.agents)) agents.set(model, (agents.get(model) || 0) + n)
  }
  if (r.sessions.length) {
    lines.push('', 'Largest sessions by input')
    for (const s of r.sessions.slice(0, 8)) {
      lines.push(s.project + (s.worker ? ' (subagent)' : '') + ' · ' + steps(s) + ' · ' + tokens(s.tokens))
    }
    lines.push('', 'Mechanical prompts matched by built-in rules · ' + sum('opportunities'))
    for (const [model, n] of agents) lines.push('Subagents started on ' + model + ' · ' + n)
    const changes = r.sessions.flatMap(s => s.compactions.map(c => ({...c, project:s.project})))
    lines.push('', 'Compactions · ' + changes.length)
    for (const c of changes.slice(-8)) lines.push(c.project + ' · ' + sizes(c.before) + ' → ' + sizes(c.after))
    const reopened = r.sessions.reduce((n,s) => n + s.skillUse.reopened,0)
    if (reopened) lines.push('Skills reopened after a summary · ' + reopened)
    if (r.sessions.some(s => s.firstInput >= 60000)) lines.push('Run longhaul health to check the first request.')
    if (sum('opportunities') && !agents.size) lines.push('No subagent starts recorded. Check which tasks allow delegation.')
  }
  return lines
}

function healthText(h) {
  const items = Object.entries(h.servers).sort((a,b) => (b[1].estimate ?? 0) - (a[1].estimate ?? 0))
  const lines = ['Longhaul · context health · ' + (h.project ?? 'no session'),
    'First request · ' + (h.firstInput ? k(h.firstInput) + ' measured tokens, including the first prompt' : 'unavailable'),
    'Local estimates from recorded text, excluding tool schemas',
    'Base instructions · ' + estimate(h.base),
    line(h.skills.count, 'skill entries') + ' · ' + estimate(h.skills.estimate),
    line(h.instructions.count, h.instructions.count === 1 ? 'instruction block' : 'instruction blocks') + ' · ' + estimate(h.instructions.estimate),
    line(h.duplicate.lines, 'repeated lines') + ' · ' + estimate(h.duplicate.estimate)]
  if (h.duplicate.lines) lines.push('Keep repeated rules in the nearest shared AGENTS.md.')
  if (items.length) lines.push('', 'MCP announcements · calls in 7 days')
  for (const [server, s] of items.slice(0, 32)) {
    lines.push(server + ' · ' + estimate(s.estimate) + ' · ' + line(s.calls, s.calls === 1 ? 'call' : 'calls'))
  }
  if (items.some(([,s]) => !s.calls)) lines.push('Run longhaul mcp to see 21 days of use before limiting a server.')
  return lines
}

function mcpText(r) {
  const lines = ['Longhaul · MCP calls in 21 days', 'Folder rules ' + (r.enabled ? 'on in longhaul run' : 'off')]
  for (const [name, s] of Object.entries(r.servers)) {
    const rule = s.rule == null ? '' : (s.rule.length ? ' · only ' + s.rule.join(', ') : ' · off') +
      (s.configured ? '' : ' (no matching entry in config.toml)')
    lines.push(name + ' · ' + line(s.calls, s.calls === 1 ? 'call' : 'calls') + ' · announcement ' + estimate(s.estimate) + rule)
    for (const [project, n] of s.projects.slice(0,5)) lines.push('  ' + project + ' · ' + n)
  }
  if (!Object.keys(r.servers).length) lines.push('No local MCP activity recorded.')
  return lines
}

export function format(command, r) {
  const lines = command === 'report' ? reportText(r) : command === 'health' ? healthText(r) :
    command === 'mcp' ? mcpText(r) : [
      'Longhaul · context ' + (r.context ? k(r.context) : 'unavailable'),
      'Soft ' + k(r.guard.soft) + ' · hard ' + k(r.guard.hard) + ' · ' + (r.guard.reason ?? 'no checkpoint due')
    ]
  if (r.partial) lines.push('Some local history was unavailable. Totals may be incomplete.')
  return lines.join('\n')
}
