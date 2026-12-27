import { test, fixture, assert } from './fixture.mjs'
import { join } from 'node:path'
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'

test('folder restrictions are opt-in and applied only to a child process with the selected working directory',t=>{
  const {home,run} = fixture(t)
  const cfg = '[mcp_servers.board]\ncommand = "node"\n[mcp_servers.docs]\ncommand = "node"\n'
  writeFileSync(join(home,'config.toml'),cfg)
  const site = join(home,'_wt','site-redesign')
  const other = join(home,'website')
  for (const dir of [site,other]) mkdirSync(dir,{recursive:true})
  const dry = (...args) => {
    const r = run(['run','--dry-run',...args])
    assert.equal(r.status,0,r.stderr)
    return JSON.parse(r.stdout)
  }
  assert.equal(run(['mcp','board','only','site']).status,0)
  assert.deepEqual(dry('-C',other).held,[])
  assert.match(run(['mcp']).stdout,/board.*only site/i)
  assert.equal(run(['mcp','mode','on']).status,0)
  assert.deepEqual(dry('--cd',site).held,[])
  assert.deepEqual(dry('--cd='+other).held,['board'])
  assert.deepEqual(dry('-C',other).overrides.filter(o=>o.startsWith('mcp_servers')),['mcp_servers.board.enabled=false'])
  assert.equal(run(['mcp','docs','off']).status,0)
  assert.deepEqual(dry('-C',site).held,['docs'])
  assert.deepEqual(dry('-C',other).held,['board','docs'])
  assert.equal(run(['mcp','docs','here']).status,0)
  assert.ok(!dry().held.includes('docs'))
  assert.equal(run(['mcp','docs','everywhere']).status,0)
  assert.deepEqual(dry('-C',site).held,[])
  assert.equal(readFileSync(join(home,'config.toml'),'utf8'),cfg)
})

test('rules reject protected names, invalid paths and config injection without damaging other settings',t=>{
  const {home,run,settings} = fixture(t)
  settings({guard_mode:'ask',keep_skills:'abc'})
  for (const args of [['codex_apps','off'],['longhaul','off'],['codex_tui','off'],['x.y','off'],['a=b','off'],
    ['__proto__','only','evil'],['board','only','~/foo'],['board','only','relative/path'],['board','only'],['board','off','extra']]) {
    const r = run(['mcp',...args])
    assert.notEqual(r.status,0, JSON.stringify(args))
  }
  assert.equal(run(['mcp','unknown','off']).status,0)
  assert.equal(run(['mcp','mode','on']).status,0)
  const plan=JSON.parse(run(['run','--dry-run','some private_prompt']).stdout)
  assert.deepEqual(plan.held,[])
  assert.doesNotMatch(JSON.stringify(plan),/private_prompt/)
  assert.equal(JSON.parse(readFileSync(join(home,'longhaul','settings.json'))).guard_mode,'ask')
  const path=join(home,'longhaul','settings.json')
  writeFileSync(path,'{broken')
  assert.notEqual(run(['mcp','mode','off']).status,0)
  assert.equal(readFileSync(path,'utf8'),'{broken')
})

test('launcher preserves an explicit native threshold, guard off and explicit user overrides', t=>{
  const {home,run,settings} = fixture(t)
  const plan = (...args) => JSON.parse(run(['run','--dry-run',...args]).stdout).overrides
  assert.ok(plan().includes('model_auto_compact_token_limit=232560'))
  assert.deepEqual(plan('-c','model_auto_compact_token_limit=110000'),[])
  settings({guard_mode:'off'})
  assert.deepEqual(plan(),[])
  settings({guard_mode:'ask'})
  assert.deepEqual(plan(),[])
  settings({guard_mode:'auto',hard_limit:180000})
  assert.ok(plan().includes('model_auto_compact_token_limit=180000'))
  writeFileSync(join(home,'config.toml'),'model_auto_compact_token_limit = 160000\n')
  assert.deepEqual(plan(),[])
})
