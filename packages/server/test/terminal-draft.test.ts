import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { terminalServer } from './terminal-http.js'
import { screen } from './helpers.js'
import { expect, test, vi, onTestFinished } from 'vitest'
import { DraftBusy, Drafts } from '../src/shared/terminal-draft.js'

const ok = async () => {}
function setup() {
  const drafts = new Drafts()
  const controller = new AbortController()
  const write = vi.fn(ok)
  const human = (data: string, send = ok) => drafts.human('h', 't', data, send)
  const send = (wait = true, guard = ok) => drafts.send('h', 't', wait, controller.signal, guard, write)
  return { drafts, controller, write, human, send }
}

test('timeout never sends, even on a later Enter, and bypass does not erase a draft', async () => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const t = setup()
  await t.human('ls')
  expect(await t.send(false)).toEqual({ ok: true, waitedMs: 0 })
  const pending = expect(t.send()).rejects.toThrow('--no-wait')
  await vi.advanceTimersByTimeAsync(59_999)
  await t.human('x')
  await vi.advanceTimersByTimeAsync(1)
  await pending
  await t.human('\r')
  expect(t.write).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

test('drafts are isolated, survive failed Enter and can be cancelled', async () => {
  const t = setup()
  await t.human('test')
  await expect(
    t.human('\r', async () => {
      throw new Error('rejected')
    }),
  ).rejects.toThrow('rejected')
  const pending = t.send()
  for (const [host, id] of [
    ['other', 't'],
    ['h', 'other'],
  ] as const)
    expect(await t.drafts.send(host, id, true, t.controller.signal, ok, ok)).toMatchObject({ waitedMs: 0 })
  t.controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  await t.human('\r')
  expect(t.write).not.toHaveBeenCalled()
})

test('a draft arriving during the occupant check waits for confirmed Enter and a new check', async () => {
  const t = setup()
  const check = Promise.withResolvers<void>()
  const guard = vi.fn(() => check.promise)
  const pending = t.send(true, guard)
  await t.human('draft')
  check.resolve()
  const enter = Promise.withResolvers<void>()
  await t.human('\x1b[O')
  const delivered = t.human('\r', () => enter.promise)
  expect(t.write).not.toHaveBeenCalled()
  enter.resolve()
  await delivered
  await pending
  expect(guard).toHaveBeenCalledTimes(2)
  expect(t.write).toHaveBeenCalledOnce()
})

test('a human cannot write between agent text and Enter', async () => {
  const t = setup()
  const enter = Promise.withResolvers<void>()
  const order: string[] = []
  t.write.mockImplementationOnce(async () => {
    order.push('text')
    await enter.promise
    order.push('enter')
  })
  const sent = t.send()
  await vi.waitFor(() => expect(order).toEqual(['text']))
  const human = t.human('hello', async () => {
    order.push('human')
  })
  enter.resolve()
  await Promise.all([sent, human])
  expect(order).toEqual(['text', 'enter', 'human'])
})

test.skipIf(process.platform === 'win32')(
  'screen and CLI commands reach an isolated interactive shell on separate lines',
  async () => {
    const { server, hostId, terminalId, post, one, project } = await terminalServer()
    const desk = await screen(server.url)
    onTestFinished(() => desk.ws.close())
    const type = (data: string) => desk.send({ type: 'terminal.input', hostId, terminalId, data })
    const human = vi.spyOn(Drafts.prototype, 'human')
    onTestFinished(() => {
      human.mockRestore()
    })
    type('echo human >> order.txt')
    await vi.waitFor(() => expect(human).toHaveBeenCalledOnce())
    await human.mock.results[0]!.value
    const waiting = vi.spyOn(Drafts.prototype, 'send')
    onTestFinished(() => {
      waiting.mockRestore()
    })
    const send = () => post(one + '/input', { text: 'echo agent >> order.txt', enter: true, interrupt: false })
    waiting.mockRejectedValueOnce(new DraftBusy())
    const busy = await send()
    expect(busy.status).toBe(409)
    expect(await busy.json()).toMatchObject({ code: 'draft_busy', message: expect.stringContaining('--no-wait') })
    waiting.mockClear()
    const result = send()
    await vi.waitFor(() => expect(waiting).toHaveBeenCalledOnce())
    expect(human).toHaveBeenCalledOnce()
    type('\r')
    expect((await (await result).json()).waitedMs).toBeGreaterThan(0)
    await vi.waitFor(() => expect(readFileSync(join(project, 'order.txt'), 'utf8')).toBe('human\nagent\n'))
  },
  60000,
)

test('a terminal closing during a wait never releases a delayed write', async () => {
  const t = setup()
  await t.human('test')
  const pending = t.send()
  t.drafts.clear('h', 't')
  await expect(pending).rejects.toMatchObject({ status: 404 })
  expect(t.write).not.toHaveBeenCalled()
})

test('an unknown outcome after waiting is propagated without another write', async () => {
  const t = setup()
  await t.human('test')
  const lost = new Error('outcome_unknown')
  t.write.mockRejectedValueOnce(lost)
  const pending = t.send()
  await t.human('\r')
  await expect(pending).rejects.toBe(lost)
  expect(t.write).toHaveBeenCalledOnce()
})

test('a complete human command during the check invalidates the old occupant result', async () => {
  const t = setup()
  const check = Promise.withResolvers<void>()
  const guard = vi
    .fn(ok)
    .mockImplementationOnce(() => check.promise)
    .mockRejectedValueOnce(new Error('agent'))
  const pending = t.send(true, guard)
  await t.human('start-agent\r')
  check.resolve()
  await expect(pending).rejects.toThrow('agent')
  expect(t.write).not.toHaveBeenCalled()
})
