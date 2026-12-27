const MIN_LINE = 40 // characters, after trimming and collapsing whitespace

// Lines of 40+ characters that two or more files share. Only counts and paths leave this function.
export function findDuplicates(files: { path: string; text: string }[]): { lines: number; tokens: number; files: string[] } {
  const seen = new Map<string, Set<string>>()
  for (const f of files) {
    for (const raw of f.text.split('\n')) {
      const l = raw.trim().replace(/\s+/g, ' ')
      if (l.length < MIN_LINE || !/[\p{L}\p{N}]/u.test(l)) continue // rules and table separators
      let s = seen.get(l)
      if (!s) seen.set(l, (s = new Set()))
      s.add(f.path)
    }
  }
  let chars = 0
  let lines = 0
  const paths = new Set<string>()
  for (const [l, s] of seen) {
    if (s.size < 2) continue
    lines++
    chars += (s.size - 1) * l.length
    s.forEach((p) => paths.add(p))
  }
  return { lines, tokens: Math.round(chars / 4), files: files.map((f) => f.path).filter((p) => paths.has(p)) }
}
