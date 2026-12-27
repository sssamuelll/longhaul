import { test, fixture, assert, event, count, usage, item, id } from './fixture.mjs'

const footer = (run, limits=[]) => {
  const request = {jsonrpc:'2.0', id:1, method:'resources/read', params:{
    uri:'ui://longhaul/footer', _meta:{'com.openai/codex-statusline-state':{
      account:{rate_limits:limits},thread:{id,model:{display_name:'Codex'},usage:{context:{context_window_size:258400}}}
    }}
  }}
  return JSON.parse(run(['serve'], JSON.stringify(request)+'\n').stdout).result.contents[0].text
}

test('a fresh terminal labels the last known weekly reading until Codex supplies live data',t=>{
  const {run,rows}=fixture(t)
  assert.match(footer(run),/ctx .*233k/)
  const reset = Math.floor(Date.now()/1000)+5*86400
  const w = used_percent => ({used_percent,window_minutes:10080,resets_at:reset})
  rows(count(25000,0,25000,{limit_id:'codex',primary:w(54)}))
  assert.match(footer(run),/last.*week 54%/)
  const live=footer(run,[{limit_id:'codex',secondary_limit:w(82)}])
  assert.match(live,/week 82%/)
  assert.doesNotMatch(live,/last.*week 54%/)
  assert.match(footer(run,[{limit_id:'codex',primary_limit:w(101)}]),/week 101%/)
  assert.doesNotMatch(footer(run,[{limit_id:'codex',primary_limit:{...w(40),window_minutes:300}}]),/week 54%/)
})

test('old and modern usage rows in either order count a response once, including fresh sessions with no calls yet',t=>{
  const {run,rows}=fixture(t)
  rows(count(24000,15000,24000),
    {type:'token_usage_record',payload:{response_id:'first',usage:usage(24000,15000),thread_token_usage:usage(24000)}},
    count(24000,15000,24000),
    {type:'token_usage_record',payload:{response_id:'second',usage:usage(29000,23000),thread_token_usage:usage(53000)}},
    count(29000,23000,53000))
  const s=JSON.parse(run(['report','--json']).stdout).sessions[0]
  assert.equal(s.steps,2)
  assert.equal(s.tokens.input,53000)
})

test('inherited fork history does not count the parent again in a subagent session',t=>{
  const {run,rows}=fixture(t)
  const foreign={type:'token_usage_record',payload:{thread_id:'parent',response_id:'parent-response',usage:usage(44000)}}
  const own={type:'token_usage_record',payload:{thread_id:id,response_id:'child-response',usage:usage(53000)}}
  rows(foreign, count(44000),own, count(53000,0,97000))
  const s=JSON.parse(run(['report','--json']).stdout).sessions[0]
  assert.equal(s.steps,1)
  assert.equal(s.tokens.input,53000)
})

test('hook data never echoes raw paths, arguments, script text or arbitrary skill names', t=>{
  const {rows,hook}=fixture(t)
  rows(event('task_started',{turn_id:'t1'}),item('CommandExecution',{exit_code:0,status:'completed',
    command:['pwsh','-Command','Get-Content "D:/skills/bad name/SKILL.md"; Write-Output "d:/skills/private_prompt/SKILL.md"']}),
    item('CommandExecution',{exit_code:0,status:'completed',command:['cat','/plugins/cache/demo/library/1.2.3/skills/unit/SKILL.md']}),
    {type:'compacted',payload:{}})
  const out=JSON.stringify(hook('SessionStart',{source:'compact'}))
  assert.match(out,/library:unit/)
  assert.doesNotMatch(out,/private_|bad name|Write-Output|plugins\/cache/)
})

test('session report separates observed skill use and reopenings from claims about saved tokens',t=>{
  const {run,rows}=fixture(t)
  const read = item('CommandExecution',{command:['cat','/pkg/skills/frontend/SKILL.md'],status:'completed',exit_code:0})
  rows(read,count(170000),{type:'compacted',payload:{}},count(35000),read,read)
  const r=JSON.parse(run(['report','--json']).stdout)
  assert.deepEqual(r.sessions[0].skillUse,{distinct:1,reopened:1})
  assert.doesNotMatch(JSON.stringify(r),/frontend|saved/)
})
