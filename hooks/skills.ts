// Pure helpers for trimming the `invoked_skills` attachment Claude Code adds after a compaction.
// No `$` and no run-time imports from `claude-code`.

export type TrimResult =
  | { kind: 'unparsed' }
  | { kind: 'unchanged' }
  | { kind: 'trimmed'; text: string; trimmed: string[]; removedChars: number }

const DEFAULT_KEEP = ['superpowers:*']

/** Comma-separated names, trimmed, empty ones dropped; anything but a string gives the default. */
export function parseKeepSkills(v: unknown): string[] {
  if (typeof v !== 'string') return [...DEFAULT_KEEP]
  return v
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** Case-insensitive; a trailing `*` matches by prefix; a pattern without `:` also matches the part after the last `:`. */
export function keptByPattern(name: string, patterns: string[]): boolean {
  const n = name.toLowerCase()
  const tail = n.includes(':') ? n.slice(n.lastIndexOf(':') + 1) : n
  for (const raw of patterns) {
    const p = raw.trim().toLowerCase()
    if (p === '') continue
    const bare = !p.includes(':')
    if (p.endsWith('*')) {
      const prefix = p.slice(0, -1)
      if (n.startsWith(prefix) || (bare && tail.startsWith(prefix))) return true
    } else if (n === p || (bare && tail === p)) {
      return true
    }
  }
  return false
}

export function stubLine(names: string[]): string {
  const list = names.map((n) => `\`${n}\``).join(', ')
  return `Also used earlier in this session and left out to save context: ${list}. If the current work still follows one of them, open it again with the Skill tool.`
}

type Block = { name: string; sep: string; text: string }

const BLOCK_START = /(?<![^\n])### Skill: ([^\r\n]*)\r?\nPath:/g
const TRAILING_SEP = /(?:\r?\n){2}---(?:\r?\n){2}$/

export function trimSkills(text: string, keep: (name: string) => boolean): TrimResult {
  const starts: { index: number; name: string }[] = []
  for (const m of text.matchAll(BLOCK_START)) starts.push({ index: m.index, name: m[1].trim() })
  if (starts.length === 0 || starts.some((s) => s.name === '')) return { kind: 'unparsed' }

  const header = text.slice(0, starts[0].index)
  const blocks: Block[] = []
  let sep = ''
  for (let i = 0; i < starts.length; i++) {
    const end = i + 1 < starts.length ? starts[i + 1].index : text.length
    let chunk = text.slice(starts[i].index, end)
    let nextSep = ''
    if (i + 1 < starts.length) {
      const m = TRAILING_SEP.exec(chunk)
      if (!m) return { kind: 'unparsed' }
      nextSep = m[0]
      chunk = chunk.slice(0, m.index)
    }
    blocks.push({ name: starts[i].name, sep, text: chunk })
    sep = nextSep
  }

  const kept = blocks.filter((b) => keep(b.name))
  const removed = blocks.filter((b) => !keep(b.name))
  if (removed.length === 0) return { kind: 'unchanged' }

  const firstSep = blocks.length > 1 ? blocks[1].sep : header.includes('\r\n') ? '\r\n\r\n---\r\n\r\n' : '\n\n---\n\n'
  let out = header
  kept.forEach((b, i) => {
    out += (i === 0 ? '' : b.sep) + b.text
  })
  out += firstSep + stubLine(removed.map((b) => b.name))
  return {
    kind: 'trimmed',
    text: out,
    trimmed: removed.map((b) => b.name),
    removedChars: removed.reduce((n, b) => n + b.text.length, 0),
  }
}
