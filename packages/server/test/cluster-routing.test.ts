import { test, expect } from 'vitest'
import { ClusterRequest as Request, type ClusterReport as Report, ClusterSummary } from '@pitter/protocol'
import { ClusterRouter } from '../src/hosts/cluster-routing.js'

const job: Request = { id: 'key', host: 'a', placement: 'portable', requires: ['cuda'], kind: 'ai' }
const free = { used: 0, limit: 1 }
const host: Report = {
  tags: ['cuda'],
  ai: free,
  build: free,
  device: free,
  ramGB: 12,
  diskGB: 120,
  sleeping: false,
  battery: 80,
}

function setup(a: Partial<Report> = {}) {
  const router = new ClusterRouter()
  router.report('a', { ...host, ...a }, 0)
  router.report('b', host, 0)
  return router
}

test.each([{ ai: { used: 1, limit: 1 } }, { tags: [] }, { sleeping: true }, { battery: 20 }, { ramGB: 0 }])(
  'spills only to a capable spare host for %j',
  (pressure) => {
    const router = setup(pressure)
    expect(router.submit(job, 0)).toMatchObject({ host: 'b', state: 'leased' })
    expect(router.submit({ ...job, id: 'two' }, 0)).toMatchObject({ state: 'waiting' })
  },
)

test('keeps pinned work on the designated host even if disconnected', () => {
  const router = setup()
  router.disconnect('a', 1)
  expect(router.submit({ ...job, placement: 'pinned' }, 1)).toMatchObject({ state: 'waiting', reason: 'offline' })
  expect(router.move({ id: job.id, to: 'b' }, 1)).toBe(false)
  expect(router.summary(1).waiting[0]?.destinations).toEqual([])
  expect(router.submit({ ...job, id: 'two' }, 1)).toMatchObject({ host: 'b' })
})

test('fences an old lease after reconnection', () => {
  const router = setup()
  const first = router.submit(job, 0)
  router.report('b', host, 60000)
  router.report('a', host, 60001)
  const next = router.submit(job, 60001)
  expect(next).toMatchObject({ host: 'b', state: 'leased' })
  if (first.state !== 'leased' || next.state !== 'leased') throw Error('missing assignment')
  expect(next.fencing_token).toBeGreaterThan(first.fencing_token)
  expect(router.start(first, 60001)).toBe(false)
  expect(router.start(next, 60001)).toBe(true)
  expect(router.finish(first, 60001)).toBe(false)
  expect(router.finish(next, 60001)).toBe(true)
})

test('allows one start and one commit across retries and a changed origin', () => {
  const router = setup()
  const lease = router.submit(job, 0)
  if (lease.state !== 'leased') throw Error('missing assignment')
  expect(router.submit({ ...job, host: 'b' }, 1)).toEqual(lease)
  expect(router.start(lease, 1)).toBe(true)
  expect(router.start(lease, 1)).toBe(false)
  expect(router.finish(lease, 2)).toBe(true)
  expect(router.finish(lease, 2)).toBe(false)
  expect(router.submit(job, 60000).state).toBe('done')
})

test('never replays started work on a lost acknowledgement', () => {
  const router = setup()
  const lease = router.submit(job, 0)
  if (lease.state !== 'leased') throw Error('missing assignment')
  expect(router.start(lease, 0)).toBe(true)
  router.report('b', host, 60000)
  expect(router.finish(lease, 60000)).toBe(false)
  expect(router.submit(job, 60000).state).toBe('uncertain')
})

test('a missing reading revokes an unstarted assignment, not an active execution', () => {
  const router = setup()
  const lease = router.submit(job, 0)
  if (lease.state !== 'leased') throw Error('missing assignment')
  router.report('a', { ...host, battery: undefined }, 1)
  expect(router.start(lease, 1)).toBe(false)
  const replacement = router.submit(job, 1)
  expect(replacement).toMatchObject({ state: 'leased', host: 'b' })
  if (replacement.state !== 'leased') throw Error('missing replacement')
  expect(router.start(replacement, 2)).toBe(true)
  router.report('b', { ...host, sleeping: true }, 3)
  expect(router.finish(replacement, 4)).toBe(true)
})

