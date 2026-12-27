// Explicit integration test. The CLI talks to a single local fixture with no account or API key.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createInterface } from 'node:readline'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { nativeLimits } from '../settings.mjs'

const run = promisify(execFile)
const cli = process.platform === 'win32' ?
  [process.execPath, join(process.env.APPDATA,'npm/node_modules/@openai/codex/bin/codex.js')] : ['codex']
const literal = s => JSON.stringify(s)
const decoder = new TextDecoder()

async function inspect(options) {
  const sub = spawn(cli[0],[...cli.slice(1),'app-server','--stdio','--strict-config'],{
    env:options.env,cwd:options.cwd,stdio:['pipe','pipe','pipe'],windowsHide:true
  })
  let err = ''
  sub.stderr.on('data',d=> {err+=String(d).slice(0,400)})
  const close=once(sub,'close')
  const timer = setTimeout(()=>sub.kill(),30000)
  const send = msg => sub.stdin.write(JSON.stringify(msg)+'\n')
  const calls = [
    ['hooks/list',{cwds:[options.cwd]}],
    ['skills/list',{cwds:[options.cwd],forceReload:true}],
    ['mcpServerStatus/list',{limit:100}],
    ['config/read',{includeLayers:false}]
  ]
  const results = new Map()
  try {
    send({id:0,method:'initialize',params:{clientInfo:{name:'longhaul_test',version:'1.0'},capabilities:{experimentalApi:true}}})
    for await(const line of createInterface({input:sub.stdout})) {
      const row = JSON.parse(line)
      if (row.id == null) continue
      assert.equal(row.error,undefined,JSON.stringify(row.error))
      if (row.id === 0) {
        send({method:'initialized',params:{}})
        calls.forEach(([method,params],i)=>send({id:i+1,method,params}))
      } else {
        results.set(calls[row.id-1][0],row.result)
        if (results.size === calls.length) break
      }
    }
  } finally {
    sub.stdin.end()
    await close
    clearTimeout(timer)
  }
  assert.equal(results.size,calls.length,err.slice(-600))
  return {
    hooks:results.get('hooks/list').data[0].hooks.filter(h=>h.pluginId==='longhaul@longhaul'),
    skills:results.get('skills/list').data[0].skills.filter(s=>s.name==='longhaul:report'),
    mcp:results.get('mcpServerStatus/list').data.find(s=>s.name==='longhaul'),
    config:results.get('config/read').config
  }
}

function provider(attempts) {
  return createServer(async (req,res)=>{
    if (req.method !== 'POST' || !req.url.startsWith('/v1/responses')) {
      res.writeHead(404).end()
      return
    }
    const chunks=[]
    for await (const chunk of req) chunks.push(chunk)
    const raw = decoder.decode(Buffer.concat(chunks))
    attempts.push({endpoint:req.url, classifier:raw.includes('gpt-6-luna subagent'), type:req.headers['content-encoding']})
    const n=attempts.length
    if (n>3) { res.writeHead(400).end(); return }
    const id='resp_fixture_'+n
    const output=[{type:'message',role:'assistant',id:'msg_'+n,status:'completed',content:[{type:'output_text',text:'OK',annotations:[]}]}]
    const input_tokens = n === 1 ? 180000 : 30000
    const response={id,object:'response',model:'gpt-6.3-astra',status:'completed',output,usage:{
      input_tokens,input_tokens_details:{cached_tokens:1000},output_tokens:3,output_tokens_details:{reasoning_tokens:0},total_tokens:input_tokens+3
    }}
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'})
    for (const msg of [
      {type:'response.created',response:{id,object:'response',status:'in_progress'}},
      {type:'response.output_item.added',output_index:0,item:{...output[0],status:'in_progress',content:[]}},
      {type:'response.output_text.delta',item_id:output[0].id,output_index:0,content_index:0,delta:'OK'},
      {type:'response.output_item.done',output_index:0,item:output[0]},
      {type:'response.completed',response}
    ]) res.write('event: '+msg.type+'\ndata: '+JSON.stringify(msg)+'\n\n')
    res.end()
  })
}

