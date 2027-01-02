import { expect, test, vi } from 'vitest'
import { isScope, members, newScope, runtimeEnv, sweepLostHolders, terminalEnv } from '../src/host/sweep.js'
import type { SweepProcess } from '../src/host/sweep-types.js'

const scope = '100-' + 'a'.repeat(32)
const later = '200-' + 'b'.repeat(32)
const lost = [{ hostPid: 9000001, scope }]
const scopes = new Set([scope])
const proc = (pid: number, ppid: number, props: Partial<SweepProcess> = {}): SweepProcess => ({
  pid,
  ppid,
  started: 120,
  runtime: false,
  ...props,
})
const root = proc(9000011, 1, { scope })
const child = proc(9000012, root.pid)
const grandchild = proc(9000013, child.pid)

test('runtime and shell launches do not inherit another session identity', async () => {
  const base = { PATH: '/bin', PITTER_SCOPE: later, PITTER_RUNTIME: '1' }
  expect(runtimeEnv(base)).toEqual({ PATH: '/bin', PITTER_RUNTIME: '1' })
  expect(terminalEnv(base)).toEqual({ PATH: '/bin' })
  expect(terminalEnv(base, 'broken')).toEqual({ PATH: '/bin' })
  expect(terminalEnv(base, scope)).toEqual(
    process.platform === 'win32' ? { PATH: '/bin' } : { PATH: '/bin', PITTER_SCOPE: scope },
  )
  expect(base.PITTER_SCOPE).toBe(later)
  expect(base.PITTER_RUNTIME).toBe('1')
  if (process.platform === 'win32') {
    expect(await newScope()).toBeUndefined()
    await sweepLostHolders(lost)
  }
})

test('rejects corrupt timestamps, suffixes and non-string session values', () => {
  expect(isScope(scope)).toBe(true)
  for (const bad of [
    null,
    undefined,
    {},
    1,
    '0' + scope,
    '-' + scope,
    scope + '\n',
    scope.slice(1),
    scope.slice(0, -1),
    scope.replace('100', '9007199254740992'),
  ])
    expect(isScope(bad)).toBe(false)
})

test('walks unmarked descendants in reverse order and respects each token clock', () => {
  const rows = [
    grandchild,
    child,
    root,
    proc(9000014, 1, { scope: later }),
    proc(9000015, root.pid, { started: 119 }),
    proc(9000016, root.pid, { scope: later, started: 201 }),
    proc(1, 0, { scope }),
    proc(process.pid, 1, { scope }),
  ]
  expect(members(rows, scopes)).toEqual([grandchild, child, root])
  expect(members(rows, new Set([scope, later]))).toEqual([grandchild, child, root, rows[5]])
  expect(members([root, child, root], scopes)).toEqual([])
})

test('runtime and unreadable subtrees stay protected even after reparenting', () => {
  for (const barrier of [{ runtime: true }, { protected: true }, { scope: later }]) {
    const excluded = new Set<string>()
    const marked = { ...grandchild, scope }
    expect(members([marked, { ...child, ...barrier }, root], scopes, excluded)).toEqual([root])
    expect(members([{ ...marked, ppid: 1 }], scopes, excluded)).toEqual([])
  }
})

function scanner() {
  return {
    snapshot: vi.fn(async (_scopes: ReadonlySet<string>, _oldest: number) => [root]),
    same: vi.fn(async (_p: SweepProcess) => true),
    signal: vi.fn((_pid: number, sig: NodeJS.Signals | 0) => {
      if (!sig) throw Object.assign(new Error(), { code: 'ESRCH' })
    }),
    wait: vi.fn(async (_ms: number) => {}),
  }
}

test('requires a missing holder, valid PID and unambiguous ownership', async () => {
  const io = scanner()
  await sweepLostHolders(
    [
      { hostPid: 0, scope },
      { hostPid: -2, scope: later },
      { hostPid: 2 },
      { hostPid: process.pid, scope },
      { hostPid: 3, scope: 'bad' },
    ],
    io,
  )
  expect(io.signal).not.toHaveBeenCalled()
  await sweepLostHolders([...lost, ...lost], io)
  io.signal
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      throw Object.assign(new Error(), { code: 'EPERM' })
    })
  await sweepLostHolders(lost, io)
  await sweepLostHolders(lost, io)
  expect(io.snapshot).not.toHaveBeenCalled()
})

test('retries an empty first sample, rescans for forks and checks identity before each signal', async () => {
  const io = scanner()
  io.snapshot.mockResolvedValueOnce([]).mockResolvedValueOnce([root]).mockResolvedValueOnce([child, root])
  io.same.mockResolvedValueOnce(true).mockResolvedValueOnce(true).mockResolvedValueOnce(false)
  await sweepLostHolders(lost, io)
  expect(io.snapshot).toHaveBeenCalledWith(scopes, 100)
  expect(io.snapshot).toHaveBeenCalledTimes(4)
  expect(io.same.mock.calls.flat()).toEqual([root, child, root, root])
  expect(io.signal.mock.calls).toEqual([
    [9000001, 0],
    [root.pid, 'SIGHUP'],
    [child.pid, 'SIGTERM'],
    [root.pid, 'SIGKILL'],
  ])
  expect(io.wait.mock.calls.flat()).toEqual([50, 500, 500, 2000])
})

test('stops on disappearance or a failed scan without blocking recovery', async () => {
  const io = scanner()
  io.snapshot.mockResolvedValueOnce([root]).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error())
  await sweepLostHolders(lost, io)
  await sweepLostHolders(lost, io)
  expect(io.signal.mock.calls).toEqual([
    [9000001, 0],
    [root.pid, 'SIGHUP'],
    [9000001, 0],
  ])
  expect(io.wait.mock.calls.flat()).toEqual([500])
})
