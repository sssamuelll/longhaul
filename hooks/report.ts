import type { Config } from './config'
import { totalCost, type SessionRecord } from './ledger'
import { PRICES_AS_OF, type Bucket } from './prices'
import { parseReset, SEP } from './budget'
import { REASON_LABEL } from './compact'
import type { CompactReason } from './ledger'
import type { Suggestion } from './mcp'

const DAY = 86_400_000
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const EST = ' (est.)'
const GUESS_LIMIT = 200_000 // the context size the guard suggestion points at

// Weekly rise that no local session's cost can account for: other devices, the web, or time between sessions.
export const ELSEWHERE = '(elsewhere)'

export type Share = { points: number; percent: number }
type Line = { kind: 'text' | 'bullet' | 'sub'; text: string }
type Section = { title: string; lines: Line[] }
export type ReportData = {
  where: { read: number; newContext: number; output: number } // whole percent of total cost
  sections: Section[]
  footer: string
}

// Weekly percent each session is credited with. Each rise between consecutive points of the merged
// timeline is split by how much each session's cost grew in that interval (interpolated between the
// session's own points); a rise with no growth anywhere goes to ELSEWHERE.
export function measuredShares(records: SessionRecord[]): Record<string, Share> {
  const out: Record<string, Share> = {}
  const pts = records.flatMap((r) => r.rate.map(([at, pct, cum]) => ({ id: r.id, at, pct, cum })))
  pts.sort((a, b) => a.at - b.at || a.pct - b.pct)
  const own = new Map(records.map((r) => [r.id, [...r.rate].sort((a, b) => a[0] - b[0])]))
  const cumAt = (id: string, t: number): number => {
    const p = own.get(id) ?? []
    if (!p.length) return 0
    if (t <= p[0][0]) return p[0][2]
    for (let i = 1; i < p.length; i++) {
      if (t <= p[i][0]) {
        const [a, , ca] = p[i - 1]
        const [b, , cb] = p[i]
        return b === a ? cb : ca + ((cb - ca) * (t - a)) / (b - a)
      }
    }
    return p[p.length - 1][2]
  }
  const ids = [...own.keys()]
  for (let i = 1; i < pts.length; i++) {
    const rise = pts[i].pct - pts[i - 1].pct
    if (rise <= 0) continue // a drop is a reset
    const t0 = pts[i - 1].at
    const t1 = pts[i].at
    const grew = ids.map((id) => [id, Math.max(0, cumAt(id, t1) - cumAt(id, t0))] as const).filter(([, g]) => g > 0)
    const sum = grew.reduce((s, [, g]) => s + g, 0)
    const split = sum > 0 ? grew.map(([id, g]) => [id, (rise * g) / sum] as const) : [[ELSEWHERE, rise] as const]
    for (const [id, part] of split) {
      const s = (out[id] ??= { points: 0, percent: 0 })
      s.percent += part
      s.points += Math.floor(rise)
    }
  }
  return out
}

const pct = (x: number, of: number): number => (of > 0 ? Math.round((x / of) * 100) : 0)
const money = (n: number): string => `$${n.toFixed(2)}`
const k = (n: number): string => `${Math.floor(n / 1000)}k`
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`
const stamp = (t: number): string => {
  const d = new Date(t)
  return `${WEEKDAY[d.getDay()]} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

const BUCKETS: [Bucket, string][] = [
  ['lt100k', 'under 100k tokens'],
  ['100to200k', '100k to 200k'],
  ['200to400k', '200k to 400k'],
  ['gt400k', 'over 400k'],
]

// The week's records: window from the latest reset minus 7 days, else the last 7 days.
// A reset already in the past is moved forward by whole weeks, so the window is [reset - 7d, reset).
export function windowOf(records: SessionRecord[], now: number): { week: SessionRecord[]; resetsAt: number | null; start: number; end: number } {
  const resets = records.map((r) => parseReset(r.weekResetsAt)).filter((n): n is number => n !== null)
  let resetsAt: number | null = resets.length ? Math.max(...resets) : null
  if (resetsAt !== null && resetsAt <= now) resetsAt += Math.ceil((now - resetsAt + 1) / (7 * DAY)) * 7 * DAY
  const start = (resetsAt ?? now) - 7 * DAY
  const end = resetsAt ?? Infinity
  const week = records.filter((r) => {
    const t = Math.max(r.startedAt, r.rate.at(-1)?.[0] ?? 0)
    return t >= start && t < end
  })
  return { week, resetsAt, start, end }
}

