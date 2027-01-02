import { initialWho } from '../src/state/delegate'
import { expect, test } from 'vitest'
import { placeOfPush, showPush, watchAnswer } from '../src/state/push'

test('opens the screen a notification points to', () => {
  expect(placeOfPush({ kind: 'needsYou', hostId: 'h:1', sessionId: 'a/b' })).toBe('/session/h%3A1/a%2Fb')
  expect(placeOfPush({ kind: 'needsYou', space: 'sp_a', hostId: 'h', sessionId: 's' })).toBe('/browser/sp_a')
  expect(placeOfPush({ kind: 'inbox', run: 'r1' })).toBe('/run/r1')
  expect(placeOfPush({ kind: 'test' })).toBe('/settings')
  expect(placeOfPush({ kind: 'alert80' })).toBe('/usage')
})

test('opens the activity tab for an unknown notification', () => {
  for (const data of [undefined, null, 'x', {}, { hostId: 'h' }, { run: 3 }])
    expect(placeOfPush(data)).toBe('/activity')
})

test('approval notifications only route to an opaque request and ignore injected destinations', () => {
  const id = '0d03c1ed-6e85-41c3-8d80-679a00243e11'
  expect(placeOfPush({ kind: 'approval', approvalId: id, space: 'private' })).toBe('/approval/' + id)
  expect(placeOfPush({ kind: 'approval', approvalId: '../admin', space: 'private' })).toBe('/activity')
})

test('CI push targets are opaque and cannot inject routes', () => {
  const checksTarget = 'a'.repeat(64)
  expect(placeOfPush({ kind: 'prChecks', checksTarget })).toBe('/checks/' + checksTarget)
  expect(placeOfPush({ kind: 'prChecks', checksTarget: '../settings' })).toBe('/activity')
  expect(placeOfPush({ kind: 'prPassed', checksTarget, prNumber: '123' })).toBe(`/checks/${checksTarget}?pr=123`)
  for (const prNumber of ['0', '1&x=2', '../1', 7])
    expect(placeOfPush({ kind: 'prChecks', checksTarget, prNumber })).toBe('/checks/' + checksTarget)
  expect(showPush({ kind: 'prChecks', checksTarget, prNumber: '123' }, '/checks/' + checksTarget)).toBe(false)
})

test('a replacement opens the latest destination and encodes only its anchor', () => {
  const ref = { hostId: 'h', sessionId: 'latest' }
  expect(placeOfPush({ ...ref, kind: 'needsYou', askId: 'q/1?x', revision: '8' })).toBe(
    '/reply/h/latest?askId=q%2F1%3Fx',
  )
  expect(placeOfPush({ ...ref, kind: 'workDone', turnId: 't#1' })).toBe('/session/h/latest?turnId=t%231')
  expect(placeOfPush({ ...ref, kind: 'workDone', turnId: 1 })).toBe('/session/h/latest')
  expect(placeOfPush({ kind: 'failed', run: 'r' })).toBe('/run/r')
})

test('the phone reads server capabilities before defaults and never sends an unrelated preference', async () => {
  const { appPush } = await import('../src/connection/push')
  const requests: RequestInit[] = []
  const api = appPush(
    async (_, init) => {
      requests.push(init!)
      return Response.json({
        notify: init?.method === 'PATCH' ? { level: 'detail', failed: false } : { needsYou: true },
      })
    },
    { origin: 'https://unit.invalid', token: 'test', deviceName: 'test' },
  )
  await expect(api.preferences()).rejects.toThrow()
  expect(await api.preferences({ level: 'detail' })).toEqual({ level: 'detail', failed: false })
  expect(JSON.parse(String(requests[1]?.body))).toEqual({ notify: { level: 'detail' } })
})

test('assistant reminders point to the current assistant or a fresh assistant composer', () => {
  expect(initialWho({ assistant: '1' })).toEqual({ kind: 'assistant' })
  for (const assistant of ['digest', 'upcoming', 'staleAsk', 'stalledWork', 'idleTicket']) {
    const data = { kind: 'phone', assistant }
    expect(placeOfPush(data)).toBe('/new?assistant=1')
    expect(placeOfPush(data, { hostId: 'h', sessionId: 's/a' })).toBe('/session/h/s%2Fa')
  }
})

test('bells require both terminal coordinates', () => {
  const data = { kind: 'bell', terminalHostId: 'h-1', terminalId: 't/2' }
  expect(placeOfPush(data)).toBe('/terminal/h-1/t%2F2')
  for (const terminalId of [undefined, 3, '', '..']) expect(placeOfPush({ ...data, terminalId })).toBe('/activity')
})

test('only suppresses the visible question when cycling answers and normalizes anchored replies', () => {
  const data = { kind: 'needsYou', hostId: 'h', sessionId: 's', askId: 'q' }
  expect(showPush(data, '/reply/h/s')).toBe(false)
  expect(showPush({ ...data, askId: undefined }, '/reply/h/s')).toBe(false)
  expect(showPush(data, '/reply/h/t')).toBe(true)
  const stop = watchAnswer({ ...data, item: { id: 'q' } })
  expect(showPush(data, '/answer')).toBe(false)
  expect(showPush({ ...data, askId: 'next' }, '/answer')).toBe(true)
  expect(showPush({ ...data, sessionId: 't' }, '/answer')).toBe(true)
  stop()
  expect(showPush(data, '/answer')).toBe(true)
})

test('an app control alert opens exactly the request it names', () => {
  const id = '0d03c1ed-6e85-41c3-8d80-679a00243e11'
  const at = { kind: 'needsYou', hostId: 'h', sessionId: 's' }
  expect(placeOfPush({ ...at, computerAskId: id })).toBe('/control/' + id)
  // An id of another shape cannot pick a screen. The chat still opens.
  expect(placeOfPush({ ...at, computerAskId: '../admin' })).toBe('/session/h/s')
  expect(placeOfPush(at)).toBe('/session/h/s')
  // Foreground alerts stay quiet only on the same request.
  expect(showPush({ ...at, computerAskId: id }, '/control/' + id)).toBe(false)
  expect(showPush({ ...at, computerAskId: id }, '/control/other')).toBe(true)
})
