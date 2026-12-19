import type { Mode } from './config'

export type TurnFacts = {
  committed: boolean
  testsPassed: boolean
  editedAfterTests: boolean
  todosDone: boolean
  editedFiles: string[]
}

export const emptyFacts = (): TurnFacts => ({
  committed: false,
  testsPassed: false,
  editedAfterTests: false,
  todosDone: false,
  editedFiles: [],
})

const COMMIT = /\bgit\s+(?:-C\s+\S+\s+)?commit\b|\bgh\s+pr\s+(?:create|merge)\b/
const TEST_RUN =
  /\b(npm|pnpm|yarn|bun)\s+(run\s+)?test(?::\S+)?\b|\b(?:npx\s+|uv\s+run\s+|python3?\s+-m\s+)?(?:pytest|vitest|jest)\b|\bcargo\s+test\b|\bgo\s+test\b|\bclaude\s+plugin\s+test\b/
const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit']

export function observeTool(
  f: TurnFacts,
  use: { tool: string; input: Record<string, unknown>; isError?: true },
): TurnFacts {
  const input = use?.input && typeof use.input === 'object' ? use.input : {}
  const next = { ...f, editedFiles: [...f.editedFiles] }
  if (use?.tool === 'Bash' && typeof input.command === 'string') {
    if (use.isError) {
      if (TEST_RUN.test(input.command)) next.testsPassed = false
    } else {
      if (COMMIT.test(input.command)) next.committed = true
      if (TEST_RUN.test(input.command)) {
        next.testsPassed = true
        next.editedAfterTests = false
      }
    }
  } else if (EDIT_TOOLS.includes(use?.tool) && typeof input.file_path === 'string' && input.file_path) {
    if (next.testsPassed) next.editedAfterTests = true
    if (!next.editedFiles.includes(input.file_path)) next.editedFiles.push(input.file_path)
  } else if (use?.tool === 'TodoWrite' && Array.isArray(input.todos)) {
    const todos = input.todos as { status?: unknown }[]
    next.todosDone = todos.length > 0 && todos.every((t) => t?.status === 'completed')
  }
  return next
}

export const isTaskDone = (f: TurnFacts): boolean =>
  f.committed || (f.testsPassed && !f.editedAfterTests) || f.todosDone

// Phrases are matched on lowercased text with accents stripped and curly apostrophes
// straightened. Anchored so they do not fire mid-sentence in an ongoing task.
const NEW_TASK_PHRASES = [
  /\bwhat('?s| is) next\b/,
  /\bnow let's\b/,
  /\banother thing\b/,
  /\bnew task\b/,
  /^(the )?next task\b/,
  /^(y ahora )?que sigue\b/,
  /\botra cosa\b/,
  /\bnueva tarea\b/,
  /^(la )?siguiente tarea\b/,
]
// Issue/PR references: "#12" (2+ digits), "PR 12", "issue 12", ".../pull/12", ".../issues/12".
const REF = /#(\d{2,})\b|\b(?:pr|issue)\s*#?\s*(\d+)|\/(?:pull|issues)\/(\d+)/gi
const CSS_CONTEXT = /\b(colou?r|background|border|fill|stroke|shadow|hex|css|font|padding|margin)\b/i

const norm = (s: string) => s.replace(/[‘’]/g, "'").toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
const refs = (s: string) =>
  new Set(
    [...s.matchAll(REF)]
      .filter((m) => !(m[1] && /^(\d{3}|\d{6})$/.test(m[1]) && CSS_CONTEXT.test(s)))
      .map((m) => m[1] ?? m[2] ?? m[3]),
  )
const words = (s: string) => new Set(norm(s).match(/[a-zñ]{3,}/g) ?? [])

export function isNewTask(text: string, recent: string[]): boolean {
  const t = norm(text)
  if (NEW_TASK_PHRASES.some((r) => r.test(t))) return true
  if (!recent.length) return false
  const seen = new Set(recent.flatMap((p) => [...refs(p)]))
  if (seen.size && [...refs(text)].some((r) => !seen.has(r))) return true
  const w = words(text)
  if (w.size < 5) return false
  const comparable = recent.map(words).filter((r) => r.size >= 5)
  if (!comparable.length) return false
  // ponytail: Jaccard on the whole word set; good enough for a heuristic signal.
  return comparable.every((r) => [...w].filter((x) => r.has(x)).length / new Set([...w, ...r]).size < 0.1)
}

// What writing a summary costs in output tokens, and the growth per step assumed until the session
// has measured its own. The measured growth is kept within GROWTH_MIN..GROWTH_MAX.
export const SUMMARY_OUT = 8_000
export const GROWTH_DEFAULT = 2_000
export const GROWTH_MIN = 500
export const GROWTH_MAX = 10_000
export const GROWTH_MIN_STEPS = 5

// Context added per main step since the segment started (the session's first step or the first step
// after a compaction). A default until enough steps have been seen.
export function growthPerStep(ctx: number, segStart: number, steps: number): number {
  if (steps < GROWTH_MIN_STEPS) return GROWTH_DEFAULT
  return Math.min(GROWTH_MAX, Math.max(GROWTH_MIN, (ctx - segStart) / steps))
}

// True when compacting from ctx down to landing is expected to pay for itself: the tokens it frees
// have to outweigh writing the summary and re-caching the shrunken conversation.
export function paysBack(ctx: number, landing: number, growth: number): boolean {
  // ponytail: 2 * landing counts the whole landing as re-written though the system prompt and tools stay cached, so it errs toward compacting later.
  return ctx - landing >= Math.sqrt(20 * growth * (0.1 * ctx + 5 * SUMMARY_OUT + 2 * landing))
}

// At the hard limit any real gain is enough. This minimum only keeps a conversation that cannot
// shrink from compacting at every turn end.
export const HARD_MIN_GAIN = 20_000
// What a summary and the messages kept with it add on top of the session's start load.
export const SUMMARY_EST = 45_000

export type GuardAction = 'none' | 'compact-before-prompt' | 'compact-at-turn-end' | 'ask'

export function guardDecision(i: {
  mode: Mode
  ctx: number
  soft: number
  hard: number
  at: 'turn-end' | 'prompt'
  taskDone: boolean
  newTask: boolean
  declinedThisTask: boolean
  declinedHard: boolean
  floor?: number // context of the first step after the last compaction; 0 before the first one
  startCtx?: number // what the session loads before any work, measured at its first step
  growth?: number // context added per main step since the segment started; absent = GROWTH_DEFAULT
}): GuardAction {
  if (i.mode === 'off' || i.ctx < i.soft) return 'none'
  const floor = i.floor ?? 0
  if (i.ctx >= i.hard) {
    if (i.ctx - floor < HARD_MIN_GAIN) return 'none' // only a measured floor counts here, never an estimate
  } else if (!paysBack(i.ctx, floor || (i.startCtx ?? 0) + SUMMARY_EST, i.growth ?? GROWTH_DEFAULT)) return 'none'
  if (i.at === 'prompt') return i.mode === 'auto' && i.newTask ? 'compact-before-prompt' : 'none'
  if (i.ctx >= i.hard) return i.mode === 'auto' ? 'compact-at-turn-end' : i.declinedHard ? 'none' : 'ask'
  if (!i.taskDone) return 'none'
  return i.mode === 'auto' ? 'compact-at-turn-end' : i.declinedThisTask ? 'none' : 'ask'
}
