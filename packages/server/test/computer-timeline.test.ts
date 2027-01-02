import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, statSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Hono } from 'hono'
import { TimelineEvent } from '@pitter/protocol'
import { ComputerTimeline } from '../src/computer/computer-timeline.js'
import * as syncFs from '../src/diagnostics/sync-fs.js'
import { mountTimelineAdmin } from '../src/computer/timeline-routes.js'
import { mountComputerRoutes, mountComputerCliRoutes } from '../src/computer/computer-routes.js'
import { expect, onTestFinished, test, vi } from 'vitest'
import { control } from './computer-fixture.js'

test('one redacted event per action without reading or capturing a window', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-privacy-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const { c, world, me, on, mac, signal, allowed, logs } = await control({ dataDir: dir })
  await allowed()
  const n = on('Numbers')
  await c.read({ ...n, shot: false }, me)
  for (const action of [
    { kind: 'set', element: 2, text: 'SECRET' },
    { kind: 'type', text: 'SECRET' },
    { kind: 'paste', text: 'SECRET' },
    { kind: 'key', key: 'x' },
    { kind: 'drag', from: 1, to: 2 },
    { kind: 'scroll', element: 1, to: 'down' },
    { kind: 'action', element: 1, name: 'Press' },
    { kind: 'click', element: 1 },
  ] as const)
    await c.act({ ...n, action }, me, signal)
  expect(world.reads).toHaveLength(1)
  const page = c.timeline.page({ hostId: mac, sessionId: 's1' })
  expect(page.events).toHaveLength(8)
  expect(page.events[1]).toMatchObject({ result: 'verified', kind: 'type', segments: 6, chars: 6, shot: 'withheld' })
  const screen = new Hono()
  mountComputerRoutes(screen, c)
  const response = await screen.request('/api/v1/computer/timeline?hostId=' + mac + '&sessionId=s1')
  expect(response.status).toBe(200)
  expect(
    JSON.stringify([page, logs, await response.json(), readFileSync(join(dir, 'computer-history.db'), 'utf8')]),
  ).not.toMatch(/SECRET|secret title|secret text/)
  world.act = async () => {
    throw Error('SECRET')
  }
  await expect(c.act({ ...n, action: { kind: 'key', key: 'cmd+c' } }, me, signal)).rejects.toThrow()
  expect(c.timeline.page({ hostId: mac, sessionId: 's1' }).events.at(-1)?.result).toBe('failed')
  c.close()
})

test('stops, refusals, unanswered requests, handovers, secure input and partial typing are distinct', async () => {
  const { c, world, me, on, mac, signal, allowed } = await control()
  await allowed()
  const n = on('Numbers')
  const page = () => c.timeline.page({ hostId: mac, sessionId: 's1' }).events
  await c.open(n, me)
  await c.read({ ...n, shot: false }, me)
  await c.handover({ ...n, reason: 'Please confirm' }, me)
  const viewer = Symbol()
  expect(c.control.take(mac, viewer)).toBe(true)
  expect(c.control.give(mac, viewer)).toBe(true)
  world.guard = 'secure'
  await expect(c.act({ ...n, action: { kind: 'key', key: 'cmd+x' } }, me, signal)).rejects.toThrow()
  world.guard = 'armed'
  world.act = async () => {
    if (world.sent.length === 2) throw Error('SECRET')
  }
  await expect(c.act({ ...n, action: { kind: 'type', text: 'abc' } }, me, signal)).rejects.toThrow()
  world.act = undefined
  await c.read({ ...n, shot: false }, me)
  await c.act(
    { ...n, action: { kind: 'click', at: { x: 20, y: 3 } }, front: { reason: 'focus', timeoutMs: 5 } },
    me,
    signal,
  )
  c.stop({ hostId: mac, sessionId: 's1' })
  await expect(c.act({ ...n, action: { kind: 'paste', text: 'SECRET' } }, me, signal)).rejects.toThrow()
  expect(page().map((e) => e.result)).toEqual(['sent', 'handover', 'refused', 'not_verified', 'waiting', 'stopped'])
  expect(page()[2]).toMatchObject({ target: 'masked', reason: 'secure' })
  expect(page()[3]).toMatchObject({ segments: 2, resultCode: 'partial' })
  expect(JSON.stringify(page())).not.toContain('SECRET')
})

