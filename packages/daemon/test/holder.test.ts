import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { HostClient } from '../src/host/client.js'
import { hostAddress, startHost } from '../src/host/process.js'
import { RawTail, TAIL_BYTES } from '../src/host/tail.js'
import { SessionManager } from '../src/session-manager.js'
import {
  cleanup,
  conptyDllPath,
  ENTER,
  hostBinary,
  isAlive,
  printLine,
  root,
  sleep,
  testDir,
  testShell,
  waitFor,
} from './helpers.js'
import { flood } from './scenario.js'

test('keeps the last four MiB byte for byte across growth, wraparound and oversized writes', () => {
  const tail = new RawTail()
  let raw = Buffer.alloc(0)
  for (const size of [4096, 3, 3800000, 500000, TAIL_BYTES + 7, 3]) {
    const part = Buffer.alloc(size, Buffer.from('가나다'))
    tail.push(part)
    raw = Buffer.concat([raw, part])
    const replay = tail.replay()
    expect(Buffer.from(tail.replay(raw.length - 3).dataBase64, 'base64').equals(raw.subarray(-3))).toBe(true)
    expect(replay.total).toBe(raw.length)
    expect(replay.truncated).toBe(raw.length > TAIL_BYTES)
    expect(Buffer.from(replay.dataBase64, 'base64').equals(raw.subarray(-TAIL_BYTES))).toBe(true)
  }
})

// Synchronous setup in other tests can block this worker across the timer deadline.
test(
  'idle only starts without live shells, even after the daemon disconnects',
  { concurrent: false },
  async ({ onTestFinished }) => {
    const dir = testDir()
    onTestFinished(() => cleanup(dir))
    const address = await startHost({ dir, binary: hostBinary, idleTimeoutMs: 500 })
    const a = await HostClient.connect({ ...address, startBuffered: false })
    onTestFinished(() => a.destroy())
    await a.call({
      op: 'spawn',
      ptyId: 1,
      ...testShell(),
      cwd: dir,
      cols: 80,
      rows: 24,
      env: Object.entries(process.env),
      conptyDllPath,
    })
    await a.call({ op: 'detach' })
    await sleep(1100)
    const b = await HostClient.connect({ ...address, startBuffered: false })
    onTestFinished(() => b.destroy())
    expect(b.hello.pid).toBe(a.hello.pid)
    expect(b.hello.sessions).toHaveLength(1)
    await b.call({ op: 'dispose', ptyId: 1 })
    await waitFor(() => expect(isAlive(a.hello.pid)).toBe(false))
    expect(b.idle).toBe(true)
  },
)

test.skipIf(process.platform === 'win32')(
  'a normal exit clears ownership while the daemon is away',
  async ({ onTestFinished }) => {
    const dir = testDir()
    onTestFinished(() => cleanup(dir))
    const manager = await SessionManager.open({ dir, binary: hostBinary, build: 'scope', onHostLost: () => {} })
    onTestFinished(() => manager.destroy())
    const session = await manager.create({
      cwd: dir,
      cols: 80,
      rows: 24,
      shell: {
        file: '/bin/sh',
        args: ['-c', 'for i in 1 2 3 4 5 6 7 8 9 10; do test -f finish && exit 0; sleep 1; done'],
      },
    })
    const folder = join(dir, 'sessions', session.id)
    const { hostPid, ptyId } = JSON.parse(readFileSync(join(folder, 'session.json'), 'utf8'))
    const record = join(folder, `session.scope.${hostPid}.${ptyId}`)
    await manager.detach()
    expect(existsSync(record)).toBe(true)
    writeFileSync(join(dir, 'finish'), '')
    await waitFor(() => expect(existsSync(record)).toBe(false))
  },
)

test('a new build drains the old generation without mixing equal PTY ids', async ({ onTestFinished }) => {
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  const lost: string[] = []
  const open = async (build: string) => {
    const manager = await SessionManager.open({
      dir,
      build,
      binary: hostBinary,
      conptyDllPath,
      onHostLost: (r) => lost.push(r),
    })
    onTestFinished(() => manager.destroy())
    return manager
  }
  const options = { cwd: dir, cols: 80, rows: 24, shell: testShell() }
  const pid = (id: string) =>
    JSON.parse(readFileSync(join(dir, 'sessions', id, 'session.json'), 'utf8')).hostPid as number
  const a = await open('a')
  const first = await a.create(options)
  const old = pid(first.id)
  await a.detach()
  const b = await open('b')
  const second = await b.create(options)
  expect(pid(second.id)).not.toBe(old)
  expect(b.list()[0]).toMatchObject({ pid: first.pid, alive: true, gap: false })
  b.write(first.id, 'exit 7' + ENTER)
  await waitFor(() => expect(isAlive(old)).toBe(false), 5000)
  expect(b.list()[0]).toMatchObject({ alive: false, exitCode: 7 })
  expect(lost).toEqual([])
  let text = ''
  await b.attach(second.id, {
    snapshot: () => {},
    data: (s) => {
      text += s
    },
    resize: () => {},
    exit: () => {},
  })
  b.write(second.id, printLine('still', '-alive'))
  await waitFor(() => expect(text).toContain('still-alive'))
})

