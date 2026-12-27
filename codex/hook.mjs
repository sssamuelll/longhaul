import { isAbsolute } from 'node:path'
import { classify } from '../hooks/classifier.ts'
import { isNewTask } from '../hooks/guard.ts'
import { DEFAULT_RULES, parseRules } from '../hooks/rules.ts'
import { keptByPattern, parseKeepSkills } from '../hooks/skills.ts'
import { currentSession, status } from './history.mjs'
import { identifier, readSettings, smallFile } from './settings.mjs'

const noDelegation = /\b(?:without|no|never|avoid|do not|don't|sin|evita|nunca)\b.{0,45}\b(?:deleg\w*|sub[- ]?agents?|subagentes?|agents?|agentes?)\b|\bgpt-[a-z\d.-]+|(?:^|\s)\/model\b/iu

function handoff(prompt, model, config) {
  const worker = config.worker_model ?? 'gpt-6-luna'
  if (config.classifier_mode === 'off' || !identifier(worker) || model === worker
    || !/^(?:gpt-6\.3-astra|gpt-6\.2-sol)$/.test(model) || prompt.length > 12000 || noDelegation.test(prompt)) return ''
  let rules = DEFAULT_RULES
  if (typeof config.rules_file === 'string' && isAbsolute(config.rules_file)) {
    try { rules = parseRules(smallFile(config.rules_file)) ?? rules } catch { /* Built-ins remain available. */ }
  }
  if (classify(prompt, rules).verdict !== 'sonnet') return ''
  const verb = config.classifier_mode === 'ask' ? 'ask first before assigning' : 'consider assigning'
  return 'Longhaul. Only if delegation and model selection are already permitted, ' + verb +
    ' the mechanical part to a ' + worker + ' subagent if available. Review its result yourself. Keep design, security and decisions on the main model.'
}

function afterCompact(state, config) {
  if (config.trim_mode === 'off') return ''
  const keep = parseKeepSkills(config.keep_skills)
  const names = [...state.skills].filter(name => state.lastSkills.has(name) || state.segmentSkills.has(name)
    || keptByPattern(name, keep)).slice(-12)
  if (!names.length) return ''
  return 'Longhaul. Recent or pinned skills used in this thread include ' + names.join(', ') +
    '. Reopen only those still needed. Follow the active plan and user corrections in the summary.'
}

function submit(input, state, config) {
  const prompt = input.prompt
  if (typeof prompt !== 'string' || !prompt.trim()) return ''
  const query = /^\/?longhaul(?:\s+(health|mcp|report))?$/i.exec(prompt.trim())
  if (query) return 'Use the read-only Longhaul ' + (query[1]?.toLowerCase() || 'report') + ' tool to answer this request.'
  const notes = []
  const recent = state?.recent.at(-1) === prompt ? state.recent.slice(0,-1) : state?.recent ?? []
  if (state && isNewTask(prompt.slice(0,4096),recent) && status(state,config,true).guard.action === 'compact-before-prompt') {
    notes.push('Longhaul detected a new task in a large context. Keep a compact checkpoint of decisions, files, tests and user corrections. Continue the request without blocking it.')
  }
  notes.push(handoff(prompt, input.model, config))
  return notes.filter(Boolean).join('\n')
}

export async function hook(input) {
  if (!input || input.agent_id || input.agent_type || !input.session_id) return {}
  const name = input.hook_event_name
  if (!['SessionStart','UserPromptSubmit'].includes(name)) return {}
  if (name === 'SessionStart' && input.source !== 'compact') return {}
  const state = input.transcript_path ? currentSession(input.session_id, input.transcript_path) : null
  if (state?.worker || state?.summary.partial || (!state && (name === 'SessionStart' || input.transcript_path))) return {}
  const config = readSettings()
  const additionalContext = name === 'SessionStart' ? afterCompact(state, config) : submit(input, state, config)
  return additionalContext ? { hookSpecificOutput: { hookEventName: name, additionalContext } } : {}
}

export async function runHook() {
  let output = {}
  try {
    let source = ''
    for await (const chunk of process.stdin.setEncoding('utf8')) {
      if (source.length + chunk.length > 1024 * 1024) return
      source += chunk
    }
    output = await hook(JSON.parse(source))
  } catch { /* A missing rollout or invalid settings must never block Codex. */ }
  process.stdout.write(JSON.stringify(output) + '\n')
}
