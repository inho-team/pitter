import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { antigravityProvider, geminiProvider } from '../src/agents/local-gemini.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'

const sessionId = randomUUID()
const provider = geminiProvider()
let cwd: string
let abort: AbortController
let turn: ProviderTurn

// Drive the real stdio boundary with a child that has no provider credentials or network calls.
const fixture = String.raw`
const send=msg=>console.log(JSON.stringify({jsonrpc:'2.0',...msg}))
const mode=process.env.FIXTURE
const agy=process.argv[1].endsWith('/agy')
const agentInfo=agy && mode!=='wrong-agent'?{name:'Antigravity ACP Server',version:mode==='unknown-version'?'1.0.0':'1.6.4'}:{name:'gemini-cli'}
const sessionId=process.env.SESSION
const modes={currentModeId:mode==='unsafe'?'auto_edit':'default'}
const update=update=>send({method:'session/update',params:{sessionId,update}})
const chunk=text=>update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}})
let prompt
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
  const {method,params,id,result}=JSON.parse(line)
  require('node:fs').appendFileSync('received',line+'\n')
  if(method==='initialize') {
    if(process.argv.slice(2).join(' ')!==(agy?'acp':'--acp --approval-mode default')) process.exit(1)
    send({id,result:{protocolVersion:1,agentInfo,agentCapabilities:{loadSession:mode!=='no-load'}}})
  } else if(method==='session/load'){
    if(params.sessionId!==sessionId) process.exit(1)
    chunk('history')
    if(mode==='stale') send({id,error:{code:-1,message:'private'}})
    else if(mode==='mismatch') send({id,result:{sessionId:require('node:crypto').randomUUID(),modes}})
    else send({id,result:{sessionId:agy&&mode!=='missing-id'?sessionId:undefined,modes}})
  } else if(method==='session/new' && mode==='unauthenticated'){
    send({id,error:{code:-32000,message:'private'}})
  } else if(method==='session/new'){
    if(mode==='foreign') send({method:'session/update',params:{sessionId:require('node:crypto').randomUUID(),update:{sessionUpdate:'user_message_chunk'}}})
    send({id,result:{sessionId,modes:mode==='no-mode'?undefined:modes}})
  } else if(method==='session/set_mode'||method==='session/set_model'){
    if(mode==='changed') update({sessionUpdate:'current_mode_update',currentModeId:'auto'})
    if(mode==='config') update({sessionUpdate:'config_option_update',configOptions:[{id:'mode',currentValue:'accept-edits'}]})
    send({id,result:{}})
  } else if(method==='session/prompt'){
    prompt=id
    if(mode==='crash') process.exit(1)
    send({id:'ask',method:'session/request_permission',params:{
      sessionId,toolCall:{title:'Edit file',toolCallId:'edit',content:[{type:'diff',path:'file.txt',oldText:'Old',newText:'New'}]},
      options:agy && mode!=='wrong-options'?[
        {kind:'allow_once',optionId:'allow',name:'Allow'},
        {kind:'reject_once',optionId:'deny',name:'Deny'}
      ]:[
        {kind:'allow_always',optionId:'proceed_always',name:'Always'},
        {kind:'allow_once',optionId:'proceed_once',name:'Allow'},
        {kind:'reject_once',optionId:'cancel',name:'Reject'}
      ]
    }})
  } else if(id==='ask'){
    if(result.outcome.optionId===(agy?'allow':'proceed_once')){
      update({sessionUpdate:'tool_call',toolCallId:'edit',title:'Edit file',status:'in_progress'})
      update({sessionUpdate:'tool_call_update',toolCallId:'edit',status:'completed'})
    }
    chunk('Hello')
    chunk(' there')
    send({id:prompt,result:{stopReason:'end_turn',_meta:{quota:{token_count:{input_tokens:5,output_tokens:3}}}}})
  } else process.exit(1)
})
`

beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'gemini-'))
  writeFileSync(join(cwd, 'gemini'), '#!' + process.execPath + '\n' + fixture, { mode: 0o700 })
  vi.stubEnv('PATH', cwd)
  vi.stubEnv('SESSION', sessionId)
  abort = new AbortController()
  turn = {
    cwd,
    sessionId: 'pitter',
    text: 'Test',
    files: [],
    signal: abort.signal,
    connected: vi.fn(),
    started: vi.fn(),
    item: vi.fn(),
    approve: vi.fn(async () => 'cancel'),
    usage: vi.fn(),
  }
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(cwd, { recursive: true, force: true })
})
function received() {
  return readFileSync(join(cwd, 'received'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
}

const localTest = test.skipIf(process.platform === 'win32')
localTest('binds a new session, sends a file, waits for denial and reports complete revisions and usage', async () => {
  expect(await provider.available()).toBe(true)
  turn.files = [{ path: join(cwd, 'file.txt'), name: 'file.txt', image: false }]
  turn.model = 'example'
  await provider.run(turn)
  expect(turn.connected).toHaveBeenCalledWith(sessionId)
  expect(turn.connected).toHaveBeenCalledBefore(vi.mocked(turn.started))
  const sent = received()
  expect(sent.map((m) => m.method)).toEqual([
    'initialize',
    'session/new',
    'session/set_mode',
    'session/set_model',
    'session/prompt',
    undefined,
  ])
  expect(sent[4].params).toMatchObject({
    sessionId,
    prompt: [
      { type: 'text', text: 'Test' },
      { type: 'resource_link', uri: 'file://' + join(cwd, 'file.txt') },
    ],
  })
  expect(vi.mocked(turn.approve).mock.calls[0]?.[0].approval).toMatchObject({
    detail: 'file.txt\nOld\nNew',
    options: [{ id: 'proceed_once' }, { id: 'cancel' }],
  })
  expect(sent[5].result.outcome).toEqual({ outcome: 'selected', optionId: 'cancel' })
  const items = vi.mocked(turn.item).mock.calls.map(([item]) => item)
  expect(items).toMatchObject([
    { revision: 1, text: 'Hello' },
    { id: items[0]?.id, revision: 2, text: 'Hello there' },
  ])
  expect(turn.usage).toHaveBeenCalledWith({ input: 5, output: 3 })
})
localTest('loads only the requested conversation, ignores history and approves a single edit', async () => {
  turn.providerId = sessionId
  turn.approve = async () => 'proceed_once'
  await provider.run(turn)
  expect(received()[1]).toMatchObject({ method: 'session/load', params: { sessionId } })
  expect(turn.connected).toHaveBeenCalledWith(sessionId)
  const items = vi.mocked(turn.item).mock.calls.map(([item]) => item)
  expect(items).toMatchObject([
    { tool: { state: 'running' } },
    { id: items[0]?.id, revision: 2, tool: { state: 'completed' } },
    { text: 'Hello' },
    { text: 'Hello there' },
  ])
})
localTest.each(['stale', 'mismatch', 'unsafe'])('refuses %s before sending any user text', async (mode) => {
  vi.stubEnv('FIXTURE', mode)
  turn.providerId = sessionId
  await expect(provider.run(turn)).rejects.toThrow(/^Could not continue/)
  expect(turn.started).not.toHaveBeenCalled()
  expect(received().map((m) => m.method)).toEqual(['initialize', 'session/load'])
})
localTest('never retries a prompt after a crash', async () => {
  vi.stubEnv('FIXTURE', 'crash')
  await expect(provider.run(turn)).rejects.toThrow()
  expect(received().filter((m) => m.method === 'session/prompt')).toHaveLength(1)
})
localTest('rejects persistent approval even if the caller asks for it', async () => {
  turn.approve = async () => 'proceed_always'
  await provider.run(turn)
  expect(received().at(-1).result.outcome).toEqual({ outcome: 'cancelled' })
})
localTest('interrupts a pending permission without answering', async () => {
  turn.approve = () => {
    abort.abort()
    return new Promise(() => {})
  }
  await expect(provider.run(turn)).rejects.toThrow()
  expect(received().some((m) => m.id === 'ask')).toBe(false)
  expect(received().at(-1)).toMatchObject({ method: 'session/cancel', params: { sessionId } })
})
test('never treats latest or a numeric index as a conversation ID', async () => {
  for (const providerId of ['latest', '1']) await expect(provider.run({ ...turn, providerId })).rejects.toThrow()
  expect(turn.started).not.toHaveBeenCalled()
})

localTest('does not send a prompt or echo the CLI error when sign-in is missing', async () => {
  vi.stubEnv('FIXTURE', 'unauthenticated')
  await expect(provider.run(turn)).rejects.toThrow(/^Could not continue/)
  expect(turn.connected).not.toHaveBeenCalled()
  expect(received().map((m) => m.method)).toEqual(['initialize', 'session/new'])
})

const agy = antigravityProvider()
function installAgy() {
  writeFileSync(join(cwd, 'agy'), '#!' + process.execPath + '\n' + fixture, { mode: 0o700 })
}

localTest('uses only agy, binds the session and resumes it without replaying history', async () => {
  expect(await agy.available()).toBe(false)
  installAgy()
  expect(await agy.available()).toBe(true)
  turn.approve = vi.fn(async () => 'deny')
  await agy.run(turn)
  expect(turn.connected).toHaveBeenCalledWith(sessionId)
  expect(received().at(-1).result.outcome).toEqual({ outcome: 'selected', optionId: 'deny' })
  turn.approve = async () => 'allow'
  turn.item = vi.fn()
  await agy.run({ ...turn, providerId: sessionId })
  expect(received()).toContainEqual(
    expect.objectContaining({ method: 'session/load', params: expect.objectContaining({ sessionId }) }),
  )
  expect(received().at(-1).result.outcome).toEqual({ outcome: 'selected', optionId: 'allow' })
  expect(vi.mocked(turn.item).mock.calls.map(([item]) => item)).toMatchObject([
    { tool: { state: 'running' } },
    { tool: { state: 'completed' } },
    { text: 'Hello' },
    { text: 'Hello there' },
  ])
})
localTest.each([
  'wrong-agent',
  'unknown-version',
  'no-load',
  'unsafe',
  'no-mode',
  'foreign',
  'changed',
  'config',
  'missing-id',
  'mismatch',
  'stale',
])('blocks unsafe Antigravity handshake %s before the prompt', async (mode) => {
  installAgy()
  vi.stubEnv('FIXTURE', mode)
  if (['missing-id', 'mismatch', 'stale'].includes(mode)) turn.providerId = sessionId
  await expect(agy.run(turn)).rejects.toThrow(/^Could not continue/)
  expect(turn.started).not.toHaveBeenCalled()
  expect(received().some((m) => m.method === 'session/prompt')).toBe(false)
})
localTest('refuses unsupported Antigravity effort and mismatched permission options', async () => {
  installAgy()
  await expect(agy.run({ ...turn, effort: 'medium' })).rejects.toThrow()
  expect(turn.connected).not.toHaveBeenCalled()
  vi.stubEnv('FIXTURE', 'wrong-options')
  await agy.run(turn)
  expect(turn.approve).not.toHaveBeenCalled()
  expect(received().at(-1).result.outcome).toEqual({ outcome: 'cancelled' })
})
localTest('cancels a pending Antigravity permission without approving it', async () => {
  installAgy()
  turn.approve = async () => {
    abort.abort()
    return 'allow'
  }
  await expect(agy.run(turn)).rejects.toThrow()
  expect(received().some((m) => m.id === 'ask')).toBe(false)
  expect(received().at(-1)).toMatchObject({ method: 'session/cancel', params: { sessionId } })
})
