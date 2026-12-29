import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { screenEndpoint, ScreenHub } from '../src/screen-module/hub.js'
import { encodeWire } from '../src/screen-module/wire.js'
import { FakeHelper, FakeLauncher, readToken } from './fake-helper.js'
import { testDir, win } from './helpers.js'
import {
  deltas,
  NEVER,
  CLICK,
  LIVE,
  STARTING,
  FAILED,
  NO_SCREEN,
  until,
  cleanups,
  setup,
} from './screen-hub-fixture.js'

test('the app runs only while someone is viewing', async () => {
  const { launcher, watch } = await setup({ idleMs: 20 })
  expect(launcher.starts).toBe(0)
  const a = watch()
  const b = watch()
  await a.live()
  await b.live()
  expect(launcher.starts).toBe(1)
  expect(a.statuses).toEqual([STARTING, LIVE])
  await until(() => launcher.last.count('start') === 1)
  a.remove()
  b.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1) // keeps running while one remains
  b.remove()
  await until(() => launcher.last.closed && launcher.stops === 1)
  expect(launcher.starts).toBe(1)
})

test('viewing again within the idle time reuses the app', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  a.remove()
  const b = watch()
  expect(b.order).toEqual(['live', 2])
  await until(() => launcher.last.count('keyframe') === 1)
  expect(launcher.starts).toBe(1)
  expect(launcher.last.count('start')).toBe(1)
})

test('a connection with a wrong token is dropped, and a correct one deletes the token file', async () => {
  const { dir, launcher, hub, watch } = await setup({ run: async () => undefined })
  const tokenFile = join(dir, 'screen-token')
  const a = watch()
  await until(() => launcher.starts === 1)
  expect(readToken(dir)).toMatch(/^[0-9a-f]{64}$/)
  if (!win) {
    expect(statSync(tokenFile).mode & 0o777).toBe(0o600)
    expect(statSync(screenEndpoint(dir)).mode & 0o777).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
  }
  const first = readToken(dir)
  for (const token of ['', 'x'.repeat(64), '가'.repeat(64)]) {
    const wrong = await FakeHelper.connect(dir)
    wrong.json({ type: 'auth', token })
    wrong.hello()
    await until(() => wrong.closed)
  }
  const noAuth = await FakeHelper.connect(dir)
  noAuth.hello()
  await until(() => noAuth.closed)
  expect(a.statuses).toEqual([STARTING])
  expect(existsSync(tokenFile)).toBe(true)

  await launcher.launch()
  await a.live()
  expect(existsSync(tokenFile)).toBe(false)
  // A second app cannot connect with the same token, and the app connected first is unaffected.
  const second = await FakeHelper.connect(dir)
  second.json({ type: 'auth', token: first })
  await until(() => second.closed)
  expect(launcher.last.closed).toBe(false)

  await hub.stop(1000)
  const b = watch()
  await until(() => launcher.starts === 2)
  expect(readToken(dir)).not.toBe(first)
  b.remove()
})

test('drops a connection that lingers without authenticating', async () => {
  const { dir } = await setup({ authMs: 20 })
  const silent = await FakeHelper.connect(dir)
  await until(() => silent.closed)
})

test('without permission, reports the reason and does not start the screen', async () => {
  const { launcher, watch } = await setup()
  launcher.hello = { screen: false }
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.statuses).toEqual([STARTING, NO_SCREEN])
  a.input(CLICK)
  launcher.last.frames(2, 3)
  // If the app is allowed while being viewed and sends hello again, it starts then. Earlier input and frames were discarded.
  launcher.last.hello()
  await a.live()
  await until(() => launcher.last.got.length === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }])
  expect(a.kinds).toEqual([])
})

test('if the monitor is off and its size unknown, starts it, and becomes live once the size is reported', async () => {
  const { launcher, watch } = await setup()
  launcher.hello = { width: 0, height: 0 }
  const a = watch()
  await until(() => launcher.starts === 1 && launcher.last.count('start') === 1)
  expect(a.statuses).toEqual([STARTING])
  launcher.last.hello()
  await a.live()
  launcher.last.frames(2, 3)
  await until(() => a.shown() === 1)
  expect(a.statuses).toEqual([STARTING, LIVE])
  expect(launcher.last.got).toEqual([{ type: 'start' }])
  expect(launcher.starts).toBe(1)
})

