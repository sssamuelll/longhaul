import { test, fixture, assert } from './fixture.mjs'
import { join } from 'node:path'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

test('local marketplace ships only runtime files and never writes to the installed cache or auto-approves hooks', t => {
  const {home}=fixture(t)
  const target=join(home,'bundle')
  const stage = () => spawnSync(process.execPath,[fileURLToPath(new URL('../stage.mjs',import.meta.url)),target],
    {encoding:'utf8',env:{...process.env,CODEX_HOME:home}})
  const result=stage()
  assert.equal(result.status,0,result.stderr)
  const market=JSON.parse(readFileSync(join(target,'.agents/plugins/marketplace.json'),'utf8'))
  assert.equal(market.name,'longhaul')
  const dir=join(target,market.plugins[0].source.path)
  const files=readdirSync(dir,{recursive:true})
  assert.ok(files.some(f=>f.endsWith('guard.ts')))
  assert.ok(files.some(f=>f.endsWith('LICENSE')))
  assert.ok(!files.some(f=>/\.git|test|\.py|\.claude|\.tsx|config.toml|settings.json|node_modules/.test(f)))
  const report=spawnSync(process.execPath,[join(dir,'codex/index.mjs'),'report'],{cwd:home,env:{...process.env,CODEX_HOME:home},encoding:'utf8'})
  assert.equal(report.status,0,report.stderr)
  assert.ok(!readdirSync(home).includes('config.toml'))
  assert.notEqual(stage().status,0)
})
