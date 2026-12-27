import { expect, test, vi } from 'vitest'
import { iconCache } from '../src/api/client/icon-cache.js'
import { createPitterStore } from '../src/api/store.js'
import { fakeClient } from './fake-client.js'

test('bounds recent notices and pane history', () => {
  const store = createPitterStore(fakeClient({}).client)
  const ref = (i: number) => ({ hostId: 'h', terminalId: String(i) })
  for (let i = 0; i < 513; i++) {
    store.notify(String(i))
    store.setCwd(ref(i), '/tmp')
    expect(store.rememberKilled(ref(i)).size).toBeLessThanOrEqual(512)
  }
  store.notify('512')
  expect(store.get().notices).toHaveLength(50)
  expect(store.get().notices[0]?.message).toBe('463')
  expect(store.cwdOf(ref(0))).toBeUndefined()
  expect(store.cwdOf(ref(512))).toBe('/tmp')
})

test('releases evicted icons, ignores stale responses and retries failure', async () => {
  const cache = iconCache(1)
  const revoke = vi.fn()
  const create = vi.fn().mockReturnValueOnce('one').mockReturnValueOnce('two')
  vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke })
  try {
    const load = async () => new Blob()
    const slow = Promise.withResolvers<Blob>()
    const late = cache.get('a', () => slow.promise)
    expect(await cache.get('b', load)).toBe('one')
    expect(await cache.get('a', load)).toBe('two')
    slow.resolve(new Blob())
    expect(await late).toBeUndefined()
    expect(await cache.get('a', load)).toBe('two')
    expect(revoke).toHaveBeenCalledWith('one')
    expect(await cache.get('c', async () => undefined)).toBeUndefined()
    create.mockReturnValue('three')
    expect(await cache.get('c', load)).toBe('three')
    cache.dispose()
    expect(await cache.get('a', load)).toBeUndefined()
    expect(revoke.mock.calls.flat()).toEqual(['one', 'two', 'three'])
  } finally {
    vi.unstubAllGlobals()
  }
})
