import { PROGRAM_STATUS_REPLY } from '@pitter/protocol'
import { ticketUrl } from './socket-ticket.js'
import { OrcaRpcError } from '../src/orca/client.js'
import type { ServerMessage } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import WebSocket from 'ws'
import type { OrcaDeps } from '../src/orca/orca-deps.js'
import { startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function open(over: Partial<OrcaDeps> = {}) {
  const t = await startTestServer(over)
  close = t.server.close
  const res = await fetch(`${t.server.url}/api/v1/hosts`, {
    method: 'POST',
    headers: { ...t.auth, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'mini', pairingCode: 'orca://pair?x' }),
  })
  const hostId = ((await res.json()) as { id: string }).id
  const screen = async () => {
    const ws = new WebSocket(await ticketUrl(`${t.server.url.replace('http', 'ws')}/api/v1/ws`), {
      headers: { origin: t.server.url },
    })
    const got: ServerMessage[] = []
    ws.on('message', (m) => got.push(JSON.parse(String(m)) as ServerMessage))
    await new Promise((r) => ws.once('open', r))
    const until = async (pred: (m: ServerMessage) => boolean) => {
      for (let i = 0; i < 100; i++) {
        const m = got.find(pred)
        if (m) return m
        await new Promise((r) => setTimeout(r, 10))
      }
      throw new Error(`no message came: ${JSON.stringify(got.map((m) => m.type))}`)
    }
    return { ws, got, until, send: (m: object) => ws.send(JSON.stringify({ v: 1, ...m })) }
  }
  return { ...t, hostId, screen }
}

const resizes = (t: { fake: { agentCalls: { method: string; args: unknown[] }[] } }) =>
  t.fake.agentCalls.filter((c) => c.method === 'resizeForClient').map((c) => c.args)

test('phone attach fits and desktop viewer gets terminal.fit', async () => {
  const t = await open()
  const desk = await t.screen()
  desk.send({ type: 'terminal.attach', reqId: 'r1', hostId: t.hostId, terminalId: 'term-1', cols: 120, rows: 40 })
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r2',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  expect(await desk.until((m) => m.type === 'terminal.fit')).toMatchObject({ mode: 'phone', cols: 40, rows: 20 })
  expect(resizes(t)).toEqual([['term-1', { cols: 40, rows: 20 }]])
  // A size change on the phone screen adjusts the phone size (not the desktop viewport).
  phone.send({ type: 'terminal.resize', hostId: t.hostId, terminalId: 'term-1', cols: 44, rows: 22 })
  await desk.until((m) => m.type === 'terminal.fit' && m.cols === 44)
  desk.ws.close()
  phone.ws.close()
})

test('late desktop viewer learns current phone fit', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  const desk = await t.screen()
  desk.send({ type: 'terminal.attach', reqId: 'r1', hostId: t.hostId, terminalId: 'term-1', cols: 120, rows: 40 })
  expect(await desk.until((m) => m.type === 'terminal.fit')).toMatchObject({ mode: 'phone' })
  desk.ws.close()
  phone.ws.close()
})

test('desktop restore button restores now', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  phone.send({ type: 'terminal.restore', hostId: t.hostId, terminalId: 'term-1' })
  expect(await phone.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')).toMatchObject({ cols: 120 })
  expect(resizes(t).at(-1)).toEqual(['term-1', 'restore'])
  phone.ws.close()
})

test('input retries with the other client type when rejected', async () => {
  const sent: string[] = []
  const t = await open({
    sendInput: async (_c, _h, data, client) => {
      sent.push(`${client.type}:${data}`)
      if (client.type === 'desktop') throw new OrcaRpcError('terminal.send', 'runtime_error', 'mobile_input_floor')
    },
  })
  const s = await t.screen()
  s.send({ type: 'terminal.input', hostId: t.hostId, terminalId: 'term-1', data: 'ls\r' })
  for (let i = 0; i < 100 && sent.length < 2; i++) await new Promise((r) => setTimeout(r, 10))
  expect(sent).toEqual(['desktop:ls\r', 'mobile:ls\r'])
  expect(s.got.some((m) => m.type === 'error')).toBe(false)
  s.ws.close()
})

test('server close restores phone-fit terminals', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  await t.server.close()
  close = undefined
  expect(resizes(t).at(-1)).toEqual(['term-1', 'restore'])
})