test('when a new screen joins an app without permission, restarts the app to check again', async () => {
  const { launcher, watch } = await setup({ restartMs: NEVER })
  launcher.hello = { screen: false }
  const a = watch()
  for (let i = 2; i <= 5; i++) {
    await until(() => a.last()?.state === 'error')
    if (i === 5) launcher.hello = {}
    watch()
    expect(a.last()).toEqual(STARTING)
    await until(() => launcher.starts === i)
  }
  await a.live() // a deliberate restart does not count as a death
  expect(launcher.helpers.slice(0, -1).every((h) => h.closed)).toBe(true)
  expect(launcher.stops).toBe(4)
})

test('with only the input permission missing, it is view only', async () => {
  const { launcher, watch } = await setup()
  launcher.hello = { input: false }
  const a = watch()
  await a.live()
  expect(a.last()).toEqual({ ...LIVE, canControl: false })
  a.input(CLICK)
  // While someone is viewing, the app is reused.
  const b = watch()
  await until(() => launcher.last.count('keyframe') === 1)
  expect(launcher.last.count('pointer')).toBe(0)
  expect(launcher.starts).toBe(1)
  // A new screen that joins when nobody is viewing checks the permissions again.
  a.remove()
  b.remove()
  launcher.hello = {}
  const c = watch()
  await c.live()
  expect(c.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(2)
})

test('input and acks do not reach the app while control is not possible', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  const b = watch()
  a.input({ type: 'text', text: 'before start' })
  await a.live()
  a.ack(0)
  a.remove()
  a.remove()
  a.input({ type: 'text', text: 'after leaving' })
  b.input(CLICK)
  await until(() => launcher.last.count('pointer') === 1)
  expect(launcher.last.got).toEqual([{ type: 'start' }, { type: 'release' }, CLICK])
})

test('when a screen leaves, held keys are released', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  a.input({ type: 'key', code: 'ShiftLeft', down: true, mods: 1 })
  a.remove()
  await until(() => launcher.last.count('release') === 1)
  expect(launcher.last.got.map((m) => m.type)).toEqual(['start', 'key', 'release'])
})

test('restarts the app if it dies, and stops after three deaths', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  for (let i = 1; i <= 3; i++) {
    await until(() => a.statuses.length === 2 * i) // starting, live at each start
    launcher.last.quit()
  }
  await until(() => a.last()?.state === 'error')
  expect(a.statuses).toEqual([STARTING, LIVE, STARTING, LIVE, STARTING, LIVE, FAILED])
  expect(launcher.starts).toBe(3)
  const b = watch() // a new screen makes it try again
  await b.live()
  expect(a.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(4)
})

test('deaths from long ago do not count', async () => {
  const { launcher, watch } = await setup({ deathWindowMs: 0 })
  const a = watch()
  for (let i = 1; i <= 5; i++) {
    await until(() => a.statuses.length === 2 * i) // starting, live at each start
    launcher.last.quit()
  }
  await until(() => a.statuses.length === 12)
  expect(a.last()).toEqual(LIVE)
  expect(launcher.starts).toBe(6)
})

test('a restarted app continues with the configuration and a keyframe, and a lagging screen is not stuck', async () => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  launcher.last.frames(2, 3, ...deltas(60))
  await until(() => a.shown() === 46)
  launcher.last.quit()
  await until(() => launcher.starts === 2 && a.last()?.state === 'live')
  launcher.last.frames(2, 3, 4) // still behind, so it does not receive these
  await until(() => launcher.last.got.some((m) => m.type === 'hold' && m.on === true))
  expect(a.shown()).toBe(46)
  a.ack(46)
  await until(() => launcher.last.count('keyframe') === 1)
  expect(launcher.last.got.at(-2)).toEqual({ type: 'hold', on: false })
  launcher.last.frames(4, 3, 4)
  await until(() => a.shown() === 48)
  expect(a.order.slice(-4)).toEqual(['live', 2, 3, 4])
})

