import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { mountMachineRoutes } from '../src/hosts/machine-routes.js'
import { localMachine } from '../src/hosts/local-machine.js'

function rig(opts: { unlocked?: boolean } = {}) {
  const app = new Hono()
  const data = {
    listeners: 'p42\ncnode\nn*:5173\n',
    processes: '42 20 50 1.0 50 Mon Mar 10 10:30:00 2025 node index.js',
    uid: 50,
  }
  const signal = vi.fn(() => {
    data.listeners = ''
  })
  const machine = localMachine(
    async () => [{ pid: 20, alive: true, worktreeId: 'p', cwd: '/tmp/project' }],
    async () => data,
    signal,
  )
  mountMachineRoutes(app, { machineFor: () => ({ machine }) }, () => opts.unlocked ?? true)
  const post = (path: string, body: unknown) =>
    app.request(`/api/v1/hosts/h1${path}`, { method: 'POST', body: JSON.stringify(body) })
  return { app, post, signal }
}

test('reads ports and resources, and ends only the chosen process', async () => {
  const { app, post, signal } = rig()
  expect(await (await app.request('/api/v1/hosts/h1/ports')).json()).toMatchObject({ ports: [{ port: 5173 }] })
  expect(await (await app.request('/api/v1/hosts/h1/resources')).json()).toMatchObject({
    pitter: { memory: expect.any(Number), cpu: expect.any(Number) },
  })
  expect(await (await post('/ports/stop', { pid: 42, port: 5173 })).json()).toEqual({ state: 'stopped' })
  for (const bad of [{ port: 5173 }, { pid: 0, port: 5173 }, { pid: 42, port: 70000 }, { pid: '42', port: 1 }])
    expect((await post('/ports/stop', bad)).status).toBe(400)
  expect(signal).toHaveBeenCalledExactlyOnceWith(42, 'SIGTERM')
})

test('an empty PATH has no available CLI updates', async ({ onTestFinished }) => {
  vi.stubEnv('PATH', '')
  onTestFinished(() => {
    vi.unstubAllEnvs()
  })
  expect(await (await rig().app.request('/api/v1/hosts/h1/cli-updates')).json()).toEqual({
    supported: true,
    updates: [],
  })
})

test('from outside, the lock has to be opened to end or update anything', async () => {
  const shut = rig({ unlocked: false })
  expect((await shut.post('/ports/stop', { pid: 42, port: 5173 })).status).toBe(403)
  expect((await shut.post('/cli-updates', { agent: 'claude' })).status).toBe(403)
  expect(shut.signal).not.toHaveBeenCalled()
  const open = rig()
  expect(await (await open.post('/cli-updates', { agent: 'claude' })).json()).toMatchObject({ state: 'failed' })
  expect((await open.post('/cli-updates', { agent: 'claude; rm' })).status).toBe(400)
})
