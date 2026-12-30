import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { mountVisualRoutes } from '../src/agents/visual-routes.js'
import { providerEnvironment } from '../src/agents/local-provider.js'

test('unknown chats, missing fields and untrusted file locations never read a device file', async () => {
  const app = new Hono()
  const image = vi.fn(async () => ({ ok: false as const }))
  mountVisualRoutes(app, {}, image)
  const base = '/api/v1/hosts/local/'
  for (const q of ['session=s', 'file=a.html']) expect((await app.request(base + 'visual?' + q)).status).toBe(400)
  const failed = await app.request(base + 'visual?session=s&file=../secret.html')
  expect(failed.headers.get('cache-control')).toBe('no-store')
  expect(await failed.json()).toEqual({ ok: false, reason: 'missing' })
  const post = (body: unknown) => app.request(base + 'visual-page', { method: 'POST', body: JSON.stringify(body) })
  const theme = { colorScheme: 'dark', tokens: {} }
  expect((await post({ session: 's', file: 'example.html' })).status).toBe(400)
  expect(await (await post({ session: 's', file: 'example.html', theme })).json()).toEqual({
    ok: false,
    reason: 'missing',
  })
  expect(image).not.toHaveBeenCalled()
  for (const q of ['session=s&item=u1', 'session=s&index=0', 'session=s&item=u1&index=-1'])
    expect((await app.request(base + 'chat-image?' + q)).status).toBe(400)
  const result = await app.request(base + 'chat-image?session=s&item=u1&index=0')
  expect(result.headers.get('cache-control')).toBe('no-store')
  expect(await result.json()).toEqual({ ok: false })
  expect(image).toHaveBeenCalledWith('local', 's', 'u1', 0)
})

test('a provider probe inherits no active session, scratch path or unrelated secret', ({ onTestFinished }) => {
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  for (const key of [
    'PITTER_AGENT_SESSION_ID',
    'PITTER_CHAT_SCRATCH_DIR',
    'PITTER_CONNECTION',
    'PITTER_USER_DATA',
    'PRIVATE_KEY',
    'OTHER_CHAT_SCRATCH_DIR',
  ]) {
    vi.stubEnv(key, 'private')
    expect(providerEnvironment()[key]).toBeUndefined()
  }
  expect(providerEnvironment().PATH).toBe(process.env.PATH)
})
