import { expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { HeldFiles } from '../src/agents/agent-files.js'
import { safeName } from '../src/shared/safe-name.js'
import { create, open, screen } from './agent-socket.js'

test('concurrent sends and a reconnect consume each attachment once', async () => {
  const received: string[] = []
  const { files, created, send, sessions } = open(async (turn) => {
    for (const file of turn.files) received.push(file.name + ':' + readFileSync(file.path, 'utf8'))
  })
  await expect(created({ ...create, files: ['expired'] })).rejects.toThrow(/expired/)
  expect(sessions.list('h')).toEqual([])
  const sessionId = await created({ ...create, files: [files.hold('../image.png', Buffer.from('png')).id] })
  await vi.waitFor(() => expect(sessions.state('h', sessionId).working).toBe(false))
  const id = files.hold('file.txt', Buffer.from('once')).id
  const command = {
    v: 1 as const,
    type: 'agent.send' as const,
    hostId: 'h',
    sessionId,
    reqId: 'unique',
    text: 'next',
    files: [id],
  }
  await Promise.all([send(command), send(command)])
  await send(command, screen())
  await vi.waitFor(() => expect(sessions.state('h', sessionId).working).toBe(false))
  await expect(send({ ...command, reqId: 'another' })).rejects.toThrow(/expired/)
  expect(received).toEqual(['image.png:png', 'file.txt:once'])
})

test('holding a file checks the token, the name and the size', async () => {
  const { startTestServer } = await import('./helpers.js')
  const t = await startTestServer({ localProviders: [] })
  try {
    const url = t.server.url + '/api/v1/files'
    expect((await fetch(url + '?name=a', { method: 'POST', body: 'x' })).status).toBe(401)
    const post = { method: 'POST', headers: t.auth }
    expect((await fetch(url, { ...post, body: 'x' })).status).toBe(400)
    const big = await fetch(url + '?name=a', { ...post, body: new Uint8Array(50 * 1024 * 1024 + 1) })
    expect(big.status).toBe(413)
    expect(await big.json()).toMatchObject({ code: 'bad_request' })
  } finally {
    await t.server.close()
  }
})

test('held files are refused past the count or the total size', () => {
  const files = new HeldFiles()
  const many = Array.from({ length: 21 }, () => files.hold('a', Buffer.alloc(1)).id)
  expect(() => files.take(many)).toThrow(/20 files/)
  const big = [40, 40].map((mb) => files.hold('a', Buffer.alloc(mb * 1024 * 1024)).id)
  expect(() => files.take(big)).toThrow(/64 MB/)
})

test('a name for the device loses folders and control characters and is shortened', () => {
  expect(safeName('C:\\a\\b\u0000.txt')).toBe('b.txt')
  expect(safeName('../..')).toBe('file')
  const long = safeName(`${'가'.repeat(300)}.png`)
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200)
  expect(long.endsWith('가.png')).toBe(true)
})
