import { existsSync, realpathSync } from 'node:fs'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { checkPattern, matchesFolder, normPath } from '../hooks/folders.ts'
import { home, identifier, nativeLimits, smallFile, updateSettings } from './settings.mjs'

const canHold = name => identifier(name) && !name.includes('.') && !/^(?:longhaul|codex_apps|codex_tui)$/i.test(name)
const validRule = patterns => Array.isArray(patterns) && patterns.length <= 64 &&
  patterns.every(p => typeof p === 'string' && p.length <= 1024 && !/[\x00-\x1f\x7f]/.test(p) && !checkPattern(p).error)
const folders = cwd => [resolve(cwd), realpathSync(cwd)]
const help = 'Use longhaul mcp mode on|off or longhaul mcp <server> only <folders...>|here|everywhere|off.'

export function rules(config) {
  return Object.fromEntries(Object.entries(config.mcp_rules ?? {}).filter(([name,p]) => canHold(name) && validRule(p)))
}

export function changeRule([name, verb, ...args]) {
  if (name === 'mode' && ['on','off'].includes(verb) && !args.length) {
    updateSettings(c => { c.mcp_mode = verb })
    return 'Folder rules ' + verb + ' for new sessions started with longhaul run.'
  }
  if (!canHold(name) || !['off','only','here','everywhere'].includes(verb) ||
    (verb === 'only' ? !args.length : args.length) || !validRule(args)) throw new Error(help)
  const updated = updateSettings(c => {
    const next = rules(c)
    if (verb === 'off') next[name] = []
    else if (verb === 'everywhere') delete next[name]
    else if (verb === 'here') {
      const current = next[name] ?? []
      if (!matchesFolder(current, folders('.'))) current.push(normPath(realpathSync('.')))
      next[name] = current
    } else next[name] = [...new Set(args.map(p => checkPattern(p).pattern))]
    if (next[name] && !validRule(next[name])) throw new Error(help)
    c.mcp_rules = next
  })
  return 'Saved the rule for ' + name + '. ' + (updated.mcp_mode === 'on' ? 'Start a new session with longhaul run.' : 'Folder rules are off. Use longhaul mcp mode on to apply them.')
}

function configText() {
  try { return smallFile(join(home,'config.toml'), 1024 * 1024) } catch (e) {
    if (e.code === 'ENOENT') return ''
    throw new Error('Cannot read the Codex configuration.')
  }
}

export function configuredServers(text = configText()) {
  // A dotted override for an unknown server would create an incomplete server entry.
  const entries = text.matchAll(/^\s*\[mcp_servers\.["']?([a-z0-9_-]+)["']?\]\s*(?:#.*)?$/gim)
  return [...entries].map(m => m[1]).filter(canHold)
}

export function plan(args, config) {
  let cwd = process.cwd()
  const explicit = new Set()
  for (let i=0; i<args.length; i++) {
    const a = args[i]
    if (a === '--') break
    if (a === '-C' || a === '--cd') cwd = args[++i]
    else if (a.startsWith('--cd=')) cwd = a.slice(5)
    else if (a.startsWith('-C') && a.length > 2) cwd = a.slice(2).replace(/^=/,'')
    else if (a === '-c' || a === '--config' || a.startsWith('--config=')) {
      const arg = a.startsWith('--config=') ? a.slice(9) : args[++i]
      explicit.add(arg?.split('=')[0].trim())
    }
  }
  const text = configText()
  const overrides = []
  if ((config.guard_mode ?? 'auto') === 'auto' && !explicit.has('model_auto_compact_token_limit') &&
      !/^\s*model_auto_compact_token_limit\s*=/m.test(text)) {
    const native = nativeLimits(config)
    overrides.push('model_auto_compact_token_limit=' + native.model_auto_compact_token_limit)
    if (!explicit.has('model_post_turn_compact_threshold_percent') &&
        !/^\s*model_post_turn_compact_threshold_percent\s*=/m.test(text)) {
      overrides.push('model_post_turn_compact_threshold_percent=' + native.model_post_turn_compact_threshold_percent)
    }
  }
  const held = []
  if (config.mcp_mode === 'on') {
    const paths = folders(cwd)
    const entries = configuredServers(text)
    for (const [server, patterns] of Object.entries(rules(config))) {
      const key = 'mcp_servers.' + server + '.enabled'
      if (!entries.includes(server) || explicit.has(key) || matchesFolder(patterns, paths)) continue
      held.push(server)
      overrides.push(key + '=false')
    }
  }
  return { held, overrides }
}

function executable() {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir) || resolve(dir) === process.cwd()) continue
    const binary = join(dir, process.platform === 'win32' ? 'codex.exe' : 'codex')
    if (existsSync(binary)) return [binary]
    const npm = join(dir, 'node_modules','@openai','codex','bin','codex.js')
    if (process.platform === 'win32' && existsSync(npm)) return [process.execPath, npm]
  }
  throw new Error('Cannot find Codex CLI on PATH.')
}

export function run(args, config) {
  const dry = args[0] === '--dry-run'
  const launch = plan(args, config)
  if (dry) return console.log(JSON.stringify(launch))
  const [cmd,...prefix] = executable()
  const result = spawnSync(cmd, [...prefix, ...launch.overrides.flatMap(v => ['-c',v]), ...args], {stdio:'inherit'})
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}
