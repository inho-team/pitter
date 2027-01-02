import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { phoneMutation, type SlotStatus } from '@pitter/protocol'
import { pair, start } from './external-fixture.js'
import { screen } from './helpers.js'
import { localProfile, providers, register } from './local-workflow-fixture.js'
import { phoneFetch } from './socket-ticket.js'

test('desktop, paired phone and CLI share one order without granting priority to CLI clients', async () => {
  const dataDir = localProfile()
  const { hostId, roots } = await register(dataDir, [join(dataDir, 'project'), join(dataDir, 'other')])
  const calls: string[] = []
  const t = await start('ok', undefined, {
    dataDir,
    cliPort: 0,
    localProviders: providers(async (turn) => {
      calls.push(turn.text)
    }),
  })
  const desktop = await screen(t.server.url)
  const { port } = await t.enable()
  const ext = 'http://127.0.0.1:' + port
  const { cookie } = await pair(t, ext)
  const path = '/api/v1/ai-slots'
  const change = (body: unknown) => t.local(path, { method: 'POST', body: JSON.stringify(body) })
  const status = async () => (await (await t.local(path)).json()) as SlotStatus
  const { url, token } = JSON.parse(await readFile(join(dataDir, 'cli.json'), 'utf8'))
  const cli = (body: unknown) =>
    fetch(url + '/cli/v1/slots', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  expect((await change({ op: 'configure', limit: 0 })).ok).toBe(true)
  const send = (reqId: string) =>
    desktop.send({
      type: 'agent.create',
      agent: 'codex',
      hostId,
      worktreeId: roots[reqId === 'first' ? 0 : 1]!.worktree,
      reqId,
      text: 'private urgent ' + reqId,
    })
  send('first')
  await vi.waitFor(async () => expect((await status()).queue).toHaveLength(1))
  send('second')
  send('second')
  await vi.waitFor(async () =>
    expect({ queue: (await status()).queue, errors: desktop.ofType('error') }).toMatchObject({
      queue: [{}, {}],
      errors: [],
    }),
  )
  const initial = await status()
  expect(initial.queue.every((row) => !row.urgent)).toBe(true)
  const urgent = { op: 'urgent', id: initial.queue[1]!.id }
  expect((await cli(urgent)).status).toBe(400)
  expect(phoneMutation(path, 'POST')).toBe(true)
  const locked = await phoneFetch(ext + path, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(urgent),
  })
  expect(locked.status).toBe(403)
  expect(await locked.json()).toMatchObject({ code: 'locked' })
  expect(await status()).toEqual(initial)
  expect((await change(urgent)).ok).toBe(true)
  const current = await status()
  expect(current.queue[0]?.id).toBe(urgent.id)
  expect(JSON.stringify(current)).not.toContain('private urgent')
  expect(await (await phoneFetch(ext + path, { headers: { cookie } })).json()).toEqual(current)
  expect(await (await cli({ op: 'status' })).json()).toEqual({ result: current })
  expect(calls).toEqual([])
  expect((await change({ op: 'configure', limit: 1 })).ok).toBe(true)
  await vi.waitFor(() => expect(calls).toEqual(['private urgent second', 'private urgent first']))
})