test('detach during slow attach leaves no phone viewer', async () => {
  let release: () => void = () => {}
  const gate = new Promise<void>((r) => (release = r))
  const t = await open({
    openTerminalStream: async () => {
      await gate
      return { close: () => undefined }
    },
  })
  const phone = await t.screen()
  const attach = { type: 'terminal.attach', reqId: 'r', hostId: t.hostId, terminalId: 'term-1', cols: 40, rows: 20 }
  phone.send({ ...attach, phone: true })
  await new Promise((r) => setTimeout(r, 30))
  phone.send({ type: 'terminal.detach', hostId: t.hostId, terminalId: 'term-1' })
  await new Promise((r) => setTimeout(r, 30))
  release()
  await new Promise((r) => setTimeout(r, 50))
  // A desktop screen that attached late is not left with the phone size.
  const desk = await t.screen()
  desk.send({ ...attach, reqId: 'r2', cols: 120, rows: 40 })
  await new Promise((r) => setTimeout(r, 100))
  expect(desk.got.filter((m) => m.type === 'terminal.fit' && m.mode === 'phone')).toEqual([])
  expect(resizes(t).filter((a) => a[1] !== 'restore')).toEqual([])
  phone.ws.close()
  desk.ws.close()
})

test('phone resize after desktop restore does not move desktop viewport', async () => {
  const viewports: unknown[] = []
  const t = await open({
    updateViewport: async (...a: unknown[]) => {
      viewports.push(a.slice(1))
      return {}
    },
  })
  const desk = await t.screen()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'phone')
  desk.send({ type: 'terminal.restore', hostId: t.hostId, terminalId: 'term-1' })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')
  phone.send({ type: 'terminal.resize', hostId: t.hostId, terminalId: 'term-1', cols: 44, rows: 22 })
  await new Promise((r) => setTimeout(r, 100))
  expect(viewports).toEqual([])
  expect(resizes(t).at(-1)).toEqual(['term-1', 'restore'])
  desk.ws.close()
  phone.ws.close()
})

test('a wake probe answers on the same connection without touching the agent', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({ type: 'connection.probe' })
  expect(await phone.until((m) => m.type === 'connection.alive')).toEqual({ v: 1, type: 'connection.alive' })
  expect(t.fake.agentCalls).toEqual([])
  phone.ws.close()
})

test('observers cannot write or fit, and passive joins and replies do not take the input floor', async () => {
  const sent: string[] = []
  const t = await open({
    sendInput: async (_c, _h, data) => {
      sent.push(data)
    },
  })
  const desk = await t.screen(),
    other = await t.screen()
  const ref = { hostId: t.hostId, terminalId: 'term-1' }
  const attach = { type: 'terminal.attach', reqId: 'a', ...ref, cols: 80, rows: 24 }
  const input = (data: string) => ({ type: 'terminal.input', ...ref, data })
  desk.send({ ...attach, phone: true })
  await desk.until((m) => m.type === 'terminal.fit')
  other.send({ ...attach, observer: true, phone: true, cols: 40 })
  await other.until((m) => m.type === 'terminal.fit')
  other.send(input('forbidden'))
  other.send({ ...ref, type: 'terminal.resize', cols: 50, rows: 30 })
  other.send({ ...ref, type: 'terminal.restore' })
  other.send({ ...attach, resumed: true })
  other.send(input('\x1b[?61;4c'))
  other.send(input(PROGRAM_STATUS_REPLY))
  other.send({ type: 'connection.probe' })
  await other.until((m) => m.type === 'connection.alive')
  expect(sent).toEqual([])
  expect(resizes(t)).toHaveLength(1)
  desk.send(input('\x1b[?61;4c'))
  desk.send(input(PROGRAM_STATUS_REPLY))
  await vi.waitFor(() => expect(sent).toEqual(['\x1b[?61;4c', PROGRAM_STATUS_REPLY]))
  other.send({ ...ref, type: 'terminal.focus' })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')
  expect(resizes(t).at(-1)).toEqual(['term-1', 'restore'])
  desk.ws.close()
  other.ws.close()
})

test('a desktop joining a passive Orca subscription supplies the first viewport', async () => {
  const observed: boolean[] = []
  const viewports: number[] = []
  const t = await open({
    openTerminalStream: async (_conn, _id, options, sink) => {
      observed.push(!!options.observe)
      sink.onSnapshot({ serialized: 'old', cols: 90, rows: 30 })
      return { close: () => {} }
    },
    updateViewport: async (_conn, _id, cols) => {
      viewports.push(cols)
      return {}
    },
  })
  const passive = await t.screen(),
    desktop = await t.screen()
  const attach = { type: 'terminal.attach', reqId: 'x', hostId: t.hostId, terminalId: 'term-1', cols: 112, rows: 41 }
  passive.send({ ...attach, observer: true })
  await passive.until((m) => m.type === 'terminal.snapshot')
  desktop.send(attach)
  for (const s of [passive, desktop])
    expect(await s.until((m) => m.type === 'terminal.size')).toMatchObject({ offset: 0, cols: 112, rows: 41 })
  expect(observed).toEqual([true])
  expect(viewports).toEqual([112])
  desktop.ws.close()
  passive.ws.close()
})
