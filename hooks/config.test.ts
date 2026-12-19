import { test, expect } from 'claude-code/testing'
import { readConfig } from './config'

test('defaults', async () => {
  expect(readConfig({})).toEqual({
    guardMode: 'auto', classifierMode: 'auto', budgetMode: 'auto',
    healthMode: 'auto', mcpMode: 'off',
    softLimit: 150000, hardLimit: 300000, rulesFile: '',
    trimMode: 'auto', keepSkills: ['superpowers:*'],
  })
})
test('soft limit is clamped', async () => {
  expect(readConfig({ soft_limit: 50000 }).softLimit).toBe(100000)
  expect(readConfig({ soft_limit: 2000000 }).softLimit).toBe(1000000)
})
test('hard limit must exceed soft', async () => {
  expect(readConfig({ hard_limit: 120000, soft_limit: 150000 }).hardLimit).toBe(300000)
  expect(readConfig({ hard_limit: 120000, soft_limit: 400000 }).hardLimit).toBe(450000)
  expect(readConfig({ hard_limit: 900000, soft_limit: 1000000 }).hardLimit).toBe(1000000)
})
test('bad mode falls back', async () => {
  expect(readConfig({ guard_mode: 'loud' }).guardMode).toBe('auto')
})
test('rules_file is a trimmed string, empty when unset or not a string', async () => {
  expect(readConfig({ rules_file: ' /r/rules.json ' }).rulesFile).toBe('/r/rules.json')
  expect(readConfig({ rules_file: 7 }).rulesFile).toBe('')
})
test('mcp_mode is on only when set to on', async () => {
  expect(readConfig({}).mcpMode).toBe('off')
  expect(readConfig({ mcp_mode: 'on' }).mcpMode).toBe('on')
  expect(readConfig({ mcp_mode: 'auto' }).mcpMode).toBe('off')
})
test('trim_mode is auto unless set to off', async () => {
  expect(readConfig({}).trimMode).toBe('auto')
  expect(readConfig({ trim_mode: 'off' }).trimMode).toBe('off')
  expect(readConfig({ trim_mode: 'ask' }).trimMode).toBe('auto')
})
test('keep_skills is a comma-separated list, superpowers:* when unset', async () => {
  expect(readConfig({}).keepSkills).toEqual(['superpowers:*'])
  expect(readConfig({ trim_mode: 'off', keep_skills: 'saver, superpowers:*' }).keepSkills).toEqual(['saver', 'superpowers:*'])
  expect(readConfig({ keep_skills: '' }).keepSkills).toEqual([])
})
