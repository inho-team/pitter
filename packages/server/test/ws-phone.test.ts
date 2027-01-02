import { PROGRAM_STATUS_REPLY } from '@pitter/protocol'
import { ticketUrl } from './socket-ticket.js'
import { pair, setPhoneRestriction, start, terminalDevice } from './external-fixture.js'
import type { ServerMessage } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import WebSocket from 'ws'
import { screen as pairedScreen, startTestServer } from './helpers.js'

let close: (() => Promise<void>) | undefined
afterEach(async () => {
  await close?.()
  close = undefined
})

async function open() {
  const t = await startTestServer()
  close = t.server.close
  const { id: hostId, daemon } = await terminalDevice(t.server.url)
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
  return { ...t, hostId, screen, daemon }
}

type Rig = Awaited<ReturnType<typeof open>>
const resizes = (t: Rig) => t.daemon.got.filter((m) => m.type === 'resize').map((m) => [m.cols, m.rows])
const inputs = (t: Rig) => t.daemon.got.filter((m) => m.type === 'input').map((m) => m.data)
test('a paired phone can request only the selected project root when opening a terminal', async () => {
  const t = await start('ok', undefined, { localProviders: [] })
  const { id: hostId, daemon } = await terminalDevice(t.server.url)
  const cwd = 'C:\\p\\krill'
  const worktreeId = 'krill:' + cwd
  const ext = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, ext)
  await setPhoneRestriction(t, false)
  const phone = await pairedScreen(ext, cookie)
  const open = { type: 'terminal.open', hostId, worktreeId } as const
  for (const [reqId, path] of [
    ['sibling', cwd + '-other'],
    ['parent', cwd + '\\..\\other'],
    ['child', cwd + '\\sub'],
  ] as const) {
    phone.send({ ...open, reqId, cwd: path })
    await vi.waitFor(() => expect(phone.ofType('error').at(-1)).toMatchObject({ reqId, code: 'forbidden' }))
  }
  phone.send({ ...open, reqId: 'unknown', worktreeId: 'missing', cwd })
  await vi.waitFor(() => expect(phone.ofType('error').at(-1)).toMatchObject({ reqId: 'unknown', code: 'forbidden' }))
  expect(daemon.got.filter((m) => m.type === 'create')).toEqual([])
  phone.send({ ...open, reqId: 'root', cwd })
  phone.send({ ...open, reqId: 'default' })
  await vi.waitFor(() => expect(phone.ofType('terminal.opened')).toHaveLength(2))
  expect(daemon.got.filter((m) => m.type === 'create').map((m) => m.cwd)).toEqual([cwd, cwd])
})

test('phone attach fits and desktop viewer gets terminal.fit', async () => {
  const t = await open()
  const desk = await t.screen()
  desk.send({ type: 'terminal.attach', reqId: 'r1', hostId: t.hostId, terminalId: 'krill:term-1', cols: 120, rows: 40 })
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r2',
    hostId: t.hostId,
    terminalId: 'krill:term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  expect(await desk.until((m) => m.type === 'terminal.fit')).toMatchObject({ mode: 'phone', cols: 40, rows: 20 })
  expect(resizes(t).at(-1)).toEqual([40, 20])
  // A size change on the phone screen adjusts the phone size (not the desktop viewport).
  phone.send({ type: 'terminal.resize', hostId: t.hostId, terminalId: 'krill:term-1', cols: 44, rows: 22 })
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
    terminalId: 'krill:term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  const desk = await t.screen()
  desk.send({ type: 'terminal.attach', reqId: 'r1', hostId: t.hostId, terminalId: 'krill:term-1', cols: 120, rows: 40 })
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
    terminalId: 'krill:term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  phone.send({ type: 'terminal.restore', hostId: t.hostId, terminalId: 'krill:term-1' })
  expect(await phone.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')).toMatchObject({ cols: 120 })
  expect(resizes(t).at(-1)).toEqual([120, 40])
  phone.ws.close()
})

test('input reaches the attached terminal once', async () => {
  const t = await open(),
    s = await t.screen()
  const ref = { hostId: t.hostId, terminalId: 'krill:term-1' }
  s.send({ type: 'terminal.attach', reqId: 'a', ...ref, cols: 120, rows: 40 })
  await s.until((m) => m.type === 'terminal.snapshot')
  s.send({ type: 'terminal.input', ...ref, data: 'ls\r' })
  await vi.waitFor(() => expect(inputs(t)).toEqual(['ls\r']))
  s.ws.close()
})
test('server close restores phone-fit terminals', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'krill:term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await phone.until((m) => m.type === 'terminal.fit')
  await t.server.close()
  close = undefined
  expect(resizes(t).at(-1)).toEqual([120, 40])
})

test('detaching while the daemon resizes schedules a restore without a lingering viewer', async () => {
  const t = await open()
  t.daemon.state.silent = true
  const phone = await t.screen()
  const ref = { hostId: t.hostId, terminalId: 'krill:term-1' }
  phone.send({ type: 'terminal.attach', reqId: 'r', ...ref, cols: 40, rows: 20, phone: true })
  const resize = await vi.waitFor(() => {
    const m = t.daemon.got.find((x) => x.type === 'resize')
    if (!m) throw Error('waiting for resize')
    return m
  })
  phone.send({ type: 'terminal.detach', ...ref })
  await phone.until((m) => m.type === 'terminal.fit' && m.restoreAt !== undefined)
  t.daemon.state.silent = false
  t.daemon.send({ type: 'reply', reqId: resize.reqId, ok: true })
  phone.send({ type: 'connection.probe' })
  await phone.until((m) => m.type === 'connection.alive')
  expect(t.daemon.got.filter((m) => m.type === 'attach')).toEqual([])
  phone.ws.close()
})

