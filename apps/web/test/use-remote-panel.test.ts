import { act, renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useRemotePanel } from '../src/chrome/use-remote-panel.js'
import { fakeClient } from './fake-client.js'
import { fakeRemote } from './fake-remote.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

async function panel(local = true) {
  const { api, controls } = fakeRemote()
  const devices = vi.spyOn(api.remote, 'devices')
  const view = renderHook(() => useRemotePanel({ client: api, local }))
  await act(async () => {})
  expect(view.result.current.devices).toEqual(controls.remote.devices)
  return { ...view, devices, remote: controls.remote }
}

function focus() {
  window.dispatchEvent(new Event('focus'))
}

function visibility() {
  document.dispatchEvent(new Event('visibilitychange'))
}

test.each([
  ['focus', focus],
  ['visibilitychange', visibility],
] as const)('drops a phone removed elsewhere on %s without a code', async (_, resume) => {
  const { result, remote, devices } = await panel()
  remote.devices = []
  await act(async () => resume())
  expect(result.current.devices).toEqual([])
  expect(devices).toHaveBeenCalledTimes(2)
})

test('resume waits for the initial list and leaves manual refresh in control', async () => {
  const { api, controls } = fakeRemote()
  const before = controls.remote.devices
  const initial = Promise.withResolvers<typeof before>()
  const devices = vi.spyOn(api.remote, 'devices').mockReturnValueOnce(initial.promise)
  const { result } = renderHook(() => useRemotePanel({ client: api, local: true }))
  focus()
  expect(devices).toHaveBeenCalledTimes(1)
  await act(async () => initial.resolve(before))
  const stale = Promise.withResolvers<typeof before>()
  const manual = Promise.withResolvers<typeof before>()
  devices.mockReturnValueOnce(stale.promise).mockReturnValueOnce(manual.promise)
  focus()
  act(() => result.current.refreshDevices())
  visibility()
  expect(devices).toHaveBeenCalledTimes(3)
  await act(async () => manual.resolve([]))
  await act(async () => stale.resolve(before))
  expect(result.current.devices).toEqual([])
  expect(result.current.refreshing).toBe(false)
})

test('ignores hidden events, combines overlapping resumes and stops on unmount', async () => {
  const { devices, unmount } = await panel()
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
  focus()
  visibility()
  expect(devices).toHaveBeenCalledTimes(1)
  hidden.mockReturnValue(false)
  await act(async () => {
    visibility()
    focus()
  })
  expect(devices).toHaveBeenCalledTimes(2)
  unmount()
  focus()
  visibility()
  expect(devices).toHaveBeenCalledTimes(2)
})

test('a late focus response cannot restore a revoked phone', async () => {
  const { devices, result, remote } = await panel()
  const stale = Promise.withResolvers<typeof remote.devices>()
  devices.mockReturnValueOnce(stale.promise)
  focus()
  expect(devices).toHaveBeenCalledTimes(2)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  const before = remote.devices
  await act(async () => result.current.revoke(before[0]!))
  await act(async () => stale.resolve(before))
  expect(result.current.devices).toEqual([])
})

test('a non-local panel does not refresh on resume', async () => {
  const { devices } = await panel(false)
  focus()
  visibility()
  expect(devices).toHaveBeenCalledTimes(1)
})

test('pairing keeps its three-second poll without extra resume requests', async () => {
  vi.useFakeTimers()
  const { result, remote, devices } = await panel()
  await act(async () => result.current.addPhone())
  expect(result.current.code).toBeDefined()
  focus()
  visibility()
  expect(devices).toHaveBeenCalledTimes(1)
  remote.devices = [...remote.devices, { id: 'd2', name: 'Pixel', createdAt: 2 }]
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3000)
  })
  expect(devices).toHaveBeenCalledTimes(2)
  expect(result.current.paired).toBe(true)
  expect(result.current.code).toBeUndefined()
})

test('a pushed list wins over stale reads and both subscriptions end on unmount', async () => {
  const { client, emit, reconnect, remote } = fakeClient()
  const stale = Promise.withResolvers<typeof remote.devices>()
  const devices = vi.spyOn(client.remote, 'devices').mockReturnValueOnce(stale.promise)
  const { result, unmount } = renderHook(() => useRemotePanel({ client, local: true }))
  act(() => emit({ v: 1, type: 'devices.changed', devices: [] }))
  await act(async () => stale.resolve(remote.devices))
  expect(result.current.devices).toEqual([])
  await act(async () => reconnect())
  expect(result.current.devices).toEqual(remote.devices)
  unmount()
  reconnect()
  expect(devices).toHaveBeenCalledTimes(2)
})

test('remote panels read through the admin gate and unsubscribe on close', async () => {
  const { client, emit, remote } = fakeClient()
  const devices = vi.spyOn(client.remote, 'devices')
  const { result, unmount } = renderHook(() => useRemotePanel({ client, local: false }))
  const notify = () => emit({ v: 1, type: 'devices.changed', devices: [] })
  await act(async () => notify())
  expect(result.current.devices).toEqual(remote.devices)
  unmount()
  notify()
  expect(devices).toHaveBeenCalledTimes(2)
})
