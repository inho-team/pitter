import { TerminalRelay } from '../src/terminals/terminal-relay.js'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CliTerminalWait, formatProgramStatus } from '@pitter/protocol'
import { expect, test, vi, onTestFinished } from 'vitest'
import { observeOrca, waitForTerminal, type WaitSink } from '../src/cli/cli-terminal-wait.js'

import { fakeDaemon, session } from './fake-daemon.js'
import { startTestServer, screen } from './helpers.js'

function start(input: unknown) {
  let sink!: WaitSink
  const detach = vi.fn()
  const control = new AbortController()
  const result = waitForTerminal(CliTerminalWait.parse(input), control.signal, (s) => {
    sink = s
    return detach
  })
  return { result, sink, detach, control }
}
const snapshot = { serialized: 'Ready', cols: 80, rows: 2 }

test('only new chunks match, including a split pattern, with no timer advance', async () => {
  const t = start({ pattern: 'Ready' })
  t.sink.onSnapshot(snapshot)
  t.sink.onData('New Re')
  t.sink.onData('ady')
  expect(await t.result).toMatchObject({
    matched: true,
    output: 'New Ready',
    timedOut: false,
    waitedMs: expect.any(Number),
  })
  expect(t.detach).toHaveBeenCalledOnce()
})

test('screen regex sees the drawn viewport, excluding erased text and scrollback', async () => {
  const t = start({ screen: true, pattern: 'Ready [0-9]+', regex: true })
  t.sink.onSnapshot({ ...snapshot, serialized: 'Ready 1\r\nline\r\nReady 2\r\x1b[2Kstarting' })
  t.sink.onData('\r\x1b[2KReady 3')
  expect(await t.result).toMatchObject({ matched: true, output: 'line\nReady 3' })
  const now = start({ screen: true, pattern: 'Ready' })
  now.sink.onSnapshot(snapshot)
  expect(await now.result).toMatchObject({ matched: true, output: 'Ready' })
})

test('requires all conditions and drains split OSC and output before exit', async () => {
  const t = start({ pattern: 'Ready', state: 'done', ended: true })
  const status = formatProgramStatus({ state: 'done' })
  t.sink.onData('Ready' + status.slice(0, 5))
  t.sink.onData(status.slice(5))
  t.sink.onEnd({ reason: 'end', exitCode: 3 })
  expect(await t.result).toMatchObject({ matched: true, state: 'done', exitCode: 3, output: 'Ready' + status })
})