test.each([
  ['unknown kind', Buffer.from([0, 0, 0, 1, 9])],
  ['packet too large', Buffer.from([0xff, 0xff, 0xff, 0xff])],
  ['broken JSON', encodeWire(1, Buffer.from('{'))],
  ['unknown JSON', encodeWire(1, Buffer.from('{"type":"x"}'))],
  ['short frame', encodeWire(2, Buffer.from([3]))],
  ['unknown frame', encodeWire(2, Buffer.alloc(16, 9))],
  ['keyframe without a configuration', encodeWire(2, Buffer.concat([Buffer.from([3]), Buffer.alloc(15)]))],
])('drops and restarts the app if it sends something wrong: %s', async (_name, bytes) => {
  const { launcher, watch } = await setup()
  const a = watch()
  await a.live()
  const first = launcher.last
  first.raw(bytes)
  await until(() => first.closed && launcher.starts === 2)
  await a.live()
})

test('a failed start counts as a death, and the error content is not logged', async () => {
  const run = async () => {
    throw Object.assign(new Error('secret path'), { code: 'ENOENT' })
  }
  const { launcher, logs, watch } = await setup({ run })
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.last()).toEqual(FAILED)
  expect(launcher.starts).toBe(3)
  expect(logs.join('\n')).toContain('ENOENT')
  expect(logs.join('\n')).not.toContain('secret')
})

test('an app that does not connect in time counts as a death', async () => {
  const { launcher, watch } = await setup({ connectMs: 20, run: async () => undefined })
  const a = watch()
  await until(() => a.last()?.state === 'error')
  expect(a.last()).toEqual(FAILED)
  expect(launcher.starts).toBe(3)
})

test('if stopped while starting, ends the app and does not accept a late connection', async () => {
  let go!: () => void
  const gate = new Promise<void>((r) => (go = r))
  const { dir, launcher, hub, watch } = await setup({ run: () => gate })
  const a = watch()
  await until(() => launcher.starts === 1)
  const token = readToken(dir)
  const stopped = hub.stop(4403)
  expect(a.closed).toEqual([4403])
  expect(existsSync(join(dir, 'screen-token'))).toBe(false)
  const late = await FakeHelper.connect(dir)
  late.json({ type: 'auth', token })
  await until(() => late.closed)
  go()
  await stopped
  expect([launcher.starts, launcher.stops]).toEqual([1, 1])
  expect(a.statuses).toEqual([STARTING])
})

test('does not start if stopped before starting', async () => {
  const { dir, launcher, hub, watch } = await setup()
  watch()
  await hub.stop(4403)
  expect(launcher.starts).toBe(0)
  expect(existsSync(join(dir, 'screen-token'))).toBe(false)
})

test('stopping closes the screens and discards input, and it can be opened again', async () => {
  const { launcher, hub, watch } = await setup()
  const a = watch()
  await a.live()
  const helper = launcher.last
  const stopped = hub.stop(4403)
  a.input(CLICK)
  await stopped
  await until(() => helper.closed)
  expect(helper.count('pointer')).toBe(0)
  expect(a.closed).toEqual([4403])
  const b = watch()
  await b.live()
  a.input(CLICK)
  b.input({ type: 'text', text: 'b' })
  await until(() => launcher.last.count('text') === 1)
  expect(launcher.last.count('pointer')).toBe(0)
})

test('after closing, accepts neither screens nor permission checks', async () => {
  const { dir, launcher, hub, watch } = await setup()
  await hub.close()
  expect(watch().closed).toEqual([1001])
  await expect(hub.askPermission()).rejects.toThrow()
  await expect(FakeHelper.connect(dir)).rejects.toThrow()
  expect(launcher.starts).toBe(0)
})

