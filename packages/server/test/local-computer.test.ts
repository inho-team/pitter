import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LookupError } from '../src/shared/errors.js'
import { expect, test, vi } from 'vitest'
import { ComputerLinks } from '../src/computer/computer-links.js'
import { ComputerControl } from '../src/computer/computer-control.js'
import { localComputer } from '../src/computer/local-computer.js'
import { cleanup, rig } from './cli-fixture.js'

const app = { id: 'org.example.notes', name: 'Notes', pid: 71 }
const window = { id: 0, title: 'Page', main: true, minimized: false, width: 300, height: 200 }
const state = { app, window, treeText: '0 window Page\n\t1 button Save', disabled: [], partial: false, shot: null }
const info = { platform: 'darwin', missing: [] as string[], locked: false }

async function fixture() {
  const t = await rig([], undefined, { disabled: true })
  t.store.setSetting('localHost', { id: 'local', name: 'This computer' })
  t.hosts.start()
  const calls: object[] = []
  const device = { ...info }
  const run = vi.fn(async (request: object): Promise<unknown> => {
    calls.push(request)
    switch ((request as { op: string }).op) {
      case 'info':
        return device
      case 'apps':
        return [app]
      case 'windows':
        return { app, windows: [window] }
      case 'read':
        return state
      case 'act':
        return { state, verified: true, front: false }
      default:
        throw new Error('unexpected call')
    }
  })
  const open = () => new ComputerLinks(t.store, t.hosts, t.deps, () => {}, localComputer(run))
  const links = open()
  const c = new ComputerControl({
    approvals: { wait: async () => 'approved' },
    links,
    lookup: t.lookup,
    computer: links.computer,
    guard: { state: () => 'armed', watch: () => () => {} },
    root: async (_id, me) => me,
    chats: { has: () => true, ready: () => true },
    tell: async () => {},
    log: () => {},
  })
  cleanup.push(() => c.close())
  const caller = t.lookup.local()
  const signal = new AbortController().signal
  const target = { me: 'test-chat', app: app.name }
  const use = async (access: 'computer:read' | 'computer:exec') => {
    const task = c.use({ ...target, reason: 'Save', access, timeoutMs: 2000 }, caller, signal)
    await vi.waitFor(() => expect(c.snapshot().asks).toHaveLength(1))
    c.answer(c.snapshot().asks[0]!.id, true)
    await task
  }
  const read = () => c.read({ ...target, shot: false }, caller)
  const click = () => c.act({ ...target, action: { kind: 'click', element: 1 } }, caller, signal)
  return { links, c, device, open, run, calls, use, read, click, target, caller, signal }
}

test('local control needs device opt-in and separate chat approval, and revocation drops both', async () => {
  const t = await fixture()
  expect(await t.links.status('local')).toEqual({ on: false })
  await expect(t.read()).rejects.toThrow(/off/)
  await expect(t.links.enable('remote')).rejects.toMatchObject({ code: 'computer_wrong_host' })
  expect(t.calls).toEqual([])
  expect(await t.links.enable('local')).toEqual({ on: true })
  expect(await t.open().status('local')).toEqual({ on: false })
  await expect(t.read()).rejects.toThrow(/permission/)
  await t.use('computer:read')
  expect(await t.read()).toMatchObject({ tree: state.treeText })
  await expect(t.click()).rejects.toThrow(/Read-only/)
  await t.use('computer:exec')
  await t.read()
  expect(await t.click()).toMatchObject({ state: 'sent' })
  expect(t.calls.at(-1)).toMatchObject({ op: 'act', app: 'pid:71', bundle: app.id, window: 0, expected: 'button Save' })
  t.device.missing = ['accessibility']
  await expect(t.click()).rejects.toThrow(/accessibility/)
  await t.links.disable('local')
  expect(t.c.snapshot().uses).toEqual([])
  await expect(t.click()).rejects.toThrow(/off/)
  expect(t.calls.filter((c) => 'op' in c && c.op === 'act')).toHaveLength(1)
})

test('revoking while permission detection is pending cancels activation', async () => {
  const t = await fixture()
  const request = Promise.withResolvers<unknown>()
  t.run.mockReturnValueOnce(request.promise)
  const turningOn = t.links.enable('local')
  await t.links.disable('local')
  request.resolve(info)
  expect(await turningOn).toEqual({ on: false })
  expect(t.links.localEnabled()).toBe(false)
})

test('malformed replies do not expose native error text or retry a write', async () => {
  const run = vi.fn(async () => ({ error: 'private contents' }))
  const computer = localComputer(run)
  const action = computer.act(
    { bundle: app.id, expected: 'button Save' },
    { app: 'pid:71', session: 'test', window: 0 },
    { kind: 'click', element: 1 },
    () => {},
  )
  await expect(action).rejects.toMatchObject({
    name: 'SendOutcomeUnknown',
    message: expect.not.stringContaining('private'),
  })
  expect(run).toHaveBeenCalledTimes(1)
})