test('moves a waiting preference without reserving an occupied slot', () => {
  const router = setup({ battery: 10 })
  router.report('b', { ...host, ai: { used: 1, limit: 1 } }, 1)
  expect(router.submit(job, 1)).toMatchObject({ state: 'waiting', reason: 'power' })
  expect(router.move({ id: job.id, to: 'unknown' }, 1)).toBe(false)
  expect(ClusterSummary.parse(router.summary(1)).waiting[0]?.destinations).toEqual(['b'])
  expect(router.move({ id: job.id, to: 'b' }, 1)).toBe(true)
  expect(router.summary(1).waiting).toEqual([{ ...job, host: 'b', reason: 'full', destinations: [] }])
  router.report('b', host, 2)
  expect(router.summary(2).waiting).toEqual([])
  expect(router.move({ id: job.id, to: 'a' }, 2)).toBe(false)
  expect(router.submit(job, 2)).toMatchObject({ state: 'leased', host: 'b' })
})

test.each([
  ['render', 99],
  ['build', 69],
  ['build', 49],
] as const)('guards %s at %i GB', (kind, diskGB) => {
  const router = setup({ diskGB })
  expect(router.submit({ ...job, kind }, 0)).toMatchObject({ host: 'b' })
})

test('requires an explicit placement, tags and complete metrics', () => {
  expect(() => Request.parse({ ...job, placement: undefined })).toThrow()
  expect(() => Request.parse({ ...job, requires: undefined })).toThrow()
  const router = new ClusterRouter()
  router.report('a', { ...host, diskGB: undefined }, 0)
  expect(router.submit(job, 0)).toMatchObject({ state: 'waiting', reason: 'missing' })
})

test('renewal cannot revive an expired owner, even at the deadline', () => {
  const router = setup()
  const lease = router.submit(job, 0)
  if (lease.state !== 'leased') throw Error('missing assignment')
  expect(router.start(lease, 0)).toBe(true)
  router.report('a', host, 20000)
  expect(router.renew(lease, 20000)).toBe(true)
  expect(router.renew({ ...lease, host: 'b' }, 30000)).toBe(false)
  router.report('a', host, 40000)
  expect(router.renew(lease, 50000)).toBe(false)
  expect(router.finish(lease, 50000)).toBe(false)
})

test('reconnecting on the same host cannot reuse the expired token', () => {
  const router = setup()
  const pinned = { ...job, placement: 'pinned' as const }
  const first = router.submit(pinned, 0)
  if (first.state !== 'leased') throw Error('missing assignment')
  expect(router.summary(30000).hosts).toEqual([
    { id: 'a', state: 'offline' },
    { id: 'b', state: 'offline' },
  ])
  router.report('a', host, 30001)
  const second = router.submit(pinned, 30001)
  if (second.state !== 'leased') throw Error('missing replacement')
  expect(router.start(first, 30001)).toBe(false)
  expect(router.start(second, 30001)).toBe(true)
  expect(router.finish(first, 30001)).toBe(false)
  expect(router.finish(second, 30001)).toBe(true)
})

test('counts build and render together, independently from device and AI slots', () => {
  const router = setup()
  router.submit({ ...job, kind: 'build' }, 1)
  expect(router.submit({ ...job, kind: 'render', id: 'render' }, 1)).toMatchObject({ host: 'b' })
  expect(router.submit({ ...job, kind: 'device', id: 'device' }, 1)).toMatchObject({ host: 'a' })
  const summary = ClusterSummary.parse(router.summary(1))
  expect(summary.hosts[0]).toEqual({
    id: 'a',
    state: 'online',
    ai: free,
    build: { used: 1, limit: 1 },
    device: { used: 1, limit: 1 },
  })
})

test('a refreshed report cannot extend a lease without an owner renewal', () => {
  const router = setup()
  const first = router.submit(job, 0)
  if (first.state !== 'leased') throw Error('missing assignment')
  router.report('a', host, 29999)
  expect(router.start(first, 30000)).toBe(false)
  expect(router.submit(job, 30000)).toMatchObject({ state: 'leased', fencing_token: first.fencing_token + 1 })
})