test('a permission check starts the app and requests what is missing, and asking again starts it anew', async () => {
  const seen: object[] = []
  const { launcher, hub } = await setup({ onPermission: (p) => seen.push(p) })
  launcher.hello = { screen: false, input: false }
  expect(await hub.askPermission()).toEqual({ screen: false, input: false })
  await until(() => launcher.last.got.length === 1)
  expect(launcher.last.got).toEqual([{ type: 'request' }])
  launcher.hello = {}
  expect(await hub.askPermission()).toEqual({ screen: true, input: true })
  expect(launcher.starts).toBe(2)
  expect(await hub.askPermission()).toEqual({ screen: true, input: true })
  expect(launcher.starts).toBe(2)
  expect(launcher.last.got).toEqual([]) // does not capture when nobody is viewing
  expect(seen).toEqual([
    { screen: false, input: false },
    { screen: true, input: true },
  ])
})

test('an app that finished a permission check also ends after the idle time', async () => {
  const { launcher, hub } = await setup({ idleMs: 20 })
  await hub.askPermission()
  await until(() => launcher.last.closed && launcher.stops === 1)
})

test('if the app keeps failing or is stopped, the permission check ends too', async () => {
  const failing = await setup({ run: () => Promise.reject(new Error('x')) })
  await expect(failing.hub.askPermission()).rejects.toThrow('screen app')
  const waiting = await setup({ run: async () => undefined })
  const asked = expect(waiting.hub.askPermission()).rejects.toThrow('screen app')
  await waiting.hub.stop(4403)
  await asked
})

test('the screen still appears when saving the permissions fails', async () => {
  const onPermission = () => {
    throw new Error('disk')
  }
  const { launcher, watch } = await setup({ onPermission })
  await watch().live()
  expect(launcher.starts).toBe(1)
})

test.skipIf(win)('removes only a socket left by the previous daemon, then opens', async () => {
  const dir = testDir()
  mkdirSync(dir, { mode: 0o700 })
  cleanups.push(() => rm(dir, { recursive: true, force: true }))
  const launcher = new FakeLauncher(dir)
  const hub = () => new ScreenHub({ dir, launcher, log: () => undefined })
  // If a socket opened under another name is moved, the file remains even after the server closes.
  const old = createServer()
  await new Promise<void>((r) => old.listen(join(dir, 'old.sock'), r))
  renameSync(join(dir, 'old.sock'), screenEndpoint(dir))
  await new Promise((r) => old.close(r))
  expect(existsSync(screenEndpoint(dir))).toBe(true)
  const first = hub()
  await first.listen()
  await first.close()

  writeFileSync(screenEndpoint(dir), 'not a socket')
  await expect(hub().listen()).rejects.toThrow()
  expect(existsSync(screenEndpoint(dir))).toBe(true)
})

test.skipIf(win)('gives a clear error if the socket path is too long', () => {
  expect(() => screenEndpoint(`/tmp/${'a'.repeat(100)}`)).toThrow('Screen socket path too long')
})

test('a helper without masking support receives no capture request', async () => {
  const { hub, launcher } = await setup()
  launcher.hello = { privacy: false }
  let failed = false
  hub.add(
    {
      send(data) {
        if (!(data instanceof Uint8Array) && data.state === 'error') failed = true
      },
      close() {},
    },
    [{ appId: 'sensitive' }],
  )
  await until(() => failed)
  expect(launcher.last.count('start')).toBe(0)
})
test('privacy updates carry counts, never app identifiers or window titles', async () => {
  const { hub, launcher, logs } = await setup()
  const statuses: unknown[] = []
  const masks = [{ appId: 'sensitive', title: 'private sample' }]
  hub.add(
    {
      send(data) {
        statuses.push(data)
      },
      close() {},
    },
    masks,
  )
  await until(() => launcher.helpers[0]?.count('start') === 1)
  expect(launcher.last.got[0]).toEqual({ type: 'start', masks })
  launcher.last.hello({ masked: 2, secure: true })
  await until(() => statuses.length >= 3)
  expect(statuses.at(-1)).toMatchObject({ state: 'live', canControl: true, masked: 2, secure: true })
  expect(JSON.stringify({ statuses, logs })).not.toContain('private sample')
})
