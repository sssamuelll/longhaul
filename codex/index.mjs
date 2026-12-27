#!/usr/bin/env node
import { format, snapshot } from './report.mjs'

const [command = 'report', ...args] = process.argv.slice(2)
try {
  if (command === 'serve') {
    await (await import('./serve.mjs')).serve()
  } else if (command === 'hook') {
    await (await import('./hook.mjs')).runHook()
  } else if (command === 'run') {
    const { readSettings } = await import('./settings.mjs')
    const { run } = await import('./folders.mjs')
    run(args, readSettings())
  } else if (command === 'mcp' && args.length && args[0] !== '--json') {
    const { changeRule } = await import('./folders.mjs')
    console.log(changeRule(args))
  } else if (['report','status','health','mcp'].includes(command) && args.every(a => a === '--json')) {
    const data = snapshot(command)
    console.log(args.includes('--json') ? JSON.stringify(data) : format(command, data))
  } else {
    console.error('Use longhaul [report|health|mcp|status] [--json] or longhaul run [codex options].')
    process.exitCode = 2
  }
} catch (error) {
  if (command !== 'hook') {
    console.error(error.message)
    process.exitCode = 1
  }
}