test('operator-only timeline API enforces scoped deletion and excludes agent routes', async () => {
  const { c, me, on, mac, signal, allowed } = await control()
  await allowed()
  await c.read({ ...on('Numbers'), shot: false }, me)
  await c.act({ ...on('Numbers'), action: { kind: 'key', key: 'cmd+c' } }, me, signal)
  const cli = new Hono(),
    screen = new Hono(),
    admin = new Hono()
  mountComputerCliRoutes(cli, c)
  mountComputerRoutes(screen, c)
  mountTimelineAdmin(admin, c.timeline)
  const path = '/api/v1/computer/timeline',
    q = '?hostId=' + mac + '&sessionId=s1'
  for (const method of ['GET', 'DELETE']) {
    for (const p of [path, '/computer/timeline'])
      expect((await cli.request(p + q, { method, headers: { authorization: 'Bearer local' } })).status).toBe(404)
  }
  expect((await screen.request(path + q, { method: 'DELETE' })).status).toBe(404)
  expect((await admin.request(path, { method: 'DELETE' })).status).toBe(400)
  expect((await admin.request(path + '?hostId=' + mac, { method: 'DELETE' })).status).toBe(400)
  const r = await screen.request(path + q)
  expect(r.headers.get('cache-control')).toBe('no-store')
  expect((await r.json()).events[0]).toMatchObject({ kind: 'key', target: 'cmd+c' })
  expect((await admin.request(path + q, { method: 'DELETE' })).status).toBe(200)
  expect((await (await screen.request(path + q)).json()).events).toEqual([])
})

test('retention survives restart and caps trim the oldest entries across chats', () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-timeline-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  let now = Date.parse('2026-01-01T00:00:00Z')
  const options = { dir, now: () => now, max: 3, perChat: 2 }
  const open = vi.spyOn(syncFs, 'openSync')
  const chmod = vi.spyOn(syncFs, 'chmodSync')
  onTestFinished(() => {
    open.mockRestore()
    chmod.mockRestore()
  })
  let timeline = new ComputerTimeline(options)
  onTestFinished(() => timeline.close())
  const chat = { hostId: 'h', sessionId: 's1' },
    other = { ...chat, sessionId: 's2' }
  const append = (session = chat, hostId = 'h') => {
    const entry = {
      id: randomUUID(),
      at: new Date(now++).toISOString(),
      durationMs: 2,
      chat: session,
      hostId,
      app: { id: 'example', name: 'Editor' },
      kind: 'set',
      chars: 6,
      shot: 'withheld',
      reason: 'privacy',
      front: false,
      result: 'verified',
    } as const
    expect(TimelineEvent.safeParse({ ...entry, text: 'SECRET' }).success).toBe(false)
    timeline.append(entry)
    return entry.id
  }
  append()
  const second = append(),
    third = append()
  expect(timeline.page(chat).events.map((e) => e.id)).toEqual([second, third])
  const latest = timeline.page({ ...chat, limit: 1 })
  expect(timeline.page({ ...chat, before: latest.before }).events[0]?.id).toBe(second)
  append(other, 'other')
  append(other, 'other')
  expect(timeline.page(chat).events.map((e) => e.id)).toEqual([third])
  expect(timeline.page(other).count).toBe(3)
  timeline.retain('h', 1)
  expect(() => timeline.retain('h', 31)).toThrow()
  timeline.close()
  const file = join(dir, 'computer-history.db')
  expect(open).toHaveBeenCalledWith(file, 'a', 0o600)
  expect(chmod).toHaveBeenCalledWith(file, 0o600)
  // Windows reports the read-only attribute through stat, not the file's ACL.
  const mask = process.platform === 'win32' ? 0o700 : 0o777
  expect(statSync(file).mode & mask).toBe(0o600)
  expect(readFileSync(file).includes('SECRET')).toBe(false)
  now += 86400000
  timeline = new ComputerTimeline(options)
  expect(timeline.page(chat).events).toEqual([])
  expect(timeline.page(other).count).toBe(2)
  timeline.clear()
  expect(timeline.page(other).count).toBe(0)
})