test('Codex loads an isolated install, checks both hooks and compacts a synthetic response after the turn', {timeout:110000}, async t=>{
  const dir=mkdtempSync(join(process.env.LOCALAPPDATA || homedir(),'.longhaul-smoke-'))
  const home=join(dir,'profile')
  const cwd=join(dir,'project')
  const source=join(dir,'marketplace')
  const cfg=join(home,'config.toml')
  mkdirSync(cwd)
  mkdirSync(home)
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:3}))
  const attempts=[]
  const local=provider(attempts)
  local.listen(0,'127.0.0.1')
  await once(local,'listening')
  t.after(()=>local.close())
  const env = {CODEX_HOME:home, HOME:dir, USERPROFILE:dir, TERM:'dumb'}
  for (const name of ['PATH','SystemRoot','TEMP','TMP','ComSpec','PATHEXT','WINDIR','ProgramFiles','LOCALAPPDATA','APPDATA','LANG']) {
    if (process.env[name]) env[name]=process.env[name]
  }
  const opts={env,cwd,timeout:40000,maxBuffer:2**20,windowsHide:true}
  const codex=(...args)=>{
    const task=run(cli[0],[...cli.slice(1),...args],opts)
    task.child.stdin.end()
    return task
  }
  await run(process.execPath,[fileURLToPath(new URL('../stage.mjs',import.meta.url)),source],opts)
  const native=nativeLimits({})
  writeFileSync(cfg,[
    'model = "gpt-6.3-astra"','model_provider = "fixture"','model_context_window = 272000',
    'model_auto_compact_token_limit = '+native.model_auto_compact_token_limit,
    'model_post_turn_compact_threshold_percent = '+native.model_post_turn_compact_threshold_percent,
    '[analytics]','enabled = false',
    '[model_providers.fixture]','name = "Longhaul test"','wire_api = "responses"',
    'base_url = "http://127.0.0.1:'+local.address().port+'/v1"','requires_openai_auth = false',
    'request_max_retries = 0','stream_max_retries = 0',
    '[marketplaces.longhaul]','source_type = "local"','source = '+literal(source),
    '[tui]','status_line_provider = {server = "longhaul", tool = "meter"}',
    '[projects.'+literal(cwd)+']','trust_level = "trusted"',''
  ].join('\n'))
  await codex('plugin','add','longhaul@longhaul','--json')
  const before=await inspect(opts)
  assert.equal(before.skills[0]?.enabled,true)
  assert.equal(before.hooks.length,2)
  assert.equal(before.config.model_post_turn_compact_threshold_percent,59)
  assert.deepEqual(before.config.tui.status_line_provider,{server:'longhaul',tool:'meter'})
  assert.deepEqual(Object.keys(before.mcp?.tools ?? {}).sort(),['health','mcp','meter','report'],before.mcp?.toolsError)
  // These approvals exist only in the throwaway test profile for this repository's two command fixtures.
  for(const h of before.hooks) {
    assert.ok(['userPromptSubmit','sessionStart'].includes(h.eventName))
    assert.equal(h.trustStatus,'untrusted')
    const [trusted,content]=h.currentHash.split('/')
    appendFileSync(cfg,'\n[hooks.state.'+literal(h.key)+']\ntrusted_hash = '+literal(trusted)+'\ntrusted_content_hash = '+literal(content)+'\n')
  }
  const after=await inspect(opts)
  assert.ok(after.hooks.every(h=>h.trustStatus==='trusted'))
  const result=await codex('exec','--json','--skip-git-repo-check','--sandbox','read-only','Run tests')
  t.diagnostic('Local requests '+JSON.stringify(attempts))
  assert.doesNotMatch(result.stderr,/Hook failed|hook approval required|failed to start/i)
  assert.ok(attempts[0]?.classifier, 'classifier missing from the first input')
  const paths=readdirSync(join(home,'sessions'),{recursive:true}).filter(p=>p.endsWith('.jsonl'))
  const rollout=readFileSync(join(home,'sessions',paths[0]),'utf8').trim().split('\n').map(l=>JSON.parse(l))
  assert.equal(rollout.filter(r=>r.type==='compacted').length,1, 'expected exactly one native post-turn compaction')
  assert.equal(attempts.length,2)

  const short=await codex('exec','--json','--skip-git-repo-check','--sandbox','read-only','Run tests and review security')
  assert.doesNotMatch(short.stderr,/Hook failed|hook approval required|failed to start/i)
  assert.equal(attempts.length,3,'a short reply should not trigger another summary')
  assert.equal(attempts[2].classifier,false,'review and security stay on the main model')
  const later=readdirSync(join(home,'sessions'),{recursive:true}).filter(p=>p.endsWith('.jsonl') && !paths.includes(p))
  assert.equal(later.length,1)
  const rows=readFileSync(join(home,'sessions',later[0]),'utf8').trim().split('\n').map(l=>JSON.parse(l))
  assert.ok(!rows.some(r=>r.type==='compacted'))
})