// `suggestions` come from /longhaul mcp; `cfg` is only needed for the guard suggestion.
export function buildReport(
  records: SessionRecord[],
  now: number,
  suggestions: Suggestion[],
  cfg?: Pick<Config, 'guardMode' | 'softLimit'>,
): ReportData {
  const { week, resetsAt, start, end } = windowOf(records, now)

  const sum = { input: 0, write: 0, read: 0, output: 0 }
  const buckets: Record<Bucket, number> = { lt100k: 0, '100to200k': 0, '200to400k': 0, gt400k: 0 }
  for (const r of week) {
    for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += r.cost[key]
    for (const b of Object.keys(buckets) as Bucket[]) buckets[b] += r.byBucket[b]
  }
  const total = totalCost(sum)
  const main = Object.values(buckets).reduce((a, b) => a + b, 0)
  const where = {
    read: pct(sum.read, total),
    newContext: pct(sum.write + sum.input, total),
    output: pct(sum.output, total),
  }

  // only meter readings inside the week feed the measured figures, as for the headline
  const inside = week.map((r) => ({ ...r, rate: r.rate.filter(([at]) => at >= start && at < end) }))
  const shares = measuredShares(inside)
  // by time: the meter can drop inside the week while resetsAt stays the same
  const inWindow = inside.flatMap((r) => r.rate).sort((a, b) => a[0] - b[0])
  const measuredTotal = Object.values(shares).reduce((s, x) => s + x.percent, 0)
  const sections: Section[] = []

  const head: Line[] = []
  if (inWindow.length) {
    const latest = inWindow[inWindow.length - 1][1]
    head.push({ kind: 'text', text: `Used ${Math.floor(latest)}% of the weekly limit${resetsAt !== null ? `, resets ${stamp(resetsAt)}` : ''}.` })
  } else head.push({ kind: 'text', text: 'Weekly figures need a Pro or Max plan.' })
  head.push({ kind: 'text', text: `About ${money(total)} at API prices across ${plural(week.length, 'session')} (an equivalent, not a bill)${EST}` })
  sections.push({ title: 'This week', lines: head })

  sections.push({
    title: 'Where it went',
    lines: [
      { kind: 'bullet', text: `${where.read}% re-reading earlier context (cache reads)${EST}` },
      { kind: 'bullet', text: `${where.newContext}% new context (cache writes and fresh input)${EST}` },
      { kind: 'bullet', text: `${where.output}% output${EST}` },
    ],
  })

  sections.push({
    title: 'Why',
    lines: [
      { kind: 'text', text: 'Cost by context size, main session:' },
      ...BUCKETS.map(([b, name]) => ({ kind: 'bullet' as const, text: `${pct(buckets[b], main)}% at ${name}${EST}` })),
    ],
  })

  const top = [...week].sort((a, b) => totalCost(b.cost) - totalCost(a.cost)).slice(0, 5)
  const bigLines: Line[] = []
  for (const r of top) {
    const comp = r.compactions.auto + r.compactions.manual + r.compactions.plugin
    bigLines.push({
      kind: 'bullet',
      text: `${r.project}${SEP}${stamp(r.startedAt)}${SEP}${pct(totalCost(r.cost), total)}% of cost${SEP}${plural(r.steps, 'step')}${SEP}peak ${k(r.peakCtx)}${SEP}${plural(comp, 'compaction')}${EST}`,
    })
    const m = shares[r.id]
    if (m) bigLines.push({ kind: 'sub', text: `measured: ${m.percent.toFixed(1)}% of the week, from ${plural(m.points, 'point')}` })
  }
  const away = shares[ELSEWHERE]
  if (away && away.percent > 0)
    bigLines.push({ kind: 'bullet', text: `elsewhere or between sessions: ${away.percent.toFixed(1)}% of the week, from ${plural(away.points, 'point')}` })
  if (!top.length) bigLines.push({ kind: 'text', text: 'No sessions recorded yet.' })
  else if (measuredTotal > 0) bigLines.push({ kind: 'text', text: `Measured across all sessions: ${measuredTotal.toFixed(1)}% of the week.` })
  sections.push({ title: 'Biggest sessions', lines: bigLines })

  const decisions = week.flatMap((r) => r.decisions)
  const count = (o: string): number => decisions.filter((d) => d.outcome === o).length
  sections.push({
    title: 'Sonnet handoffs',
    lines: [
      {
        kind: 'text',
        text: decisions.length
          ? `${plural(decisions.length, 'handoff')}: ${count('accepted')} accepted, ${count('fixed')} fixed, ${count('redone')} redone, ${count('unreported')} not reported.`
          : 'No handoffs this week.',
      },
    ],
  })

  const log = week.flatMap((r) => r.compactionLog)
  const median = (xs: number[]): number => {
    const s = [...xs].sort((a, b) => a - b)
    return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2
  }
  const compLines: Line[] = []
  if (!log.length) compLines.push({ kind: 'text', text: 'No compactions this week.' })
  else {
    const by = (Object.keys(REASON_LABEL) as CompactReason[])
      .map((r) => [r, log.filter((e) => e.reason === r).length] as const)
      .filter(([, n]) => n > 0)
    compLines.push({ kind: 'text', text: `${plural(log.length, 'compaction')}: ${by.map(([r, n]) => `${n} ${REASON_LABEL[r]}`).join(', ')}.` })
    const landed = log.filter((e) => typeof e.before === 'number' && typeof e.landed === 'number')
    const sized = landed.length ? landed : log.filter((e) => typeof e.before === 'number' && typeof e.after === 'number')
    if (sized.length) {
      const down = k(median(sized.map((e) => (landed.length ? e.landed : e.after) as number)))
      compLines.push({
        kind: 'text',
        text: `Typically ${k(median(sized.map((e) => e.before as number)))} down to ${down}${landed.length ? '' : " (Claude Code's figure, the summary only)"}.`,
      })
    }
    const trims = week.reduce((s, r) => ({ skills: s.skills + r.trims.skills, tokens: s.tokens + r.trims.tokens, reopened: s.reopened + r.trims.reopened }), { skills: 0, tokens: 0, reopened: 0 })
    if (trims.skills > 0)
      compLines.push({ kind: 'text', text: `Skills left out after compacting: ${trims.skills}, about ${k(trims.tokens)} tokens; ${trims.reopened} opened again.` })
    const hard = week.filter((r) => r.compactionLog.some((e) => e.reason === 'hard-limit')).length
    if (hard) compLines.push({ kind: 'text', text: `${plural(hard, 'session')} reached the hard limit.` })
  }
  sections.push({ title: 'Compactions', lines: compLines })

  // Fix first: only what applies, biggest estimated saving first.
  const fixes: string[] = []
  if (cfg && (cfg.guardMode === 'off' || cfg.softLimit > 300_000)) {
    const above = pct(buckets['200to400k'] + buckets.gt400k, main)
    if (above > 0) {
      const what = cfg.guardMode === 'off' ? 'Turn the context guard on' : `Lower soft_limit from ${k(cfg.softLimit)}`
      fixes.push(`${what} so sessions compact near ${k(GUESS_LIMIT)}: ${above}% of main-session cost sat above that${EST}`)
    }
  }
  const byRule = new Map<string, { decided: number; redone: number }>()
  for (const d of decisions) {
    if (d.outcome !== 'accepted' && d.outcome !== 'fixed' && d.outcome !== 'redone') continue
    for (const id of d.ruleIds) {
      const s = byRule.get(id) ?? { decided: 0, redone: 0 }
      s.decided++
      if (d.outcome === 'redone') s.redone++
      byRule.set(id, s)
    }
  }
  for (const [id, s] of byRule) {
    if (s.decided >= 3 && s.redone / s.decided >= 0.3) {
      fixes.push(`Handoff rule ${id} was redone in ${s.redone} of ${s.decided} handoffs: narrow it or keep that work on the main model${EST}`)
    }
  }
  if (week.length) for (const s of suggestions) fixes.push(`MCP server ${s.name}${s.tools === undefined ? '' : ` (${plural(s.tools, 'tool')})`} ${s.why}: ${s.command}`)
  sections.push({
    title: 'Fix first',
    lines: fixes.length ? fixes.map((text) => ({ kind: 'bullet' as const, text })) : [{ kind: 'text', text: 'Nothing to fix this week.' }],
  })

  return {
    where,
    sections,
    footer: `Prices as of ${PRICES_AS_OF}, at public API prices. Shares are estimates from token counts; measured figures come from the plan's weekly meter.`,
  }
}

export function renderText(d: ReportData): string {
  const out: string[] = ['longhaul report', '']
  for (const s of d.sections) {
    out.push(s.title)
    for (const l of s.lines) out.push(l.kind === 'bullet' ? `- ${l.text}` : l.kind === 'sub' ? `    ${l.text}` : `  ${l.text}`)
    out.push('')
  }
  out.push(d.footer)
  return out.join('\n')
}
