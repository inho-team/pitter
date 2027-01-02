import { expect, test } from 'vitest'
import type { ClusterRequest } from '@pitter/protocol'
import { ClusterRouter } from '../src/hosts/cluster-routing.js'
import type { FleetWork } from '../src/hosts/fleet-policy.js'

const idle = { used: 0, limit: 1 }
const host = {
  tags: ['git'],
  ai: idle,
  build: idle,
  device: idle,
  ramGB: 8,
  diskGB: 120,
  sleeping: false,
  battery: null,
}
const load = { waiting: 0, coordinatorActive: false }
const work: FleetWork = {
  project: 'p',
  origin: 'a',
  session: 'worker',
  task: 'review',
  independent: true,
  dirty: false,
  started: false,
  deviceBound: false,
  privileged: false,
  systems: ['darwin', 'win32'],
  repository: 'repo',
  commit: 'rev',
  role: 'reviewer',
}

function setup(change: Partial<FleetWork> = {}) {
  return new ClusterRouter({
    work: (id) => ({ ...work, session: id, ...change }),
    coordinator: (project, session) => project === 'p' && session.startsWith('lead-'),
    grants: (id) =>
      ['a', 'b'].includes(id)
        ? [
            {
              project: 'p',
              system: id === 'a' ? 'darwin' : 'win32',
              repository: 'repo',
              commit: 'rev',
              role: 'reviewer',
            },
          ]
        : [],
  })
}

function job(id: string, placement: ClusterRequest['placement'] = 'pinned'): ClusterRequest {
  return { id, host: 'a', kind: 'ai', placement, requires: ['git'] }
}

test('lends all three slots and admits a verified coordinator on the first return', () => {
  const router = setup()
  router.report('a', { ...host, ai: { used: 0, limit: 3 } }, 0, load)
  const first = router.submit(job('one'), 0)
  if (first.state !== 'leased') throw Error('missing lease')
  expect(router.start(first, 0)).toBe(true)
  expect(router.submit(job('two'), 0).state).toBe('leased')
  expect(router.submit(job('three'), 0).state).toBe('leased')
  router.submit(job('worker'), 1)
  expect(router.submit(job('lead-one'), 2).state).toBe('waiting')
  expect(router.finish(first, 3)).toBe(true)
  expect(router.submit(job('lead-one'), 3).state).toBe('leased')
  expect(router.submit(job('worker'), 3).state).toBe('waiting')
})

test.each([89999, 90000])('keeps the original FIFO timestamp after retries at %i ms', (now) => {
  const router = setup()
  router.report('a', { ...host, ai: { used: 0, limit: 0 } }, 0, load)
  router.submit(job('worker'), 0)
  expect(router.submit(job('lead-one'), 1).state).toBe('waiting')
  router.submit(job('worker'), now - 1)
  router.report('a', host, now, load)
  expect(router.submit(job('worker'), now).state).toBe(now === 90000 ? 'leased' : 'waiting')
})

test.each([44999, 45000])('expires observations separately from leases at %i ms', (now) => {
  const router = setup()
  router.report('b', host, 0, load)
  expect(router.submit(job('work', 'portable'), now).state).toBe(now === 45000 ? 'waiting' : 'leased')
})

test.each([
  { dirty: true },
  { started: true },
  { independent: false },
  { deviceBound: true },
  { privileged: true },
  { task: 'install' },
  { task: 'deploy' },
  { task: 'verification' },
  { systems: ['darwin'] },
  { repository: 'other' },
  { commit: 'unknown' },
  { role: 'other' },
  { project: 'other' },
])('excludes unsafe or unsupported destinations for %j', (change) => {
  const router = setup(change)
  router.report('b', host, 0, load)
  expect(router.submit(job('work', 'portable'), 1).state).toBe('waiting')
  expect(router.summary(1).waiting[0]?.destinations).toEqual([])
  expect(router.move({ id: 'work', to: 'b' }, 1)).toBe(false)
})

test('keeps the selected destination and fences retries after disconnection', () => {
  const router = setup({ task: 'research' })
  router.report('a', { ...host, ai: { used: 1, limit: 1 } }, 0, load)
  router.report('b', host, 0, load)
  const request = job('work', 'portable')
  const first = router.submit(request, 1)
  if (first.state !== 'leased') throw Error('missing lease')
  expect(first.host).toBe('b')
  router.disconnect('b', 2)
  router.report('a', host, 3, load)
  expect(router.submit(request, 4).state).toBe('waiting')
  router.report('b', host, 5, load)
  expect(router.start(first, 5)).toBe(false)
  expect(router.submit(request, 5)).toMatchObject({ host: 'b', state: 'leased' })
})

test.each([
  [1, 0, 0, 'a'],
  [1, 1, 0, 'b'],
  [2, 0, 0, 'b'],
  [2, 0, 2, 'a'],
] as const)('compares capacity and backlog, then prefers local (%i,%i,%i)', (limit, local, remote, expected) => {
  const router = setup()
  router.report('a', host, 0, { ...load, waiting: local })
  router.report('b', { ...host, ai: { used: 0, limit } }, 0, { ...load, waiting: remote })
  expect(router.submit(job('work', 'portable'), 1)).toMatchObject({ host: expected })
  expect(router.decision('work')).toMatchObject({ host: expected, waiting: expected === 'a' ? local : remote })
})

