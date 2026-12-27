import { fixture, event, count, item, test, assert } from './fixture.mjs'

test('only a verified task boundary can trigger early compaction, and failed checks or later changes disarm it', t => {
  const { rows, run } = fixture(t)
  const status = () => {
    const r = run(['status','--json'])
    assert.equal(r.status, 0, r.stderr)
    return JSON.parse(r.stdout)
  }
  rows(event('task_started', { turn_id: 't1' }), count(22000), count(198000, 180000))
  assert.equal(status().guard.reason, null)
  const check = (command, code) => item('CommandExecution', {command: ['powershell.exe','-Command', command], status: code ? 'failed' : 'completed', exit_code: code})
  rows(check('Write-Output "npm test"', 0))
  assert.equal(status().guard.reason, null)
  rows(check('npm test', 0))
  assert.equal(status().guard.reason, 'task-done')
  rows(check('npm test', 1))
  assert.equal(status().guard.reason, null)
  rows(check('npm test', 0),item('FileChange',{ changes: { 'app.js': {} }, status: 'completed' }))
  assert.equal(status().guard.reason, null)
  rows(check('git commit -m done', 0))
  assert.equal(status().guard.reason, 'task-done')
  rows(event('task_started',{turn_id:'t2'}),count(202000))
  assert.equal(status().guard.reason, null)
})

test('limits scale down with the actual window and a compact that barely shrinks never loops', t => {
  const { rows, run } = fixture(t)
  const status = () => {
    const r = run(['status','--json'])
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  rows(count(238000,220000))
  const {guard} = status()
  assert.equal(guard.soft,150000)
  assert.equal(guard.hard,232560)
  assert.equal(guard.reason,'hard-limit')
  rows({type:'compacted', payload:{}},count(230000),count(238000))
  assert.equal(status().guard.reason,null)
  rows(count(0,0))
  assert.equal(status().context,238000)
})

test('read-only report never double bills totals across resumes, rate-only events and compactions',t=>{
  const { rows, run } = fixture(t)
  const a = count(30000,20000)
  const b = count(30000,20000,60000)
  rows(a,a,b,event('token_count',{info:null}),item('ContextCompaction',{}),{type:'compacted',payload:{}},count(20000,0,80000))
  const r = run(['report','--json'])
  assert.equal(r.status,0,r.stderr)
  const s = JSON.parse(r.stdout).sessions[0]
  assert.equal(s.steps,3)
  assert.equal(s.tokens.input,80000)
  assert.equal(s.tokens.cached,40000)
  assert.equal(s.compactions.length,1)
  assert.equal(s.compactions[0].after,20000)
})

test('the first event in a partial transcript cannot authorize an automatic request', t=>{
  const {rows,run}=fixture(t)
  rows(count(244000),item('CommandExecution',{command:'npm test',exit_code:0,status:'completed'}))
  rows(event('task_started', {turn_id:'t2'}), { type: 'session_meta', payload: {id:'different'}})
  const r=run(['status','--json'])
  assert.equal(r.status,0,r.stderr)
  assert.equal(JSON.parse(r.stdout).guard.reason,null)
})