test('timeout returns partial output and removes the subscription', async () => {
  vi.useFakeTimers()
  try {
    const t = start({ pattern: 'Ready', timeout: 2 })
    t.sink.onData('partial')
    await vi.advanceTimersByTimeAsync(2000)
    expect(await t.result).toMatchObject({ matched: false, timedOut: true, output: 'partial', waitedMs: 2000 })
    expect(t.detach).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

test('a dropped transport is not a successful exit, and early exit is not timeout', async () => {
  const t = start({ ended: true })
  t.sink.onEnd({ code: 1006, reason: 'end' })
  await expect(t.result).rejects.toMatchObject({ status: 502 })
  const early = start({ pattern: 'Ready' })
  early.sink.onEnd({ reason: 'end' })
  expect(await early.result).toMatchObject({ matched: false, timedOut: false })
})

test('cancellation while Orca is still opening closes even a late handle', async () => {
  const control = new AbortController()
  const open = Promise.withResolvers<{ close(): void }>()
  const close = vi.fn()
  const result = waitForTerminal(
    CliTerminalWait.parse({ ended: true }),
    control.signal,
    observeOrca(() => open.promise),
  )
  control.abort()
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  open.resolve({ close })
  await open.promise
  expect(close).toHaveBeenCalledOnce()
})

test('Windows daemon session updates and exit share one subscription with the screen', async () => {
  const daemon = await fakeDaemon({ platform: 'win32' })
  daemon.state.sessions = [session('s1', { agent: { state: 'working', at: 1 } })]
  const dataDir = mkdtempSync(join(tmpdir(), 'wait-test-'))
  const { server, auth } = await startTestServer({}, { dataDir })
  onTestFinished(async () => {
    await server.close()
    await daemon.stop()
  })
  const api = (path: string, method: string, body: object) =>
    fetch(server.url + '/api/v1' + path, { method, headers: auth, body: JSON.stringify(body) })
  const { id: hostId } = (await (await api('/hosts', 'POST', { name: 'win', pairingCode: 'x' })).json()) as {
    id: string
  }
  await api('/hosts/' + hostId + '/daemon', 'PUT', { code: daemon.codeText() })
  await vi.waitFor(() => expect(daemon.sockets.size).toBe(1))
  const desk = await screen(server.url)
  desk.send({ type: 'terminal.attach', reqId: 'a', hostId, terminalId: 'krill:s1', cols: 80, rows: 24 })
  await vi.waitFor(() => expect(desk.ofType('terminal.snapshot')).toHaveLength(1))
  daemon.send({ type: 'data', id: 's1', data: 'old Ready' })
  await vi.waitFor(() => expect(desk.ofType('terminal.data').at(-1)?.data).toBe('old Ready'))
  const attach = vi.spyOn(TerminalRelay.prototype, 'attach')
  onTestFinished(() => {
    attach.mockRestore()
  })
  const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8'))
  const history = fetch(server.url + '/cli/v1/terminals/krill%3As1/output?history=1&limit=2&host=win', {
    headers: { authorization: 'Bearer ' + token },
  })
  const request = await vi.waitFor(() => {
    const msg = daemon.got.find((m) => m.type === 'history')
    if (!msg) throw new Error('Waiting for the history request')
    return msg
  })
  expect(request).toMatchObject({ id: 's1', limit: 2 })
  daemon.send({
    type: 'reply',
    reqId: request.reqId,
    ok: true,
    history: { lines: ['before', 'after'], limited: false },
  })
  expect(await (await history).json()).toMatchObject({
    output: { hostId, id: 'krill:s1', lines: ['before', 'after'], limited: false },
  })
  const result = fetch(server.url + '/cli/v1/terminals/krill%3As1/wait', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token },
    body: JSON.stringify({ host: 'win', pattern: 'Ready', state: 'done', ended: true, timeout: 4 }),
  })
  await vi.waitFor(() => expect(attach).toHaveBeenCalledOnce())
  daemon.send({ type: 'data', id: 's1', data: 'Ready' })
  daemon.send({ type: 'sessions', sessions: [session('s1', { agent: { state: 'done', at: 2 } })] })
  daemon.send({ type: 'exit', id: 's1', exitCode: 3 })
  expect(await (await result).json()).toMatchObject({ matched: true, output: 'Ready', state: 'done', exitCode: 3 })
  expect(daemon.got.filter((m) => m.type === 'attach')).toHaveLength(1)
  await vi.waitFor(() => expect(desk.ofType('terminal.data').at(-1)?.data).toBe('Ready'))
  desk.ws.close()
})

test('an OSC report in replayed screen history is not a new state', async () => {
  const t = start({ pattern: 'Ready', screen: true, state: 'done' })
  t.sink.onSnapshot({ ...snapshot, serialized: formatProgramStatus({ state: 'done' }) + 'Ready' })
  t.sink.onEnd({ reason: 'end' })
  expect(await t.result).toMatchObject({ matched: false, timedOut: false, output: 'Ready' })
})

test('rejects excessive regex work and releases the stream', async () => {
  const t = start({ pattern: '^(a+)+$', regex: true })
  t.sink.onData('a'.repeat(1000) + '!')
  await expect(t.result).rejects.toMatchObject({ status: 400 })
  expect(t.detach).toHaveBeenCalledOnce()
})

test('a late observer reflows exactly like the live grid and never matches an intermediate page', async () => {
  const size = { v: 1, type: 'terminal.size', offset: 6, cols: 5, rows: 3, hostId: 'h', terminalId: 't' } as const
  const s = { cols: 12, rows: 3, serialized: '' }
  const live = start({ screen: true, pattern: 'abcdX', ended: true })
  const late = start({ screen: true, pattern: 'abcdef', ended: true })
  live.sink.onSnapshot(s)
  live.sink.onData('abcdef')
  live.sink.onResize({ ...size, mode: 'krill' })
  const next = '\x1b[1;5HX'
  live.sink.onData(next)
  late.sink.onReplay!(s, ['abcdef', size, next])
  for (const t of [live, late]) t.sink.onEnd({ reason: 'end' })
  const drawn = await live.result
  expect(drawn.output).toContain('abcdX')
  expect(await late.result).toMatchObject({ matched: false, output: drawn.output })
})
