// Every \ becomes /, a trailing / goes unless the path is only a root (`D:/`, `/`). Case is kept.
export const normPath = (p: string): string => {
  const t = p.replace(/\\/g, '/')
  return t.length > 1 && t.endsWith('/') && !/^[A-Za-z]:\/$/.test(t) ? t.replace(/\/+$/, '') || '/' : t
}

export function checkPattern(raw: string): { pattern: string; isPath: boolean } | { error: string } {
  const s = raw.trim()
  if (s.startsWith('~')) return { error: "~ is not read as your home folder, so nothing was saved. Type the folder's name or its full path, or use here from inside the folder." }
  if (!s) return { error: 'Type a folder name or a full path.' }
  const pattern = normPath(s)
  if (!pattern.includes('/')) return { pattern, isPath: false }
  if (!/^([A-Za-z]:[\\/]|[\\/])/.test(s)) return { error: `"${raw}" is not a full path, so nothing was saved. Type a folder name with no slash, or a full path.` }
  return { pattern, isPath: true }
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// True when any pattern matches any spelling of the folder.
export function matchesFolder(patterns: string[], folders: string[]): boolean {
  const fs = folders.map((f) => normPath(f).toLowerCase())
  return patterns.some((raw) => {
    const p = normPath(raw).toLowerCase()
    if (!p) return false // an empty pattern would match any path that starts with a separator
    if (p.includes('/')) return fs.some((f) => f === p || f.startsWith(p.endsWith('/') ? p : p + '/'))
    const re = new RegExp(`(^|[\\\\/_.-])${esc(p)}($|[\\\\/_.-])`, 'i')
    return fs.some((f) => re.test(f))
  })
}
