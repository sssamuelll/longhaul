import { test, expect } from 'claude-code/testing'
import { parseKeepSkills, keptByPattern, stubLine, trimSkills } from './skills'

// The text Claude Code attaches after a compaction, as a probe saw it on 2026-12-19 (engine 2.1.353):
// a header of two paragraphs, then one block per skill, the blocks apart by a rule between blank lines.
const HEADER =
  'The following skills were invoked EARLIER in this session (before the conversation was compacted), not on the current turn. They are shown here for context only so you remain aware of their guidelines.\n\n' +
  'IMPORTANT: Do NOT re-execute these skills or perform their one-time setup actions (e.g., scheduling, creating files) again. Only continue to apply ongoing behavioral guidelines from these skills where still relevant.\n\n'
const SEP = '\n\n---\n\n'
const block = (name: string, path: string, body: string): string => `### Skill: ${name}\nPath: ${path}\n\n${body}`
const A = block('a', 'userSettings:a', 'Base directory for this skill: /s/a\nAlways do the first thing.')
const B = block('plug:b', 'plugin:plug:b', 'Base directory for this skill: /s/b\nAlways do the second thing.')
const C = block('c', 'userSettings:c', 'Base directory for this skill: /s/c\nAlways do the third thing.\n')
const TEXT = HEADER + [A, B, C].join(SEP)
const only = (...names: string[]) => (n: string): boolean => names.includes(n)

test('trimSkills keeps the header and the kept blocks in order and names the rest on one line', async () => {
  expect(trimSkills(TEXT, only('a', 'c'))).toEqual({
    kind: 'trimmed',
    text: HEADER + A + SEP + C + SEP + stubLine(['plug:b']),
    trimmed: ['plug:b'],
    removedChars: B.length,
  })
})

test('trimSkills with every skill kept is unchanged', async () => {
  expect(trimSkills(TEXT, () => true)).toEqual({ kind: 'unchanged' })
})

test('trimSkills with no skill kept leaves the header and the line', async () => {
  expect(trimSkills(TEXT, () => false)).toEqual({
    kind: 'trimmed',
    text: HEADER + SEP + stubLine(['a', 'plug:b', 'c']),
    trimmed: ['a', 'plug:b', 'c'],
    removedChars: A.length + B.length + C.length,
  })
})

test('trimSkills on text without blocks is unparsed', async () => {
  for (const text of ['', 'hello', HEADER, `${HEADER}### Skill: \nPath: userSettings:x\n\nbody`])
    expect(trimSkills(text, () => false)).toEqual({ kind: 'unparsed' })
})

test('a ### Skill: line inside a body without a Path: line after it stays in the body', async () => {
  const doc = block('doc', 'userSettings:doc', 'A block starts like this:\n### Skill: fake\nand then its body.')
  const r = trimSkills(HEADER + [doc, B].join(SEP), only('doc'))
  expect(r).toEqual({ kind: 'trimmed', text: HEADER + doc + SEP + stubLine(['plug:b']), trimmed: ['plug:b'], removedChars: B.length })
})

test('CRLF text trims like LF text', async () => {
  const crlf = (s: string): string => s.replace(/\n/g, '\r\n')
  expect(trimSkills(crlf(TEXT), only('a', 'c'))).toEqual({
    kind: 'trimmed',
    text: crlf(HEADER + A + SEP + C + SEP) + stubLine(['plug:b']),
    trimmed: ['plug:b'],
    removedChars: crlf(B).length,
  })
})

test('a body with Windows line endings between Unix separators trims the same', async () => {
  const win = block('win', 'userSettings:win', 'first line\r\nsecond line\r\n')
  const r = trimSkills(HEADER + [win, B, C].join(SEP), only('plug:b', 'c'))
  expect(r).toEqual({ kind: 'trimmed', text: HEADER + B + SEP + C + SEP + stubLine(['win']), trimmed: ['win'], removedChars: win.length })
})

test('stubLine is the approved copy', async () => {
  expect(stubLine(['x', 'y'])).toBe(
    'Also used earlier in this session and left out to save context: `x`, `y`. If the current work still follows one of them, open it again with the Skill tool.',
  )
})

test('keptByPattern errs toward keeping', async () => {
  expect(keptByPattern('superpowers:brainstorming', ['superpowers:*'])).toBe(true)
  expect(keptByPattern('superpowers:brainstorming', ['brainstorming'])).toBe(true)
  expect(keptByPattern('saver', ['Saver'])).toBe(true)
  expect(keptByPattern('artifact-design', ['superpowers:*', 'saver'])).toBe(false)
  expect(keptByPattern('superpowers-x', ['superpowers:*'])).toBe(false)
})

test('parseKeepSkills reads a comma-separated list', async () => {
  expect(parseKeepSkills(' a, b ,,c ')).toEqual(['a', 'b', 'c'])
  expect(parseKeepSkills('')).toEqual([])
  expect(parseKeepSkills(undefined)).toEqual(['superpowers:*'])
})