test('unsolicited adapter screenshots cannot enter action responses, history, logs or storage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'audit-shots-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const { c, world, me, on, mac, signal, allowed, logs } = await control({ dataDir: dir })
  await allowed()
  await c.read({ ...on('Numbers'), shot: false }, me)
  world.reads.length = 0
  world.act = async () => ({
    state: {
      app: world.apps[0],
      window: { id: 1, title: 'Notes', width: 480, height: 300 },
      treeText: '',
      disabled: [],
      partial: false,
      shot: { jpeg: 'PRIVATE_FRAME', width: 480, height: 300, scale: 1, masking: 'verified-at-capture' },
      shotFailed: 'PRIVATE_FRAME',
    },
  })
  const response = await c.act({ ...on('Numbers'), action: { kind: 'key', key: 'cmd+c' } }, me, signal)
  expect(response).toMatchObject({ state: 'sent', view: { shot: null } })
  const page = c.timeline.page({ hostId: mac, sessionId: 's1' })
  expect(page.events).toMatchObject([{ shot: 'withheld', reason: 'privacy' }])
  const { reason: _, ...step } = TimelineEvent.parse(page.events[0])
  expect(
    TimelineEvent.safeParse({
      ...step,
      shot: { masking: 'verified-at-capture', before: '/9j/AA==', after: '/9j/AQ==' },
    }).success,
  ).toBe(false)
  expect(world.reads).toHaveLength(0)
  expect(JSON.stringify([response, page, logs, readFileSync(join(dir, 'computer-history.db'), 'utf8')])).not.toContain(
    'PRIVATE_FRAME',
  )
  c.close()
})

function auditFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'history-limits-'))
  let now = Date.parse('2026-01-01T00:00:00Z')
  const options = { dir, now: () => now }
  let timeline = new ComputerTimeline(options)
  onTestFinished(() => {
    timeline.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const chat = { hostId: 'host', sessionId: 'chat' }
  const file = join(dir, 'computer-history.db')
  const marker = (id: string) => readdirSync(dir).some((name) => readFileSync(join(dir, name)).includes(id))
  const write = (other = chat, device = 'device', appId = 'example') => {
    const id = randomUUID()
    timeline.append({
      id,
      at: new Date(now).toISOString(),
      durationMs: 20,
      chat: other,
      hostId: device,
      app: { id: appId, name: 'Editor' },
      kind: 'type',
      chars: 8,
      segments: 2,
      shot: 'withheld',
      reason: 'privacy',
      front: false,
      result: 'verified',
    })
    return id
  }
  return {
    chat,
    write,
    marker,
    get timeline() {
      return timeline
    },
    size: () => statSync(file).size,
    advance: (ms: number) => {
      now += ms
    },
    reopen: (limits: { maxBytes?: number; max?: number; perChat?: number } = {}) => {
      timeline.close()
      timeline = new ComputerTimeline({ ...options, ...limits })
    },
  }
}
test('database byte cap evicts the oldest across devices, includes indexes and survives a smaller limit on restart', () => {
  const f = auditFixture()
  const baseline = f.size()
  const maxBytes = baseline + 65536
  f.reopen({ maxBytes })
  const ids: string[] = []
  for (let i = 0; i < 80; i++) {
    ids.push(f.write(f.chat, 'device' + (i % 2), '桌'.repeat(800)))
    expect(f.size()).toBeLessThanOrEqual(maxBytes)
  }
  const retained = () => f.timeline.page(f.chat).events.map((e) => e.id)
  expect(retained().length).toBeGreaterThan(0)
  expect(retained().length).toBeLessThan(ids.length)
  expect(retained()).toEqual(ids.slice(-retained().length))
  expect(f.timeline.page(f.chat).bytes).toBe(f.size())
  expect(f.marker(ids[0]!)).toBe(false)
  expect(f.marker(ids.at(-1)!)).toBe(true)
  f.reopen({ maxBytes: baseline + 32768 })
  expect(f.size()).toBeLessThanOrEqual(baseline + 32768)
  expect(retained().length).toBeGreaterThan(0)
  expect(retained()).toEqual(ids.slice(-retained().length))
  expect(f.timeline.page(f.chat).events.every((e) => e.shot === 'withheld')).toBe(true)
  f.timeline.clear()
  expect(f.size()).toBe(baseline)
  expect(f.marker(ids.at(-1)!)).toBe(false)
})
test('a single oversize event cannot erase retained history to make room for itself', () => {
  const f = auditFixture()
  const maxBytes = f.size()
  f.reopen({ maxBytes })
  const saved = f.write()
  const tooLarge = f.write(f.chat, 'D'.repeat(1024), '桌'.repeat(1024))
  expect(f.timeline.page(f.chat).events.map((e) => e.id)).toEqual([saved])
  expect(f.marker(tooLarge)).toBe(false)
  expect(f.size()).toBe(maxBytes)
})
test('scoped deletion and expiry remove stored bytes without reviving old rows on a retention increase', () => {
  const f = auditFixture()
  const other = { ...f.chat, sessionId: 'other' }
  f.timeline.retain('device', 1)
  const deleted = f.write(),
    expiring = f.write(other),
    survivor = f.write(other, 'other-device')
  expect(f.marker(deleted)).toBe(true)
  f.timeline.clear(f.chat)
  expect(f.marker(deleted)).toBe(false)
  expect(f.marker(expiring)).toBe(true)
  f.reopen()
  expect(f.timeline.page(other).count).toBe(2)
  f.advance(86400000)
  f.timeline.retain('device', 30)
  expect(f.marker(expiring)).toBe(false)
  expect(f.timeline.page(other).events.map((e) => e.id)).toEqual([survivor])
  f.advance(6 * 86400000)
  f.reopen()
  expect(f.marker(survivor)).toBe(false)
  expect(f.timeline.page(other).count).toBe(0)
})

test('startup rechecks both count limits without another append', () => {
  const f = auditFixture()
  const other = { ...f.chat, sessionId: 'other' }
  const a = f.write(),
    b = f.write(),
    c = f.write(),
    d = f.write(other),
    e = f.write(other)
  f.reopen({ max: 3, perChat: 2 })
  expect(f.timeline.page(f.chat).events.map((row) => row.id)).toEqual([c])
  expect(f.timeline.page(other).events.map((row) => row.id)).toEqual([d, e])
  expect(f.marker(a) || f.marker(b)).toBe(false)
  f.reopen({ max: 3, perChat: 1 })
  expect(f.timeline.page(f.chat).count).toBe(2)
  expect(f.marker(d)).toBe(false)
})
test('hourly cleanup scrubs expired rows and leaves unexpired rows intact', () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const f = auditFixture()
  const expired = f.write()
  f.advance(7 * 86400000)
  const recent = f.write()
  expect(f.timeline.page(f.chat).events.map((row) => row.id)).toEqual([recent])
  vi.advanceTimersByTime(3600000)
  expect(f.marker(expired)).toBe(false)
  expect(f.marker(recent)).toBe(true)
  expect(f.timeline.page(f.chat).count).toBe(1)
})
