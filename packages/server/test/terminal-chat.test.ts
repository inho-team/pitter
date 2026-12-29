import { randomUUID } from 'node:crypto'
import { CliTerminalMade, type TerminalChatAction } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { served } from './task-server-fixture.js'
import { screen, TOKEN } from './helpers.js'
import { TerminalImages } from '../src/hosts/terminal-images.js'

async function fixture() {
  const t = await served(randomUUID())
  const made = await t.ask('POST', '/terminals', {
    requestId: randomUUID(),
    agent: 'codex',
    worktreeId: t.worktreeId,
    retry: false,
  })
  const { hostId, id: terminalId } = CliTerminalMade.parse(made.body.made)
  const ref = { hostId, terminalId }
  const path = '/hosts/' + hostId
  const connect = async () => {
    const client = await screen(t.server.url)
    const chat = async (action: TerminalChatAction) => {
      const reqId = randomUUID()
      client.send({ type: 'terminal.chat', reqId, ...ref, action })
      const row = () => client.ofType('terminal.conversation').find((m) => m.reqId === reqId)
      await vi.waitFor(() => expect(row() ?? client.ofType('error').find((m) => m.reqId === reqId)).toBeDefined())
      return row()?.conversation
    }
    return { ...client, chat }
  }
  const client = await connect()
  const target = await client.chat({ kind: 'probe' })
  if (!target) throw new Error('Missing terminal conversation.')
  const { sessionId, incarnation } = target
  const binding = { sessionId, incarnation }
  return { ...t, ref, client, path, connect, binding }
}
test('a local terminal title and pane label are independent and clearing restores automatic titles', async () => {
  const { ref, client, path, api } = await fixture()
  client.send({ type: 'terminal.resume', ...ref, action: 'check', reqId: 'resume' })
  await vi.waitFor(() =>
    expect(client.ofType('terminal.resumeResult')).toContainEqual(
      expect.objectContaining({ reqId: 'resume', available: false }),
    ),
  )
  const rename = (title: string, terminalId = ref.terminalId) =>
    api('POST', path + '/terminal-title', { terminalId, title })
  expect(await rename('Plan')).toEqual({ ok: true })
  expect(await rename('bad\nname')).toMatchObject({ code: 'bad_request' })
  expect(await rename('spoof', 'ssh:x')).toMatchObject({ code: 'forbidden' })
  expect(await rename('spoof', 'krill:other')).toMatchObject({ code: 'forbidden' })
  const pane = async (title: string) => {
    const reqId = randomUUID()
    client.send({ type: 'terminal.setPaneTitle', reqId, ...ref, title })
    await vi.waitFor(() =>
      expect(client.ofType('terminal.paneTitle').find((m) => m.reqId === reqId)?.title).toBe(title.trim() || null),
    )
  }
  await pane('  Review  ')
  const tree = () => api('GET', path + '/tree')
  expect(await tree()).toMatchObject([
    { worktrees: [{ terminals: [{ id: ref.terminalId, title: 'Plan', paneTitle: 'Review' }] }] },
  ])
  await pane('')
  expect(await rename('')).toEqual({ ok: true })
  const reset = await tree()
  expect(reset).toMatchObject([{ worktrees: [{ terminals: [{ title: 'codex' }] }] }])
  expect(JSON.stringify(reset)).not.toContain('paneTitle')
  client.ws.close()
})
test('only the authorized conversation serves an attachment, until unwatch, disconnect or termination', async () => {
  const { client, connect, ref, server, binding, path, sent } = await fixture()
  const upload = await fetch(server.url + '/api/v1/files?name=photo.png', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + TOKEN },
    body: 'test image',
  })
  const { id } = await upload.json()
  const changed = { ...binding, incarnation: 'changed' }
  expect(await client.chat({ kind: 'read', binding: changed })).toBeNull()
  expect(await client.chat({ kind: 'send', binding: changed, text: 'forged' })).toBeUndefined()
  expect(sent).toHaveLength(0)
  const result = await client.chat({ kind: 'send', binding, text: 'Describe', files: [id] })
  const key = result?.items?.find((i) => i.images)?.imageKey
  if (!key || !result?.source) throw new Error('Missing image reference.')
  expect(key).toMatch(/^[a-f0-9]{64}$/)
  const read = async (token: string, index = '0', host = path) => {
    const response = await fetch(
      server.url + '/api/v1' + host + '/terminal-image?key=' + encodeURIComponent(token) + '&index=' + index,
      { headers: { authorization: 'Bearer ' + TOKEN } },
    )
    expect(response.headers.get('cache-control')).toBe('no-store')
    return response.json()
  }
  const picture = { ok: true, mimeType: 'image/png', data: Buffer.from('test image').toString('base64') }
  expect(await read(key)).toEqual(picture)
  expect(await read(key, '1')).toEqual({ ok: false })
  expect(await read(key, '0', '/hosts/another')).toEqual({ ok: false })
  expect(await read('../photo.png')).toEqual({ ok: false })
  expect(await read(key, '0&path=photo.png')).toEqual({ ok: false })
  client.send({ type: 'terminal.watchChat', ...ref, watchId: 'w', binding, source: result.source })
  await vi.waitFor(() =>
    expect(
      client
        .ofType('terminal.liveChat')
        .at(-1)
        ?.conversation?.items?.find((i) => i.images)?.imageKey,
    ).toBe(key),
  )
  client.send({ type: 'terminal.unwatchChat', ...ref, watchId: 'w' })
  await expect.poll(() => read(key)).toEqual({ ok: false })
  const latest = async (c: typeof client) => {
    const page = await c.chat({ kind: 'read', binding })
    const token = page?.items?.find((i) => i.images)?.imageKey
    if (!token) throw new Error('Missing image reference.')
    expect(await read(token)).toEqual(picture)
    return token
  }
  const again = await latest(client)
  expect(again).not.toBe(key)
  client.ws.close()
  await expect.poll(() => read(again)).toEqual({ ok: false })
  const next = await connect()
  const fresh = await latest(next)
  expect(fresh).not.toBe(again)
  next.send({ type: 'terminal.close', ...ref })
  await expect.poll(() => read(fresh)).toEqual({ ok: false })
  next.ws.close()
})
test('an image read cannot cross devices or finish after revocation', async () => {
  const images = new TerminalImages()
  const gate = Promise.withResolvers<void>()
  const read = vi.fn(async () => {
    await gate.promise
    return { ok: true as const, mimeType: 'image/png', data: 'YXNk' }
  })
  const key = images.issue({ host: 'here', device: 'device', valid: () => true, read })
  expect(await images.read('here', null, key, 0)).toEqual({ ok: false })
  expect(await images.read('here', 'other', key, 0)).toEqual({ ok: false })
  expect(read).not.toHaveBeenCalled()
  const pending = images.read('here', 'device', key, 0)
  images.drop(key)
  gate.resolve()
  expect(await pending).toEqual({ ok: false })
})
