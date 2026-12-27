#!/usr/bin/env node
// Freeze only the reviewed runtime. Repository edits must not change an installed hook's contents.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../',import.meta.url))
const files = [
  '.codex-plugin/plugin.json', 'LICENSE',
  'codex/hooks.json','codex/mcp.json','codex/skills/report/SKILL.md',
  ...['budget','files','folders','health','history','hook','index','report','serve','settings'].map(name=>'codex/'+name+'.mjs'),
  ...['budget','classifier','duplicates','folders','guard','rules','skills'].map(name=>'hooks/'+name+'.ts')
]

const withoutHooks = process.argv[3] === '--no-hooks'
if (process.argv.length !== (withoutHooks ? 4 : 3)) {
  throw new Error('Use node codex/stage.mjs <new directory> [--no-hooks].')
}
const target = resolve(process.argv[2])
const dir = join(target,'plugins','longhaul')
mkdirSync(dirname(target), {recursive:true})
mkdirSync(target, {mode:0o700})
for (const path of files) {
  if (withoutHooks && ['codex/hooks.json','codex/hook.mjs','hooks/skills.ts'].includes(path)) continue
  const dst = join(dir,path)
  mkdirSync(dirname(dst), {recursive:true})
  if (withoutHooks && path === '.codex-plugin/plugin.json') {
    const manifest = JSON.parse(readFileSync(join(root,path),'utf8'))
    delete manifest.hooks
    writeFileSync(dst,JSON.stringify(manifest,null,2)+'\n')
  } else copyFileSync(join(root,path),dst)
}

const marketplace = {
  name:'longhaul',
  plugins:[{
    name:'longhaul',
    source:{source:'local',path:'./plugins/longhaul'},
    policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},
    category:'Developer Tools'
  }]
}
const index = join(target,'.agents','plugins','marketplace.json')
mkdirSync(dirname(index), {recursive:true})
writeFileSync(index,JSON.stringify(marketplace,null,2)+'\n')
console.log('Longhaul marketplace ready in ' + target)
