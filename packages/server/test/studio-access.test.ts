import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { RemoteAccess } from '../src/remote/remote.js'
import { studioAccess, mountUnityStudio } from '../src/app/studio-access.js'
import { tempStore } from './temp-store.js'

test('native tickets are single use, studio only and revoked with the phone', async () => {
  const remote = new RemoteAccess(tempStore())
  const { device, token } = remote.claim(remote.createCode().code, 'phone', 'phone-key')
  const app = new Hono(),
    access = studioAccess(remote)
  access.mount(app, async (c) => {
    const jkt = c.req.header('dpop')
    return jkt === undefined ? undefined : { jkt, use: () => true }
  })
  app.get('/studio', (c) => c.text('editor'))
  app.all('*', async (c) => c.text('', (await access.authorized(c)) ? 200 : 401))
  const issue = (headers: Record<string, string>) =>
    app.request('/api/v1/video/studio-ticket', { method: 'POST', headers })
  const authorization = 'Bearer ' + token
  expect((await issue({ authorization, dpop: 'phone-key', origin: 'https://example.org' })).status).toBe(401)
  expect((await issue({ cookie: 'pitter_device=' + token })).status).toBe(401)
  expect((await issue({ authorization })).status).toBe(401)
  expect((await issue({ authorization, dpop: 'other-key' })).status).toBe(401)
  const { ticket } = await (await issue({ authorization, dpop: 'phone-key' })).json()
  const open = () => app.request('/studio', { headers: { 'X-Pitter-Studio': ticket } })
  const session = (await open()).headers.get('set-cookie')!
  expect(session).toContain('HttpOnly')
  expect(session).toContain('Secure')
  expect(session).not.toContain(token)
  expect((await open()).status).toBe(401)
  const read = async (path: string) =>
    (await app.request('/api/v1/' + path, { headers: { cookie: session.split(';')[0]! } })).status
  expect(await read('hosts')).toBe(401)
  expect(await read('video/jobs')).toBe(200)
  expect(await read('scenes')).toBe(200)
  expect(session).toContain('Max-Age=1800')
  const post = async (path: string, action = 'open') =>
    (
      await app.request('/api/v1/video/' + path, {
        method: 'POST',
        headers: { cookie: session.split(';')[0]! },
        body: JSON.stringify({ action }),
      })
    ).status
  for (const path of ['frame', 'model', 'jobs', 'jobs/id/cancel', 'unity']) expect(await post(path)).toBe(401)
  expect(await post('studio', 'preview')).toBe(200)
  expect(await post('studio', 'edit')).toBe(401)
  expect(await post('studio', 'history')).toBe(401)
  remote.revoke(device.id)
  expect(await read('video/jobs')).toBe(401)
})
test('only named Unity actions reach the desktop approval bridge', async () => {
  const app = new Hono(),
    invoke = vi.fn(async () => null)
  mountUnityStudio(app, invoke)
  const invokeAction = (action: string) =>
    app.request('/api/v1/video/unity', { method: 'POST', body: JSON.stringify({ action, path: '/tmp/other' }) })
  expect((await invokeAction('run')).status).toBe(400)
  expect(invoke).not.toHaveBeenCalled()
  expect(await (await invokeAction('status')).json()).toBeNull()
  expect(invoke).toHaveBeenCalledWith('status')
})