test('after holder loss restores the checkpoint and newer output without rerunning the shell', async ({
  onTestFinished,
}) => {
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  mkdirSync(dir, { mode: 0o700 })
  const address = hostAddress(dir)
  writeFileSync(address.tokenPath, randomBytes(32).toString('hex'), { mode: 0o600 })
  const child = spawn(
    process.execPath,
    [join(root, 'out/app/daemon.mjs'), '--pitter-holder', dir, hostBinary, '15000'],
    { stdio: 'ignore', windowsHide: true },
  )
  const ready = await HostClient.connect({ ...address, startBuffered: false })
  expect(ready.hello.pid).toBe(child.pid)
  ready.destroy()
  const options = { dir, binary: hostBinary, conptyDllPath, onHostLost: () => {} }
  const a = await SessionManager.open(options)
  onTestFinished(() => a.destroy())
  const { id } = await a.create({ cwd: dir, cols: 80, rows: 24, shell: testShell() })
  const checkpoint = join(dir, 'sessions', id, 'checkpoint.json')
  a.write(id, flood(500000) + ENTER)
  await waitFor(() => expect(existsSync(checkpoint)).toBe(true))
  let text = ''
  await a.attach(id, {
    snapshot: () => {},
    data: (s) => {
      text += s
    },
    resize: () => {},
    exit: () => {},
  })
  a.write(id, printLine('latest', '-42'))
  await waitFor(() => expect(text).toContain('latest-42'))
  await a.detach()
  const holder = await waitFor(() => HostClient.connect({ ...hostAddress(dir), startBuffered: false }))
  expect(holder.hello.pid).toBe(child.pid)
  const shell = holder.hello.sessions[0]!.pid
  expect(isAlive(shell)).toBe(true)
  child.kill('SIGTERM')
  await waitFor(() => expect(isAlive(shell)).toBe(false))
  await waitFor(() => expect(isAlive(holder.hello.pid)).toBe(false))
  const b = await SessionManager.open(options)
  onTestFinished(() => b.destroy())
  expect(b.list()).toMatchObject([{ id, alive: false, gap: true }])
  let restored = ''
  await b.attach(id, {
    snapshot: (s) => {
      restored = s.serialized
    },
    data: () => {},
    resize: () => {},
    exit: () => {},
  })
  expect(restored).toContain('n500000.')
  expect(restored).toContain('latest-42')
})

test('adopts a terminal from the unversioned holder and retires it only after exit', async ({ onTestFinished }) => {
  const dir = testDir()
  onTestFinished(() => cleanup(dir))
  const address = await startHost({ dir, binary: hostBinary, idleTimeoutMs: 15000 })
  const ready = await HostClient.connect({ ...address, startBuffered: false })
  const { pid } = ready.hello
  ready.destroy()
  const lost: string[] = []
  const options = { dir, binary: hostBinary, conptyDllPath, onHostLost: (reason: string) => lost.push(reason) }
  const old = await SessionManager.open(options)
  onTestFinished(() => old.destroy())
  const first = await old.create({ cwd: dir, cols: 80, rows: 24, shell: testShell() })
  const second = await old.create({ cwd: dir, cols: 80, rows: 24, shell: testShell() })
  await old.detach()
  const next = await SessionManager.open({ ...options, build: 'new' })
  onTestFinished(() => next.destroy())
  expect(next.list().find((s) => s.id === first.id)).toMatchObject({
    id: first.id,
    pid: first.pid,
    alive: true,
    gap: false,
  })
  next.write(second.id, 'exit 8' + ENTER)
  await waitFor(() => expect(next.list().find((s) => s.id === second.id)).toMatchObject({ alive: false, exitCode: 8 }))
  expect(isAlive(pid)).toBe(true)
  next.write(first.id, 'exit 7' + ENTER)
  await waitFor(() => expect(isAlive(pid)).toBe(false))
  expect(next.list().find((s) => s.id === first.id)).toMatchObject({ alive: false, exitCode: 7 })
  expect(lost).toEqual([])
})
