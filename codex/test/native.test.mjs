import { test, fixture, assert, id, event, count, item } from './fixture.mjs'

test('native end-of-turn compaction rounds up to the nearest supported whole percent',t=>{
  const {run,settings} = fixture(t)
  const plan = (...args) => JSON.parse(run(['run','--dry-run',...args]).stdout).overrides
  assert.ok(plan().includes('model_post_turn_compact_threshold_percent=59'))
  settings({soft_limit:100000,hard_limit:200000})
  assert.ok(plan().includes('model_post_turn_compact_threshold_percent=39'))
  assert.ok(!plan('-c','model_post_turn_compact_threshold_percent=0').some(s=>s.startsWith('model_post_turn')))
  settings({guard_mode:'ask'})
  assert.deepEqual(plan(),[])
})

test('idle meter shows a verified task boundary in ask mode and clears it when work resumes', t=>{
  const {run,rows,settings}=fixture(t)
  settings({guard_mode:'ask'})
  rows(event('task_started',{turn_id:'t1'}),count(25000),count(205000),
    item('CommandExecution',{command:'npm test',exit_code:0,status:'completed'}),event('task_complete',{turn_id:'t1'}))
  const request = (state,i) => JSON.stringify({id:i, jsonrpc:'2.0', method:'resources/read',params:{uri:'ui://longhaul/footer', _meta:{
    'com.openai/codex-statusline-state':{thread:{id,agent:{state},usage:{context:{used_tokens:205000,context_window_size:258400}}}}
  }}})
  const lines=run(['serve'],['ready','working'].map(request).join('\n')+'\n').stdout.trim().split('\n')
  assert.match(lines[0],/\/compact/)
  assert.doesNotMatch(lines[1],/\/compact/)
  settings({guard_mode:'off'})
  assert.doesNotMatch(run(['serve'],request('ready',1)+'\n').stdout,/\/compact/)
})

test('first prompt can be classified before Codex opens its rollout file, without reading another thread',t=>{
  const {hook}=fixture(t)
  const args={transcript_path:null,model:'gpt-6.3-astra',prompt:'Run tests'}
  assert.match(hook('UserPromptSubmit',args).hookSpecificOutput?.additionalContext ?? '',/gpt-6-luna/)
  assert.deepEqual(hook('UserPromptSubmit',{...args,agent_id:'child'}),{})
  assert.deepEqual(hook('SessionStart',{source:'compact',transcript_path:null}),{})
})

test('first idle measurement surfaces large startup cost once and compact notices count actual drops',t=>{
  const {run,rows}=fixture(t)
  rows(event('task_started',{turn_id:'t1'}), count(80000),event('task_complete',{turn_id:'t1'}))
  const request = (n,i) => JSON.stringify({id:i,jsonrpc:'2.0',method:'resources/read',params:{uri:'ui://longhaul/footer',_meta:{
    'com.openai/codex-statusline-state':{thread:{id,agent:{state:'ready'},usage:{context:{used_tokens:n,context_window_size:258400}}}}
  }}})
  const read = n=>run(['serve'],request(n,1)+'\n').stdout
  assert.match(read(80000),/longhaul health/i)
  rows(count(205000),{type:'compacted',payload:{}},count(32000))
  assert.match(read(32000),/205k.*32k/)
})
