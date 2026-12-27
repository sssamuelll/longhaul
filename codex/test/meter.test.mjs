import { test, fixture, assert, id, count } from './fixture.mjs'

const uri = 'ui://longhaul/footer'
const ctx = { context_window_size: 258400, used_tokens: 142200 }
const state = (windows = []) => ({
  thread: { id, model: { display_name: 'GPT-6', reasoning_level: 'high' }, workspace: { cwd: 'C:\\home\\app' }, usage: { context: ctx } },
  account: { rate_limits: windows }
})
const footer = s => ['resources/read',{ uri, _meta: { 'com.openai/codex-statusline-state': s } }]
function call(run, ...messages) {
  const request = messages.map(([method, params = {}], i) => JSON.stringify({ jsonrpc: '2.0', method, params,
    id: method.startsWith('notifications/') ? undefined : i })).join('\n') + '\n'
  const result = run(['serve'], request)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  return result.stdout.trim().split('\n').map(s => JSON.parse(s))
}
const tree = r => JSON.parse(r.result.contents[0].text)
const rendered = node => typeof node === 'string' ? node : node.children.map(rendered).join(' ')

test('Codex discovers the footer over MCP, notifications are silent and each read uses the live thread', t => {
  const {run} = fixture(t)
  const replies = call(run, ['initialize'], ['notifications/initialized'], ['tools/list'], ['resources/list'], footer(state()), footer({}))
  assert.deepEqual(replies.map(r=>r.id), [0,2,3,4,5])
  assert.deepEqual(replies[0].result.capabilities, { tools:{}, resources:{} })
  const tool = replies[1].result.tools.find(t => t.name === 'meter')
  assert.deepEqual(tool._meta['openai/ui'].entrypoints, [{type:'statusline', resourceUri:uri}])
  assert.equal(replies[2].result.resources[0].uri, uri)
  const row = tree(replies[3])
  assert.equal(row.type,'row')
  assert.equal(row.props.wrap,'wrap')
  assert.equal(row.props.rowGap,0)
  assert.match(rendered(row),/GPT-6.*app.*142k.*233k/i)
  assert.doesNotMatch(rendered(tree(replies[4])), /142k|GPT-6|app|0%/)
})

test('only the 7-day Codex snapshot sets the week, with today measured from the local day boundary', t => {
  const {run, rows} = fixture(t)
  const yesterday = new Date()
  yesterday.setHours(0,0,0,0)
  const reset = Math.floor(yesterday.valueOf() / 1000) + 3 * 86400
  const weekly = used_percent => ({ window_minutes:10080, used_percent, resets_at:reset })
  rows({ ...count(30000, 0, 30000, {limit_id:'codex', primary:weekly(45)}), timestamp:new Date(yesterday-3000).toISOString() })
  const data = state([{ limit_id:'another', primary_limit:weekly(99) },
    {limit_id:'codex', primary_limit:{...weekly(94),window_minutes:300}, secondary_limit:weekly(63)}])
  const [a,b] = call(run, footer(data), footer(state([{limit_id:'codex', primary_limit:{...weekly(42),window_minutes:300}}])))
  const text = rendered(tree(a))
  assert.match(text,/week 63%/i)
  assert.match(text,/today 18%.*\d+%/i)
  assert.doesNotMatch(text,/99%|94%|home/)
  assert.doesNotMatch(rendered(tree(b)),/week 42%|today 42%/i)
  assert.match(a.result.contents[0].text,/#4FBFAF/i)
  assert.match(a.result.contents[0].text,/#A58AE8/i)
  assert.match(a.result.contents[0].text,/#D6B16E/i)
})

test('weekly resets, unavailable daily data and disabled meters never turn into invented daily usage',t=>{
  const {run, settings} = fixture(t)
  const now = Math.floor(Date.now()/1000)
  const w = resets_at => state([{limit_id:'codex',primary_limit:{window_minutes:10080,used_percent:30,resets_at}}])
  const [expired, unknown] = call(run,footer(w(now - 1)),footer(w(now + 2*86400)))
  assert.doesNotMatch(rendered(tree(expired)),/week 30%|today 30%/)
  assert.doesNotMatch(rendered(tree(unknown)),/today 30%/)
  settings({ budget_mode:'off' })
  const [off] = call(run,footer(w(now + 2*86400)))
  assert.match(rendered(tree(off)),/GPT-6/)
  assert.doesNotMatch(rendered(tree(off)),/week|today|142k/i)
})

test('MCP never executes a shell, accepts paths or exposes a mutating action', t => {
  const {run} = fixture(t)
  const [a,b,c,d] = call(run,['resources/read',{uri:'file:///etc/passwd'}],['tools/call',{name:'compact'}],
    ['exec'], ['tools/call',{name:'report',arguments:{path:'C:\\secret'}}])
  assert.equal(a.error.code,-32602)
  assert.equal(b.error.code,-32602)
  assert.equal(c.error.code,-32601)
  assert.equal(d.error.code,-32602)
})
test('all three readings and the pace fit before the workspace name in an 80-column terminal',t=>{
  const {run}=fixture(t)
  const data=state([{limit_id:'codex',primary_limit:{window_minutes:10080,used_percent:14,
    resets_at:Math.floor(Date.now()/1000)+7*86400-10}}])
  data.thread.workspace.cwd = '/work/a-very-long-project-name'
  data.thread.model.display_name = 'GPT-6.3 Astra'
  data.thread.model.reasoning_level = 'persistent'
  const [reply] = call(run,footer(data))
  const row=tree(reply)
  const visible=row.children.map(rendered).join(' '.repeat(row.props.gap)).slice(0,74)
  assert.match(visible,/ctx 142k\/233k.*week 14%.*today 14%\/\d+%.*resets \w{3}/)
  assert.match(rendered(row),/GPT-6.3 Astra.*a-very-long-project-name/)
})
