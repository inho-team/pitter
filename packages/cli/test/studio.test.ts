import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

const cli = ['video', 'studio']
const episode = '/p/krill/src/episode.json'
const revision = 'a'.repeat(64)
const image = 'data:image/png;base64,aQ=='

test('studio commands use the local video API and resolve episode paths', async () => {
  const r = rig({ reply: { image } })
  for (const args of [
    ['cursor', 'episode.json', '--revision', revision, '--actor', 'A', '--at', '1'],
    ['open', 'episode.json'],
    ['poll', 'episode.json', '--since', '0'],
    ['preview', 'episode.json', '--revision', revision, '--at', '1.25'],
    [
      'propose',
      'episode.json',
      '--revision',
      revision,
      '--actor',
      'editor',
      '--target',
      'line',
      '--index',
      '0',
      '--field',
      'narration',
      '--value',
      'New words.',
    ],
  ])
    expect(await run([...cli, ...args, '--json'], r.io)).toBe(0)
  expect(r.calls.map((c) => c.body)).toEqual([
    { action: 'cursor', episode, revision, actor: 'A', at: 1 },
    { action: 'open', episode },
    { action: 'poll', episode, since: 0 },
    { action: 'preview', episode, revision, at: 1.25 },
    {
      action: 'propose',
      episode,
      revision,
      actor: 'editor',
      edit: { target: 'line', index: 0, field: 'narration', value: 'New words.' },
    },
  ])
  expect(r.calls.every((c) => c.method === 'POST' && c.url.endsWith('/cli/v1/video/studio') && c.auth)).toBe(true)
})

test('studio rejects approval and malformed input before sending', async () => {
  const r = rig()
  for (const args of [['approve'], ['preview', '--at', '0'], ['poll', '--since', '-1']]) {
    expect(await run([...cli, ...args, 'episode.json'], r.io)).toBe(2)
  }
  expect(r.calls).toHaveLength(0)
})

const rpc = (method: string, id?: number, params?: unknown) => JSON.stringify({ jsonrpc: '2.0', id, method, params })
const tool = (id: number, name: string, args: unknown) => rpc('tools/call', id, { name, arguments: args })
test('MCP responds before EOF, ignores notifications, and sends preview as image content', async () => {
  const r = rig({ reply: { image } })
  r.io.lines = async function* () {
    yield rpc('initialize', 0, { protocolVersion: '2025-06-18' })
    expect(JSON.parse(r.out()).result.protocolVersion).toBe('2025-06-18')
    yield rpc('notifications/initialized')
    yield rpc('tools/list', 1)
    yield tool(2, 'studio_preview', { episode, revision, at: 0 })
    yield rpc('ping', 3)
  }
  expect(await run([...cli, 'mcp'], r.io)).toBe(0)
  const messages = r
    .out()
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  expect(messages.map((m) => m.id)).toEqual([0, 1, 2, 3])
  expect(messages[1].result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
    'studio_cursor',
    'studio_open',
    'studio_poll',
    'studio_preview',
    'studio_propose',
  ])
  expect(messages[2].result.content).toEqual([{ type: 'image', mimeType: 'image/png', data: 'aQ==' }])
  expect(r.calls.map((c) => c.body)).toEqual([{ action: 'preview', episode, revision, at: 0 }])
})

test('MCP does not expose review, direct edits, undo, or action injection', async () => {
  const edit = { target: 'scene', index: 0, field: 'heading', value: 'Title' }
  const proposal = { episode, revision, actor: 'editor', edit }
  const r = rig({
    stdin: [
      '{',
      tool(1, 'studio_review', { episode, revision, id: 'p1', accept: true }),
      tool(2, 'studio_open', { episode, action: 'undo', revision }),
      tool(3, 'studio_edit', { episode, revision, edit }),
      tool(4, 'studio_undo', { episode, revision }),
      tool(5, 'studio_propose', proposal),
    ].join('\n'),
    reply: { code: 'conflict', message: 'Revision changed.' },
    status: 409,
  })
  expect(await run([...cli, 'mcp'], r.io)).toBe(0)
  const messages = r
    .out()
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  expect(messages.slice(0, -1).map((m) => m.error.code)).toEqual([-32700, -32602, -32602, -32602, -32602])
  expect(messages.at(-1).result).toEqual({ isError: true, content: [{ type: 'text', text: 'Revision changed.' }] })
  expect(r.calls.map((c) => c.body)).toEqual([{ action: 'propose', ...proposal }])
})

test('cursor forwards a complete live draft from the CLI and MCP', async () => {
  const r = rig({ reply: {} })
  const edit = { target: 'line', field: 'gain_db', index: 1, value: '-6' }
  const draft = { episode, revision, actor: 'Mix', at: 5, edit }
  expect(
    await run(
      [
        ...cli,
        'cursor',
        'episode.json',
        '--revision',
        revision,
        '--actor',
        'Mix',
        '--at',
        '5',
        '--target',
        'line',
        '--index',
        '1',
        '--field',
        'gain_db',
        '--value=-6',
        '--json',
      ],
      r.io,
    ),
  ).toBe(0)
  const m = rig({ stdin: tool(1, 'studio_cursor', draft), reply: {} })
  expect(await run([...cli, 'mcp'], m.io)).toBe(0)
  for (const rig of [r, m]) expect(rig.calls[0]?.body).toEqual({ ...draft, action: 'cursor' })
})

test('MCP rejects malformed calls and relative episode paths without contacting the server', async () => {
  const stdin = [
    '{}',
    JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'unknown' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: {} }),
    tool(3, 'studio_open', { episode: 'relative/episode.json' }),
    JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'ping' }),
  ].join('\n')
  const r = rig({ stdin })
  expect(await run([...cli, 'mcp'], r.io)).toBe(0)
  const messages = r
    .out()
    .trim()
    .split('\n')
    .map((s) => JSON.parse(s))
  expect(messages.slice(0, 4).map((m) => m.error.code)).toEqual([-32600, -32601, -32602, -32602])
  expect(messages[4]).toMatchObject({ id: 4, result: {} })
  expect(r.calls).toHaveLength(0)
})