test.runIf(process.platform === 'darwin')(
  'the helper must ask again after finding the element and before writing',
  async () => {
    const { dir } = await rig([])
    const file = join(dir, 'control-fixture')
    writeFileSync(
      file,
      `#!/bin/sh
read -r request
for step in 1 2 3; do
  echo ready
  read -r permission || exit 1
  [ "$permission" = go ] || exit 1
done
printf '%s' '${JSON.stringify({ state, verified: true, front: false })}'
`,
      { mode: 0o700 },
    )
    vi.stubEnv('PITTER_CONTROL_HELPER', file)
    try {
      const act = (ready: () => void) =>
        localComputer().act(
          { bundle: app.id, expected: 'button Save' },
          { app: 'pid:71', session: 'test', window: 0 },
          { kind: 'click', element: 1 },
          ready,
        )
      const check = vi.fn()
      await expect(act(check)).resolves.toMatchObject({ verified: true })
      expect(check).toHaveBeenCalledTimes(4)
      let remaining = 2
      await expect(
        act(() => {
          if (--remaining < 0) throw new LookupError(403, 'Stopped')
        }),
      ).rejects.toThrow('Stopped')
      let live = true
      const result = act(() => {
        if (!live) throw new LookupError(403, 'Revoked')
      })
      live = false
      await expect(result).rejects.toThrow('Revoked')
    } finally {
      vi.unstubAllEnvs()
    }
  },
)

test('foreground input binds both drag endpoints to the last window read and consumes consent', async () => {
  const t = await fixture()
  await t.links.enable('local')
  await t.use('computer:exec')
  const drag = () =>
    t.c.act(
      {
        ...t.target,
        action: { kind: 'drag', from: 0, to: 1 },
        front: { reason: 'Move', timeoutMs: 2000 },
      },
      t.caller,
      t.signal,
    )
  await expect(drag()).rejects.toThrow(/Read again/)
  await t.read()
  const pending = drag()
  await vi.waitFor(() => expect(t.c.snapshot().asks[0]?.kind).toBe('front'))
  t.c.answer(t.c.snapshot().asks[0]!.id, true)
  await expect(pending).resolves.toMatchObject({ state: 'sent' })
  expect(t.calls.at(-1)).toMatchObject({
    op: 'act',
    front: true,
    window: 0,
    expected: 'window Page',
    expectedEnd: 'button Save',
  })
  const again = drag()
  await vi.waitFor(() => expect(t.c.snapshot().asks[0]?.kind).toBe('front'))
  t.c.answer(t.c.snapshot().asks[0]!.id, false)
  await expect(again).rejects.toThrow()
  expect(t.calls.filter((c) => 'op' in c && c.op === 'act')).toHaveLength(1)
})

test('focus and pointer actions require foreground consent and a specific window', async () => {
  const run = vi.fn(async () => ({ state, verified: false, front: true }))
  const computer = localComputer(run)
  const destination = { app: 'pid:71', session: 'chat', window: window.id }
  for (const action of [
    { kind: 'key', key: 'CmdOrCtrl+A' },
    { kind: 'click', at: { x: 4, y: 7 }, count: 2 },
    { kind: 'drag', fromAt: { x: 4, y: 7 }, toAt: { x: 14, y: 17 } },
    { kind: 'scroll', at: { x: 4, y: 7 }, to: 'down' },
    { kind: 'paste', text: 'hello' },
    { kind: 'type', text: 'hello' },
  ] as const) {
    const send = (front: boolean) => computer.act({ bundle: app.id }, { ...destination, front }, action, () => {})
    expect(() => send(false)).toThrow(/--front/)
    await expect(send(true)).resolves.toMatchObject({ front: true })
    expect(run).toHaveBeenLastCalledWith(
      expect.objectContaining({ action, front: true, window: window.id }),
      expect.any(Function),
    )
  }
  expect(run).toHaveBeenCalledTimes(6)
})

test('a reply from another window with identical labels cannot replace the approved view', async () => {
  const run = vi.fn(async () => ({ state, verified: true, front: true }))
  const result = localComputer(run).act(
    { bundle: app.id, expected: 'button Save' },
    { app: 'pid:71', session: 'chat', window: 42, front: true },
    { kind: 'click', element: 1 },
    () => {},
  )
  await expect(result).rejects.toMatchObject({ name: 'SendOutcomeUnknown' })
  expect(run).toHaveBeenCalledTimes(1)
})

test('native policies enumerate only this computer and mask a denied app after restart', async () => {
  const t = await fixture()
  await expect(t.links.policyList('remote')).rejects.toMatchObject({ code: 'computer_wrong_host' })
  await t.links.enable('local')
  expect((await t.links.policyList('local')).apps).toMatchObject([{ id: app.id }])
  t.links.updatePolicy('local', { appId: app.id, mode: 'deny' }, 'local admin')
  expect(t.c.masks('local')).toContainEqual({ appId: app.id })
  expect((await t.open().policyList('local')).rules).toMatchObject([{ appId: app.id, mode: 'deny' }])
})