test('does not give a second coordinator priority', () => {
  const router = setup()
  router.report('a', { ...host, ai: { used: 1, limit: 1 } }, 0, load)
  router.submit(job('worker'), 1)
  router.submit(job('lead-two'), 2)
  router.report('a', { ...host, ai: { used: 1, limit: 2 } }, 3, { ...load, coordinatorActive: true })
  expect(router.submit(job('worker'), 3).state).toBe('leased')
})

test('does not route through missing load data, unsupported tools or unapproved hosts', () => {
  const router = setup()
  router.report('a', host, 0)
  router.report('b', { ...host, tags: [] }, 0, load)
  router.report('c', host, 0, load)
  expect(router.submit(job('work', 'portable'), 1).state).toBe('waiting')
})

test('keeps device jobs local even with a portable label', () => {
  const router = setup()
  router.report('b', host, 0, load)
  expect(router.submit({ ...job('device', 'portable'), kind: 'device' }, 0).state).toBe('waiting')
})

test('prefers FIFO when a coordinator already holds a local lease', () => {
  const router = setup()
  router.report('a', host, 0, load)
  router.submit(job('lead-one'), 0)
  router.submit(job('worker'), 1)
  router.submit(job('lead-two'), 2)
  router.report('a', { ...host, ai: { used: 0, limit: 2 } }, 3, load)
  expect(router.submit(job('worker'), 3).state).toBe('leased')
})

test('does not infer priority from the request id', () => {
  const router = setup({ session: 'worker' })
  router.report('a', { ...host, ai: { used: 1, limit: 1 } }, 0, load)
  router.submit(job('worker'), 1)
  router.submit(job('lead-one'), 2)
  router.report('a', host, 3, load)
  expect(router.submit(job('worker'), 3).state).toBe('leased')
})

test('exposes only measurements and keeps the last observation time offline', () => {
  const router = setup()
  const metrics = { ...load, cpuPercent: 0, swapGB: 0, command: 'private' }
  router.report('a', { ...host, ai: { limit: 0, used: 0 }, tags: ['private'] }, 10, metrics)
  router.submit(job('private'), 11)
  expect(router.observations(20)[0]).toMatchObject({
    state: 'online',
    at: 10,
    cpuPercent: 0,
    swapGB: 0,
    waiting: 0,
    oldestWaitMs: null,
    queuedHere: 1,
    oldestHereMs: 9,
    ai: { limit: 0, used: 0 },
  })
  expect(JSON.stringify(router.observations(20))).not.toContain('private')
  expect(router.observations(45010)[0]).toMatchObject({ state: 'offline', at: 10, ai: null })
})

test('cannot pass a remote destination off as local for fixed work', () => {
  const router = setup({ dirty: true })
  router.report('b', host, 0, load)
  expect(router.submit({ ...job('worker'), host: 'b' }, 1).state).toBe('waiting')
})

test.each(['ai', 'build', 'device'] as const)('does not free an expired running %s job by observing it', (kind) => {
  const router = setup()
  router.report('a', host, 0, load)
  const lease = router.submit({ ...job('lead-one'), kind }, 0)
  if (lease.state !== 'leased') throw Error('missing lease')
  expect(router.start(lease, 1)).toBe(true)
  expect(router.observations(29999)[0]?.[kind]).toEqual({ used: 1, limit: 1 })
  if (kind === 'ai') expect(router.aiCapacity('a', 30000)).toBeUndefined()
  const row = router.observations(30000)[0]!
  expect(row[kind]).toBeNull()
  expect(row.queuedHere).toBe(0)
  if (kind === 'ai') {
    expect(row.coordinatorActive).toBeNull()
    expect(router.aiCapacity('a', 30000)).toBeUndefined()
  } else expect(row.ai).toEqual(idle)
  expect(router.observations(30000)[0]).toEqual(row)
  expect(router.submit({ ...job('lead-one'), kind }, 30000).state).toBe('uncertain')
})

test('projects an expired unstarted lease into the queue without replacing its owner', () => {
  const router = setup()
  router.report('a', host, 0, load)
  const lease = router.submit(job('lead-one'), 1)
  if (lease.state !== 'leased') throw Error('missing lease')
  expect(router.observations(30000)[0]).toMatchObject({ coordinatorActive: true, queuedHere: 0 })
  expect(router.observations(30001)[0]).toMatchObject({
    coordinatorActive: false,
    queuedHere: 1,
    oldestHereMs: 30000,
    ai: idle,
  })
  expect(router.observations(44999)[0]?.state).toBe('online')
  expect(router.observations(45000)[0]).toMatchObject({ state: 'offline', ai: null, at: 0 })
  // A later dashboard clock cannot invalidate the scheduler's current lease.
  expect(router.start(lease, 30000)).toBe(true)
})
