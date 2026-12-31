import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { claudeProvider } from '../src/agents/local-claude.js'
import type { ProviderTurn } from '../src/agents/local-provider.js'

// Stdio fixture for Claude Code 2.1.358. Never invokes a real provider.
const fixture = `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
const emit = value => console.log(JSON.stringify(value))
const log = value => fs.appendFileSync('received', JSON.stringify(value)+'\\n')
if (args[0] === '--version') {
  console.log('2.1.358 (Claude Code)')
} else if (args[0] === 'auth') {
  emit({ loggedIn: false })
} else {
  log(args)
  const session_id = args[args.indexOf(args.includes('--resume') ? '--resume' : '--session-id')+1]
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const value = JSON.parse(line)
    log(value)
    if (value.type==='control_request') {
      emit({type:'control_response',response:{request_id:value.request_id,subtype:'success',
        response:{claude_code_version:'2.1.358',current_permission_mode:'default'}}})
    } else if (value.type==='user') {
      const text = value.message.content.at(-1).text
      emit({type:'system',subtype:'init',permissionMode:'default',session_id:text==='stale'?'another':session_id})
      if (text==='question')return emit({type:'control_request',request_id:'pick',request:{subtype:'can_use_tool',
        tool_name:'AskUserQuestion',input:{questions:[{header:'Plan',question:'Which?',options:[{label:'First'},{label:'Next'}],multiSelect:false}]}}})
      if (text==='limited') {
        emit({type:'rate_limit_event',session_id,rate_limit_info:{rateLimitType:'five_hour',utilization:1,resetsAt:2000000000}})
        emit({type:'assistant',error:'rate_limit',session_id,message:{id:'msg',content:[]}})
        return emit({type:'result',session_id,subtype:'success',is_error:true})
      }
      if (text==='crash') process.exit(1)
      emit({type:'control_request',request_id:'ask',request:{subtype:'can_use_tool',input:{file_path:'demo'},tool_name:text==='other'?'Bash':'Write'}})
    } else {
      const delta = {type:'stream_event',api_message_id:'msg',uuid:'event',session_id,
        event:{type:'content_block_delta',index:0,delta:{type:'text_delta',text:'o'}}}
      emit(delta)
      emit(delta)
      emit({type:'assistant',session_id,message:{id:'msg',content:[{type:'text',text:'ok'}]}})
      emit({type:'rate_limit_event',session_id,rate_limit_info:{rateLimitType:'seven_day',utilization:0.84,resetsAt:2000000000}})
      emit({type:'result',session_id,subtype:'success',is_error:false,usage:{input_tokens:4,output_tokens:2}})
    }
  })
}
`

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function setup(text = 'hello') {
  const cwd = mkdtempSync(join(tmpdir(), 'pitter-claude-'))
  dirs.push(cwd)
  const command = join(cwd, 'cli.cjs')
  writeFileSync(command, fixture, { mode: 0o700 })
  // Windows cannot execute a script by its shebang. Keep the same stdin and stdout pipes.
  const provider = process.platform === 'win32' ? claudeProvider(process.execPath, [command]) : claudeProvider(command)
  const controller = new AbortController()
  const turn = {
    cwd,
    sessionId: 'chat',
    text,
    files: [{ name: 'demo.txt', path: join(cwd, 'demo.txt'), image: false }],
    connected: vi.fn<(id: string) => void>(),
    started: vi.fn(),
    item: vi.fn(),
    approve: vi.fn(async () => 'decline'),
    quota: vi.fn(),
    usage: vi.fn(),
    signal: controller.signal,
  } satisfies ProviderTurn
  const received = () =>
    readFileSync(join(cwd, 'received'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  return { provider, turn, received, controller }
}

describe('Claude stdio', () => {
  it('returns answers to AskUserQuestion without approving a file operation', async () => {
    const { turn, provider, received } = setup('question')
    const question = vi.fn(async () => [{ questionId: '0', optionIds: ['1'] }])
    await provider.run({ ...turn, question })
    expect(question).toHaveBeenCalledWith('pick', [expect.objectContaining({ text: 'Which?' })])
    expect(received().at(-1)).toMatchObject({
      type: 'control_response',
      response: {
        request_id: 'pick',
        response: { behavior: 'allow', updatedInput: { answers: { 'Which?': 'Next' } } },
      },
    })
    expect(turn.approve).not.toHaveBeenCalled()
  })
  it('reports a structured limit error with the provider reset window', async () => {
    const { provider, turn } = setup('limited')
    await expect(provider.run(turn)).rejects.toThrow('usage limit')
    expect(turn.quota).toHaveBeenCalledWith([{ kind: 'session', usedPercent: 100, resetsAt: 2000000000000 }])
  })
  it('requires credentials and a qualified executable', async () => {
    expect(await setup().provider.available()).toBe(false)
    expect(await claudeProvider(process.execPath).available()).toBe(false)
  })
  it('uses the same conversation, streams each revision once and sends a single decision', async () => {
    const { provider, turn, received } = setup()
    await provider.run(turn)
    const id = turn.connected.mock.calls[0]![0]
    const [args, , prompt, response] = received()
    expect(args).toEqual(
      expect.arrayContaining([
        '--restricted',
        '--permission-mode',
        'manual',
        '--session-id',
        id,
        '--add-dir',
        turn.cwd,
      ]),
    )
    expect(prompt.session_id).toBe(id)
    expect(turn.started).toHaveBeenCalledWith(prompt.uuid)
    const { name, path } = turn.files[0]!
    expect(prompt.message.content[0].text).toBe('Attached file: ' + JSON.stringify({ name, path }))
    expect(turn.approve).toHaveBeenCalledOnce()
    expect(response.response.response.behavior).toBe('deny')
    expect(turn.item.mock.calls.map(([item]) => [item.id, item.revision, item.text])).toEqual([
      ['msg:0', 1, 'o'],
      ['msg:0', 2, 'ok'],
    ])
    expect(turn.quota).toHaveBeenCalledWith([{ kind: 'weekly', usedPercent: 84, resetsAt: 2000000000000 }])
    expect(turn.usage).toHaveBeenCalledWith({ input: 4, output: 2 })
    turn.approve.mockResolvedValue('accept')
    await provider.run({ ...turn, providerId: id })
    expect(received()[4]).toEqual(expect.arrayContaining(['--resume', id]))
    expect(received().at(-1).response.response).toEqual({ behavior: 'allow', updatedInput: { file_path: 'demo' } })
  })
  it('denies unsupported tools even with an accepting caller', async () => {
    const { provider, turn, received } = setup('other')
    turn.approve.mockResolvedValue('accept')
    await provider.run(turn)
    expect(turn.approve).not.toHaveBeenCalled()
    expect(received().at(-1).response.response.behavior).toBe('deny')
  })
  it.each(['stale', 'crash'])('stops on %s without retrying or granting permission', async (text) => {
    const { provider, turn, received } = setup(text)
    await expect(provider.run({ ...turn, providerId: crypto.randomUUID() })).rejects.toThrow()
    expect(received().filter((frame) => frame.type === 'user')).toHaveLength(1)
    expect(turn.approve).not.toHaveBeenCalled()
  })
  it('stops a pending request on cancellation without sending an approval', async () => {
    const { provider, turn, received, controller } = setup()
    turn.approve.mockImplementation(() => {
      controller.abort()
      return new Promise(() => {})
    })
    await expect(provider.run(turn)).rejects.toMatchObject({ name: 'AbortError' })
    expect(received().at(-1).type).toBe('user')
  })
})

it('limits Claude to the chat MCP endpoints', async () => {
  const { provider, turn, received } = setup()
  const url = 'http://127.0.0.1:1234/demo'
  await provider.run({ ...turn, mcpServers: [{ name: 'docs', url }] })
  const args = received()[0]
  expect(args).toContain('--strict-mcp-config')
  expect(JSON.parse(args[args.indexOf('--mcp-config') + 1])).toEqual({ mcpServers: { docs: { type: 'http', url } } })
})
