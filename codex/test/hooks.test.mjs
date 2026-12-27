import { test, fixture, assert, event, count, item } from './fixture.mjs'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const context = r => r.hookSpecificOutput?.additionalContext ?? ''
const model = 'gpt-6.3-astra'

test('plugin points Codex at its own hooks, MCP server and skill without changing Claude hooks', () => {
  const read = path => JSON.parse(readFileSync(new URL('../../' + path, import.meta.url), 'utf8'))
  const manifest = read('.codex-plugin/plugin.json')
  assert.equal(manifest.name,'longhaul')
  const hooks = read(manifest.hooks).hooks
  assert.deepEqual(Object.keys(hooks).sort(), ['SessionStart','UserPromptSubmit'])
  assert.equal(hooks.SessionStart[0].matcher,'compact')
  assert.ok(!hooks.Stop)
  const server = read(manifest.mcpServers).mcpServers.longhaul
  assert.equal(server.cwd, './codex')
  assert.deepEqual(server.args, ['./index.mjs','serve'])
  assert.ok(readFileSync(new URL('../../' + manifest.skills + 'report/SKILL.md',import.meta.url),'utf8').includes('name: report'))
  assert.deepEqual(read('hooks/hooks.json').modules,['./register.tsx'])
})

test('bilingual classifier respects judgment, worker sessions, explicit limits and delegation permissions', t => {
  const {hook,rows} = fixture(t)
  const submit = (prompt, options = {}) => hook('UserPromptSubmit', { model, prompt, ...options })
  const r = submit('corre las pruebas de la librería')
  assert.equal(r.hookSpecificOutput?.hookEventName,'UserPromptSubmit')
  assert.match(context(r),/gpt-6-luna/)
  assert.match(context(r),/allowed|permitted/i)
  assert.match(context(r),/review/i)
  assert.doesNotMatch(context(r),/librería/)
  assert.match(context(submit('Find occurrences of foobar')), /gpt-6-luna/)
  for (const prompt of ['revisa la seguridad y corre las pruebas','find authorization failures','run tests without subagents',
    'ejecuta las pruebas sin delegar','qué opinas del diseño','normal message','run tests but use gpt-6.2-sol only']) {
    assert.deepEqual(submit(prompt), {})
  }
  assert.deepEqual(submit('run the tests',{model:'gpt-6-luna'}),{})
  assert.deepEqual(submit('run the tests',{agent_id:'child'}),{})
  rows(event('turn_aborted'))
  assert.deepEqual(submit('run the tests',{model:'unknown'}),{})
})

test('ask, off and custom model settings operate locally and never block the prompt', t => {
  const {hook, settings, home} = fixture(t)
  settings({classifier_mode:'ask',worker_model:'gpt-6.2-sol'})
  const result = hook('UserPromptSubmit',{ model, prompt:'run tests' })
  assert.match(context(result), /ask/i)
  assert.match(context(result), /gpt-6.2-sol/)
  assert.equal(result.decision,undefined)
  settings({classifier_mode:'off'})
  assert.deepEqual(hook('UserPromptSubmit',{model,prompt:'run tests'}),{})
  assert.deepEqual(readdirSync(join(home,'longhaul')),['settings.json'])
})

test('after compact only recent and pinned skill names survive, without file contents or untrusted shell text', t => {
  const {hook,rows,settings} = fixture(t)
  const read = (name, code = 0) => item('CommandExecution',{command:['pwsh','-Command','Get-Content -Raw "C:/pkg/skills/'+name+'/SKILL.md"'],exit_code:code,status:code?'failed':'completed',aggregated_output:'private_body'})
  const compact = {type:'compacted',payload:{message:'private_summary'}}
  rows(read('early'),read('pinned'),compact,count(25000),read('recent'),read('bad',1),
    item('CommandExecution',{command:['echo','C:/pkg/skills/fake/SKILL.md'],exit_code:0}), compact)
  settings({keep_skills:'pinned'})
  const after = hook('SessionStart',{source:'compact'})
  assert.equal(after.hookSpecificOutput?.hookEventName,'SessionStart')
  assert.match(context(after),/recent/)
  assert.match(context(after),/pinned/)
  assert.doesNotMatch(context(after),/private_|early|bad|fake|C:\//)
  assert.deepEqual(hook('SessionStart',{source:'startup'}),{})
  settings({trim_mode:'off'})
  assert.deepEqual(hook('SessionStart',{source:'compact'}),{})
})

test('new-task signal uses the measured floor, never blocks or rewrites user input, and is silent after a compact',t=>{
  const {rows,hook,settings} = fixture(t)
  rows(event('task_started',{turn_id:'t1'}),count(25000),count(220000))
  const prompt = 'Otra cosa, vamos a analizar un proyecto nuevo.'
  const submit = () => hook('UserPromptSubmit',{prompt, model})
  const signal = submit()
  assert.match(context(signal),/compact/i)
  assert.equal(signal.decision,undefined)
  assert.doesNotMatch(context(signal),/proyecto/)
  settings({guard_mode:'off'})
  assert.deepEqual(submit(),{})
  settings({})
  rows({type:'compacted',payload:{}},count(30000))
  assert.deepEqual(submit(),{})
})

test('malformed input and background events exit zero without side effects or approval spam', t=>{
  const {run,hook,rows} = fixture(t)
  const invalid = run(['hook'], '{')
  assert.equal(invalid.status,0)
  assert.deepEqual(JSON.parse(invalid.stdout || '{}'),{})
  rows(event('task_started',{turn_id:'t1'}),count(249000),event('turn_aborted',{turn_id:'t1'}))
  for (const name of ['Stop','PostToolUse','UserPromptSubmit','SessionStart']) assert.deepEqual(hook(name,{}),{})
})
