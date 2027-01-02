// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, expect, test, vi } from 'vitest'
import { pending, render, transition } from './native'
import { RequestFailed } from '../src/connection/api'
import { useRegistrationRenewal } from '../src/ui/push-registration'

const device = vi.hoisted(() => ({ on: true, token: vi.fn(), listen: vi.fn(), unsubscribe: vi.fn() }))
vi.mock('expo-application', () => ({}))
vi.mock('expo-notifications', () => ({
  AndroidImportance: { LOW: 4, DEFAULT: 5, HIGH: 6 },
  getPermissionsAsync: async () => ({ granted: true }),
  setNotificationChannelAsync: async () => null,
  getDevicePushTokenAsync: device.token,
  addPushTokenListener: device.listen,
}))
vi.mock('../src/state/device-prefs', () => ({ pushOn: () => device.on }))

const api = { enable: vi.fn() }
const registration = { platform: 'android', token: '123', lang: 'en' }
let rotate
function Phone() {
  useRegistrationRenewal(api, true)
  return null
}

beforeEach(() => {
  device.on = true
  device.token.mockResolvedValue({ data: 123 })
  device.listen.mockImplementation((listener) => {
    rotate = (data) => act(async () => listener({ type: 'android', data }))
    return { remove: device.unsubscribe }
  })
  api.enable.mockResolvedValue(undefined)
})

test('registers a changed address at once and ignores the address it already sent', async () => {
  await render(<Phone />)
  await rotate('123')
  expect(api.enable).toHaveBeenCalledExactlyOnceWith(registration)
  await rotate('rotated')
  expect(api.enable).toHaveBeenLastCalledWith({ ...registration, token: 'rotated' })
  // Asking for the address inside the listener would announce it again without end.
  expect(device.token).toHaveBeenCalledOnce()
  device.on = false
  await rotate('later')
  expect(api.enable).toHaveBeenCalledTimes(2)
  await render(null)
  expect(device.unsubscribe).toHaveBeenCalledOnce()
})

test('renews every 15 minutes and on return, and tries a failed renewal again', async () => {
  vi.useFakeTimers()
  const note = vi.spyOn(console, 'info').mockImplementation(() => {})
  try {
    await render(<Phone />)
    expect(api.enable).toHaveBeenCalledTimes(1)
    await transition('inactive')
    await transition('active')
    expect(api.enable).toHaveBeenCalledTimes(1)
    await transition('background')
    await act(() => vi.advanceTimersByTimeAsync(2 * 60_000))
    api.enable.mockRejectedValueOnce(new RequestFailed('unreachable'))
    await transition('active')
    expect(api.enable).toHaveBeenCalledTimes(2)
    expect(note).toHaveBeenCalledOnce()
    await act(() => vi.advanceTimersByTimeAsync(13 * 60_000))
    expect(api.enable).toHaveBeenCalledTimes(3)
    await render(null)
    await act(() => vi.advanceTimersByTimeAsync(60 * 60_000))
    expect(api.enable).toHaveBeenCalledTimes(3)
  } finally {
    vi.useRealTimers()
  }
})

test('turning notifications off while the phone looks up its address sends nothing', async () => {
  const token = pending()
  device.token.mockReturnValueOnce(token.promise)
  await render(<Phone />)
  device.on = false
  await act(async () => token.resolve({ data: 123 }))
  expect(api.enable).not.toHaveBeenCalled()
})
