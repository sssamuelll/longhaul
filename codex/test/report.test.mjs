import { test, fixture, assert, event, count, item } from './fixture.mjs'

const shared = 'Never print private_prompt or any user text anywhere in the output.'
const meta = [
  { type:'world_state',payload:{full:true,state:{
    host_skills:{body:'- one: (file: r0/one/SKILL.md)\n- two: (file: r1/two/SKILL.md)\n'},
    tools:{mcp__board:'A private_description',mcp__docs__fetch:'read',mcp__docs__save:'write',other:'not mcp'}
  }}},
  { type:'response_item', payload:{role:'user',type:'message',content:[{type:'input_text',text:'# AGENTS.md instructions for /work/board\n<INSTRUCTIONS>\n'+shared+'\n</INSTRUCTIONS>'}]}},
  { type:'response_item', payload:{role:'user',type:'message',content:[{type:'input_text',text:'# AGENTS.md instructions for /work/board/sub\n<INSTRUCTIONS>\n'+shared+'\n</INSTRUCTIONS>'}]}},
  event('task_started',{turn_id:'t1'}),
  item('UserMessage',{content:[{type:'text',text:'run tests for private_prompt'}]}),
  count(25000,18000),
  item('McpToolCall',{server:'board',tool:'open'}),
  item('SubAgentActivity',{kind:'started',model:'gpt-6-luna'}),
  item('SubAgentActivity',{kind:'finished',model:'gpt-6-luna'}),
  count(200000,190000,225000),
  { type:'compacted', payload:{message:'private_summary'} },
  count(29541,10000,254541)
]

test('weekly report explains token types, workers and observed compactions without billing guesses',t=>{
  const {run, rows} = fixture(t)
  rows(...meta)
  const {stdout,status} = run([])
  assert.equal(status,0)
  assert.match(stdout,/board/i)
  assert.match(stdout,/input/i)
  assert.match(stdout,/cached/i)
  assert.match(stdout,/output/i)
  assert.match(stdout,/compaction/i)
  assert.match(stdout,/200k.*30k/)
  assert.match(stdout,/gpt-6-luna.*1/)
  assert.doesNotMatch(stdout,/\$|private_|saved|\/work/)
  const r = JSON.parse(run(['report','--json']).stdout)
  assert.equal(r.tokens.input,254541)
  assert.equal(r.tokens.cached,218000)
  assert.equal(r.sessions[0].agents['gpt-6-luna'],1)
  assert.equal(r.sessions[0].opportunities,1)
  assert.deepEqual(r.sessions[0].compactions[0],{before:200000,after:29541})
})

test('health separates first request from local estimates, finds duplicates and counts deferred namespaces',t=>{
  const {run,rows} = fixture(t)
  rows(...meta)
  const result = run(['health','--json'])
  assert.equal(result.status,0,result.stderr)
  const r = JSON.parse(result.stdout)
  assert.equal(r.firstInput,25000)
  assert.equal(r.skills.count,2)
  assert.equal(r.instructions.count,2)
  assert.equal(r.duplicate.lines,1)
  assert.equal(r.servers.docs.namespaces,2)
  assert.ok(r.servers.docs.estimate>0)
  assert.equal(r.servers.docs.calls,0)
  assert.equal(r.servers.board.calls,1)
  assert.doesNotMatch(result.stdout,/private_|work|<INSTRUCTIONS>/)
  const human = run(['health']).stdout
  assert.match(human,/25k.*first request|first request.*25k/i)
  assert.match(human,/estimat/i)
  assert.match(human,/docs/)
  assert.match(human,/repeated/i)
})

test('report honors seven days, excludes outdated tool usage and never attributes old startup costs to a new week', t => {
  const {run,rows} = fixture(t)
  const timestamp = new Date(Date.now() - 9*86400000).toISOString()
  rows({...count(23000,0),timestamp}, {...item('McpToolCall',{server:'old'}),timestamp}, count(30000,20000,53000))
  const s = JSON.parse(run(['report','--json']).stdout).sessions[0]
  assert.equal(s.steps,1)
  assert.equal(s.tokens.input,30000)
  assert.equal(s.firstInput,null)
  assert.deepEqual(s.mcp,{})
})

test('MCP returns local summaries and plain longhaul prompts select read-only actions',t=>{
  const {run,hook,rows} = fixture(t)
  rows(...meta)
  const names = ['report','health','mcp']
  const result = run(['serve'], names.map((name,id)=>JSON.stringify({jsonrpc:'2.0',id,method:'tools/call',params:{name,arguments:{}}})).join('\n')+'\n')
  assert.equal(result.status,0,result.stderr)
  assert.doesNotMatch(result.stdout,/private_|\btoken_usage_record\b/)
  const replies = result.stdout.trim().split('\n').map(l=>JSON.parse(l))
  for (const [id,name] of names.entries()) {
    assert.match(replies[id].result?.content?.[0]?.text ?? '', /board|docs/)
    assert.match(hook('UserPromptSubmit',{ prompt:name==='report'?'longhaul':'longhaul '+name }).hookSpecificOutput?.additionalContext ?? '',new RegExp(name,'i'))
  }
})
