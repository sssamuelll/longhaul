import { findDuplicates } from '../hooks/duplicates.ts'
import { identifier } from './settings.mjs'

const estimate = text => Math.round(text.length / 4)

function inventory(tools) {
  const servers = {}
  if (!tools || typeof tools !== 'object') return servers
  for (const [name, description] of Object.entries(tools).slice(0, 2048)) {
    if (!name.startsWith('mcp__')) continue
    const server = name.split('__')[1]
    if (!identifier(server)) continue
    const entry = servers[server] ??= { namespaces: 0, estimate: 0 }
    entry.namespaces++
    entry.estimate += estimate(name + (typeof description === 'string' ? description : ''))
  }
  return servers
}

// Count the startup text actually present in this rollout. Never open paths found in messages.
export function startup() {
  const instructions = []
  let skills = { count: 0, estimate: 0 }
  let servers = {}
  let base = 0
  return {
    observe(type, p) {
      if (type === 'session_meta' && typeof p.base_instructions?.text === 'string') base = estimate(p.base_instructions.text)
      if (type === 'world_state' && p.full) {
        const body = p.state?.host_skills?.body
        if (typeof body === 'string') {
          skills = { count: (body.match(/^- .+?\(file: .+?SKILL\.md\)/gm) ?? []).length, estimate: estimate(body) }
        }
        servers = inventory(p.state?.tools)
      }
      if (type === 'response_item' && p.type === 'message' && p.role === 'user' && Array.isArray(p.content)) {
        for (const part of p.content) {
          if (typeof part?.text !== 'string' || !part.text.startsWith('# AGENTS.md instructions for ')) continue
          const text = part.text.match(/<INSTRUCTIONS>([\s\S]+?)<\/INSTRUCTIONS>/)?.[1]
          if (!text || text.length > 200000 || instructions.length >= 16) continue
          // The duplicate detector needs file identity only. Do not retain real paths.
          instructions.push({ path: String(instructions.length), text })
        }
      }
    },
    finish() {
      const { lines, tokens } = findDuplicates(instructions)
      return { base, skills, servers, instructions: { count: instructions.length,
        estimate: instructions.reduce((sum, i) => sum + estimate(i.text), 0) }, duplicate: { lines, estimate: tokens } }
    }
  }
}

export function health(sessions, current) {
  const selected = current ?? sessions.find(s => !s.worker && s.startup) ?? sessions[0]
  const { base, skills, instructions, duplicate, servers } = selected?.startup ?? startup().finish()
  const byServer = {}
  for (const [name, data] of Object.entries(servers)) byServer[name] = { ...data, calls: 0 }
  for (const s of sessions) {
    for (const [name, n] of Object.entries(s.mcp)) {
      const server = byServer[name] ??= { namespaces: null, estimate: null, calls: 0 }
      server.calls += n
    }
  }
  return { firstInput: selected?.firstInput ?? null, project: selected?.project ?? null,
    base, skills, instructions, duplicate, servers: byServer }
}
