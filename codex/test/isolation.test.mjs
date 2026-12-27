import { test, fixture, assert } from './fixture.mjs'
import { join } from 'node:path'
import { readFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

test('the plugin passes through the chosen Codex profile to the MCP subprocess',()=>{
  const server=JSON.parse(readFileSync(new URL('../mcp.json',import.meta.url),'utf8')).mcpServers.longhaul
  assert.ok(server.env_vars?.includes('CODEX_HOME'))
  assert.ok(!server.env_vars.some(name=>/KEY|SECRET|TOKEN/.test(name)))
})

test('the footer honors the native hard limit even if the TUI passes the raw context window',t=>{
  const {run}=fixture(t)
  const data={id:1,method:'resources/read',jsonrpc:'2.0',params:{uri:'ui://longhaul/footer',_meta:{
    'com.openai/codex-statusline-state':{thread:{id:'fixture',usage:{context:{context_window_size:272000,used_tokens:60000}}}}
  }}}
  const out=run(['serve'],JSON.stringify(data)+'\n')
  assert.match(out.stdout,/60k\/233k/)
})

test('the optional meter-only package cannot register a command hook on startup', t=>{
  const {home}=fixture(t)
  const dest=join(home,'minimal')
  const result=spawnSync(process.execPath,[fileURLToPath(new URL('../stage.mjs',import.meta.url)),dest,'--no-hooks'],{encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
  const dir=join(dest,'plugins','longhaul')
  const manifest=JSON.parse(readFileSync(join(dir,'.codex-plugin','plugin.json'),'utf8'))
  assert.equal(manifest.hooks,undefined)
  assert.ok(manifest.mcpServers)
  for(const name of ['codex/hooks.json','codex/hook.mjs','hooks/hooks.json','hooks.json']) assert.ok(!existsSync(join(dir,name)))
})
