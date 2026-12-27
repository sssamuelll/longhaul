import { closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { home } from './settings.mjs'

const root = join(home, 'sessions')
const fileName = /^rollout-[\dT:-]+-([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})\.jsonl$/i
const maxFile = 64 * 1024 * 1024

function entries(path) {
  try { return readdirSync(path, { withFileTypes: true }) } catch { return [] }
}

// A long thread can have been opened well before this week's reset.
export function recentFiles(since = 0, id) {
  const found = []
  function scan(dir, depth) {
    for (const entry of entries(dir)) {
      const file = join(dir, entry.name)
      if (depth < 3) {
        if (entry.isDirectory() && /^\d{2,4}$/.test(entry.name)) scan(file, depth + 1)
        continue
      }
      const match = fileName.exec(entry.name)
      if (!entry.isFile() || !match || (id && match[1] !== id)) continue
      try {
        const { mtimeMs, size } = lstatSync(file)
        if (mtimeMs >= since) found.push({ file, id: match[1], time: mtimeMs, size })
      } catch { /* Rotated while listing. */ }
    }
  }
  scan(root, 0)
  return found.sort((a, b) => b.time - a.time)
}

export function validFile(file, id) {
  if (typeof file !== 'string' || typeof id !== 'string') return false
  try {
    const parts = relative(root, resolve(file)).split(/[/\\]/)
    if (parts.length !== 4 || !parts.slice(0, 3).every(n => /^\d{2,4}$/.test(n))) return false
    return fileName.exec(parts[3])?.[1] === id && lstatSync(file).isFile()
      && relative(realpathSync(root), realpathSync(file)) === relative(root, resolve(file))
  } catch { return false }
}

// Ignore partial writes and skip large embedded images, tool responses and replacement histories.
export function readEvents(file, consume, max = maxFile, includeStartup = () => false, rateOnly = false) {
  const fd = openSync(file, 'r')
  try {
    const { size } = fstatSync(fd)
    let offset = Math.max(0, size - Math.min(max, maxFile))
    const data = Buffer.allocUnsafe(size - offset)
    for (let i = 0; i < data.length;) {
      const n = readSync(fd, data, i, data.length - i, offset + i)
      if (!n) throw new Error('Transcript changed')
      i += n
    }
    let partial = offset > 0
    let at = partial ? data.indexOf(10) + 1 : 0
    if (partial && !at) return true
    while (at < data.length) {
      const end = data.indexOf(10, at)
      if (end < 0) return true
      const start = at
      at = end + 1
      if (end === start) continue
      const head = data.toString('utf8', start, Math.min(end, start + 192))
      const type = /"type"\s*:\s*"([\w_]+)"/.exec(head)?.[1]
      if (rateOnly && (type !== 'event_msg' || !head.includes('token_count'))) continue
      if (type === 'thread_settings_applied' || ((type === 'response_item' || type === 'world_state') && !includeStartup())) continue
      if (end - start > 4 * 1024 * 1024) {
        if (/"type"\s*:\s*"compacted"/.test(head)) consume({type:'compacted', payload:{}})
        else partial = true
        continue
      }
      let row
      try { row = JSON.parse(data.toString('utf8', start, end)) } catch {
        partial = true
        continue
      }
      if (row && typeof row.payload === 'object' && row.payload) consume(row)
    }
    return partial
  } finally { closeSync(fd) }
}