test('phone resize after desktop restore does not move desktop viewport', async () => {
  const t = await open()
  const desk = await t.screen()
  const phone = await t.screen()
  phone.send({
    type: 'terminal.attach',
    reqId: 'r',
    hostId: t.hostId,
    terminalId: 'krill:term-1',
    cols: 40,
    rows: 20,
    phone: true,
  })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'phone')
  desk.send({ type: 'terminal.restore', hostId: t.hostId, terminalId: 'krill:term-1' })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')
  phone.send({ type: 'terminal.resize', hostId: t.hostId, terminalId: 'krill:term-1', cols: 44, rows: 22 })
  await new Promise((r) => setTimeout(r, 100))
  expect(resizes(t).at(-1)).toEqual([120, 40])
  desk.ws.close()
  phone.ws.close()
})

test('a wake probe answers on the same connection without touching the agent', async () => {
  const t = await open()
  const phone = await t.screen()
  phone.send({ type: 'connection.probe' })
  expect(await phone.until((m) => m.type === 'connection.alive')).toEqual({ v: 1, type: 'connection.alive' })
  expect(inputs(t)).toEqual([])
  expect(resizes(t)).toEqual([])
  phone.ws.close()
})

test('observers cannot write or fit, and passive joins and replies do not take the input floor', async () => {
  const t = await open()
  const desk = await t.screen(),
    other = await t.screen()
  const ref = { hostId: t.hostId, terminalId: 'krill:term-1' }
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
  other.send(input('\x1b[I'))
  other.send({ type: 'connection.probe' })
  await other.until((m) => m.type === 'connection.alive')
  expect(inputs(t)).toEqual([])
  expect(resizes(t)).toHaveLength(1)
  desk.send(input('\x1b[?61;4c'))
  desk.send(input(PROGRAM_STATUS_REPLY))
  desk.send(input('\x1b[I'))
  await vi.waitFor(() => expect(inputs(t)).toEqual(['\x1b[I']))
  other.send({ ...ref, type: 'terminal.focus' })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')
  await vi.waitFor(() =>
    expect(resizes(t).slice(-2)).toEqual([
      [120, 40],
      [80, 24],
    ]),
  )
  desk.ws.close()
  other.ws.close()
})

test('a desktop joining a passive subscription supplies the first viewport', async () => {
  const t = await open()
  const passive = await t.screen(),
    desktop = await t.screen()
  const attach = {
    type: 'terminal.attach',
    reqId: 'x',
    hostId: t.hostId,
    terminalId: 'krill:term-1',
    cols: 112,
    rows: 41,
  }
  passive.send({ ...attach, observer: true })
  await passive.until((m) => m.type === 'terminal.snapshot')
  desktop.send(attach)
  for (const s of [passive, desktop])
    expect(await s.until((m) => m.type === 'terminal.size')).toMatchObject({ offset: 0, cols: 112, rows: 41 })
  expect(t.daemon.got.filter((m) => m.type === 'attach')).toHaveLength(1)
  expect(resizes(t)).toEqual([[112, 41]])
  desktop.ws.close()
  passive.ws.close()
})

test('hidden panes join without a size, and take the terminal only once they send one', async () => {
  const t = await open()
  const [hidden, phone, desk] = [await t.screen(), await t.screen(), await t.screen()]
  const ref = { hostId: t.hostId, terminalId: 'krill:term-1' }
  const attach = { type: 'terminal.attach', reqId: 'a', ...ref, cols: 80, rows: 24 }
  // Nobody has sized this terminal yet.
  hidden.send({ ...attach, resumed: true })
  phone.send({ ...attach, resumed: true, phone: true })
  for (const s of [hidden, phone]) await s.until((m) => m.type === 'terminal.snapshot')
  expect(resizes(t)).toEqual([])
  desk.send({ ...attach, cols: 120, rows: 40 })
  await desk.until((m) => m.type === 'terminal.snapshot')
  desk.send({ ...ref, type: 'terminal.resize', cols: 110, rows: 30 })
  await vi.waitFor(() => expect(resizes(t).at(-1)).toEqual([110, 30]))
  const before = resizes(t).length
  // A phone pane shown for the first time holds the terminal at its size.
  phone.send({ ...ref, type: 'terminal.resize', cols: 40, rows: 20 })
  expect(await desk.until((m) => m.type === 'terminal.fit')).toMatchObject({ mode: 'phone', cols: 40, rows: 20 })
  // A desktop pane shown for the first time takes it back at its own size.
  hidden.send({ ...ref, type: 'terminal.resize', cols: 90, rows: 25 })
  await desk.until((m) => m.type === 'terminal.fit' && m.mode === 'desktop')
  await vi.waitFor(() => expect(resizes(t).at(-1)).toEqual([90, 25]))
  expect(resizes(t)[before]).toEqual([40, 20])
  expect(resizes(t).flat()).not.toContain(2)
  for (const s of [hidden, phone, desk]) s.ws.close()
})
