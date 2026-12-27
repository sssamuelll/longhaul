import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'

export const home = resolve(process.env.CODEX_HOME || join(homedir(), '.codex'))
export const dataDir = join(home, 'longhaul')
export const settingsPath = join(dataDir, 'settings.json')
export const week = 7 * 86400000
export const pos = n => Number.isSafeInteger(n) && n > 0 ? n : 0
export const identifier = s => typeof s === 'string' && /^[a-z0-9][a-z0-9._-]{0,95}$/i.test(s)
  && !Object.hasOwn(Object.prototype, s)
export const label = s => typeof s === 'string' ? s.replace(/[^\p{L}\p{N}_. -]/gu, '').trim().slice(0, 64) : ''
export const project = cwd => label(typeof cwd === 'string' ? cwd.split(/[/\\]/).filter(Boolean).at(-1) : '') || '?'

export function smallFile(path, limit = 65536) {
  const stat = statSync(path)
  if (!stat.isFile() || stat.size > limit) throw new Error('Invalid file size')
  return readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
}

export function readSettings() {
  try {
    const settings = JSON.parse(smallFile(settingsPath))
    if (settings && typeof settings === 'object' && !Array.isArray(settings)) return settings
  } catch (e) {
    if (e.code === 'ENOENT') return {}
  }
  throw new Error('Check longhaul/settings.json. It must contain a JSON object.')
}

export const defaultWindow = 258400

export function limits(window, config) {
  const hard = Math.min(pos(config.hard_limit) || 300000, Math.floor((pos(window) || defaultWindow) * 0.9))
  const soft = Math.min(pos(config.soft_limit) || 150000, Math.floor(hard * 0.8))
  return { soft, hard }
}
export function nativeLimits(config, window = defaultWindow) {
  const { soft, hard } = limits(window, config)
  return {
    model_auto_compact_token_limit: hard,
    model_post_turn_compact_threshold_percent: Math.ceil(100 * soft / window)
  }
}

export function updateSettings(edit) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const tmp = settingsPath + '.tmp'
  const fd = openSync(tmp, 'wx', 0o600)
  let committed = false
  try {
    const config = readSettings()
    edit(config)
    const text = JSON.stringify(config, null, 2) + '\n'
    if (Buffer.byteLength(text) > 65536) throw new Error('Longhaul settings are too large.')
    writeFileSync(fd,text)
    closeSync(fd)
    renameSync(tmp,settingsPath)
    committed = true
    return config
  } finally {
    if (!committed) {
      try { closeSync(fd) } catch {}
      try { unlinkSync(tmp) } catch {}
    }
  }
}
