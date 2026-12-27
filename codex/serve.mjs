import { snapshot, format } from './report.mjs'
import { render } from './budget.mjs'
import { readSettings } from './settings.mjs'

const uri = 'ui://longhaul/footer'
const mimeType = 'application/json'
const inputSchema = { type: 'object', properties: {}, additionalProperties: false }
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const meter = {
  name: 'meter', title: 'Longhaul', description: 'Show context and weekly use in the Codex footer.',
  inputSchema, annotations, _meta: { 'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: uri }] } }
}
const descriptions = {
  report: 'Summarize local Codex usage, cache reads and compactions over the last seven days.',
  health: 'Check the first request, repeated instructions and MCP announcements in local sessions.',
  mcp: 'List local MCP server call counts by project for the last 21 days.'
}
const tools = [meter, ...Object.entries(descriptions).map(([name, description]) => ({
  name, description, annotations, inputSchema
}))]
const invalid = { code: -32602, message: 'Invalid parameters' }

function respond(method, params) {
  switch (method) {
    case 'initialize':
      return { protocolVersion: '2025-06-18', capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'longhaul', version: '0.4.0' } }
    case 'ping': return {}
    case 'tools/list': return { tools }
    case 'resources/list': return { resources: [{ uri, name: 'footer', mimeType }] }
    case 'resources/templates/list': return { resourceTemplates: [] }
    case 'resources/read': {
      if (params.uri !== uri) throw invalid
      const state = params._meta?.['com.openai/codex-statusline-state']
      const tree = render(state, readSettings())
      return { contents: [{ uri, mimeType, text: JSON.stringify(tree) }] }
    }
    case 'tools/call': {
      if (!tools.some(t => t.name === params.name) || Object.keys(params.arguments ?? {}).length) throw invalid
      if (params.name !== 'meter') {
        const text = format(params.name, snapshot(params.name)).slice(0,12000)
        return { content: [{ type: 'text', text }] }
      }
      return { content: [{ type: 'text', text: 'Select Longhaul in /statusline to see your live meter.' }] }
    }
    default: throw { code: -32601, message: 'Method not found' }
  }
}

function handle(line) {
  const reply = { jsonrpc: '2.0', id: null }
  try {
    const req = JSON.parse(line)
    if (req?.jsonrpc !== '2.0' || typeof req.method !== 'string') throw { code: -32600, message: 'Invalid request' }
    if (req.id === undefined) return
    reply.id = req.id
    reply.result = respond(req.method, req.params ?? {})
  } catch (e) {
    reply.error = e instanceof SyntaxError ? { code: -32700, message: 'Parse error' }
      : Number.isInteger(e.code) ? e : { code: -32603, message: 'Longhaul could not read local usage.' }
  }
  process.stdout.write(JSON.stringify(reply) + '\n')
}

export async function serve() {
  let pending = ''
  let oversized = false
  for await (const chunk of process.stdin.setEncoding('utf8')) {
    const lines = chunk.split('\n')
    for (const [i, line] of lines.entries()) {
      if (pending.length + line.length > 1024 * 1024) oversized = true
      if (!oversized) pending += line
      if (i < lines.length - 1) {
        if (oversized || pending.trim()) handle(oversized ? '' : pending)
        pending = ''
        oversized = false
      }
    }
  }
}
