import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi, onTestFinished } from 'vitest'
import { DraftBusy, Drafts } from '../src/shared/terminal-draft.js'
import { fakeDeps, term } from './cli-fixture.js'
import { screen, startTestServer } from './helpers.js'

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
    const dataDir = mkdtempSync(join(tmpdir(), 'pitter-draft-'))
    const shell = spawn('/bin/sh', ['-i'], { cwd: dataDir, env: { HOME: dataDir, PS1: '' } })
    const exit = once(shell, 'close')
    onTestFinished(() => {
      shell.stdin.end()
    })
    let output = ''
    shell.stdout.on('data', (chunk) => {
      output += chunk.toString()
    })
    const typed = Promise.withResolvers<void>()
    const checked = vi.fn()
    const { server, auth } = await startTestServer(
      {},
      {
        dataDir,
        tailscale: null,
        orca: {
          ...fakeDeps([{ name: 'mac', terminals: [term('t')] }]),
          createTerminalOnce: async () => ({ handle: 't' }),
          terminalOccupant: async () => 'none',
          sendInput: async (_c, _id, data) => {
            shell.stdin.write(data.replaceAll('\r', '\n'))
            typed.resolve()
          },
          sendToTerminal: async (_c, _id, keys) => {
            checked()
            if ('enter' in keys) shell.stdin.write((keys.text ?? '') + (keys.enter ? '\n' : ''))
          },
        },
      },
    )
    onTestFinished(() => server.close())
    const { token } = JSON.parse(readFileSync(join(dataDir, 'cli.json'), 'utf8'))
    const post = (path: string, body: object, headers = { authorization: 'Bearer ' + token }) =>
      fetch(server.url + path, { method: 'POST', headers, body: JSON.stringify(body) })
    const { id: hostId } = await (await post('/api/v1/hosts', { name: 'mac', pairingCode: '0' }, auth)).json()
    const path = '/cli/v1/terminals'
    expect(
      (
        await post(path, {
          requestId: '7d0e1c2a-0000-4000-8000-000000000001',
          retry: false,
          worktreeId: 'r1::/p/krill',
        })
      ).status,
    ).toBe(200)
    const desk = await screen(server.url)
    onTestFinished(() => desk.ws.close())
    const type = (data: string) => desk.send({ type: 'terminal.input', hostId, terminalId: 't', data })
    type('echo human')
    await typed.promise
    const waiting = vi.spyOn(Drafts.prototype, 'send')
    onTestFinished(() => {
      waiting.mockRestore()
    })
    const send = () => post(path + '/t/input', { text: 'echo agent', enter: true, interrupt: false })
    waiting.mockRejectedValueOnce(new DraftBusy())
    const busy = await send()
    expect(busy.status).toBe(409)
    expect(await busy.json()).toMatchObject({ code: 'draft_busy', message: expect.stringContaining('--no-wait') })
    waiting.mockClear()
    const result = send()
    await vi.waitFor(() => expect(waiting).toHaveBeenCalledOnce())
    expect(checked).not.toHaveBeenCalled()
    type('\r')
    expect((await (await result).json()).waitedMs).toBeGreaterThan(0)
    shell.stdin.end('exit\n')
    await exit
    expect(output).toBe('human\nagent\n')
    expect(checked).toHaveBeenCalledOnce()
  },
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
