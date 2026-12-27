import { beforeEach, expect, test, vi } from 'vitest'

const get = vi.fn()
const set = vi.fn()
const remove = vi.fn()
const create = vi.fn()
const location = vi.fn()
let installed: boolean
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'this-device-only',
  getItemAsync: get,
  setItemAsync: set,
  deleteItemAsync: remove,
}))
vi.mock('expo-file-system', () => ({
  Paths: { document: 'file:///documents' },
  File: class {
    constructor(base: string, name: string) {
      location(base, name)
    }
    get exists() {
      return installed
    }
    create() {
      create()
      installed = true
    }
  },
}))
const key = 'pitter.credentials'
const options = { keychainAccessible: 'this-device-only' }
const registration = { origin: 'https://unit.invalid', token: 'unit-secret', deviceName: 'Phone' }
beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  installed = true
})
test('credentials are read and written only through the device-bound secure store', async () => {
  const { deviceVault } = await import('../src/connection/device-vault')
  expect(location).toHaveBeenCalledExactlyOnceWith('file:///documents', 'installed')
  await deviceVault.save(registration)
  expect(set).toHaveBeenCalledExactlyOnceWith(key, JSON.stringify(registration), options)
  get.mockResolvedValueOnce(JSON.stringify(registration))
  expect(await deviceVault.load()).toEqual(registration)
  expect(get).toHaveBeenCalledExactlyOnceWith(key, options)
  expect(create).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
  await deviceVault.clear()
  expect(remove).toHaveBeenCalledExactlyOnceWith(key, options)
})
test('a reinstall clears surviving keychain data before recording the new installation', async () => {
  installed = false
  get.mockResolvedValue(JSON.stringify(registration))
  const { deviceVault } = await import('../src/connection/device-vault')
  expect(await deviceVault.load()).toBeUndefined()
  expect(get).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledExactlyOnceWith(key, options)
  expect(remove).toHaveBeenCalledBefore(create)
  expect(create).toHaveBeenCalledOnce()
  get.mockResolvedValueOnce(null)
  expect(await deviceVault.load()).toBeUndefined()
  expect(get).toHaveBeenCalledOnce()
  expect(remove).toHaveBeenCalledOnce()
})
test('if secure deletion fails, a later startup must retry before trusting the old keychain', async () => {
  installed = false
  remove.mockRejectedValueOnce(new Error('locked'))
  const { deviceVault } = await import('../src/connection/device-vault')
  await expect(deviceVault.load()).rejects.toThrow('locked')
  expect(create).not.toHaveBeenCalled()
  expect(get).not.toHaveBeenCalled()
  await deviceVault.load()
  expect(remove).toHaveBeenCalledTimes(2)
  expect(create).toHaveBeenCalledOnce()
  expect(get).not.toHaveBeenCalled()
})
test('an unavailable keychain does not delete an otherwise valid registration', async () => {
  get.mockRejectedValueOnce(new Error('temporarily unavailable')).mockResolvedValueOnce(JSON.stringify(registration))
  const { deviceVault } = await import('../src/connection/device-vault')
  await expect(deviceVault.load()).rejects.toThrow('temporarily unavailable')
  expect(remove).not.toHaveBeenCalled()
  expect(await deviceVault.load()).toEqual(registration)
})
test.each(['{', 'null', '{"token":"only"}', '{"origin":"o","token":42,"deviceName":"test"}'])(
  'invalid secure payload %s is discarded without rewriting the marker',
  async (text) => {
    get.mockResolvedValueOnce(text)
    const { deviceVault } = await import('../src/connection/device-vault')
    expect(await deviceVault.load()).toBeUndefined()
    expect(remove).toHaveBeenCalledExactlyOnceWith(key, options)
    expect(create).not.toHaveBeenCalled()
    expect(set).not.toHaveBeenCalled()
  },
)

test('retains distinct HTTPS registrations and drops malformed or duplicate targets', async () => {
  const { deviceVault } = await import('../src/connection/device-vault')
  const other = { ...registration, origin: 'https://other.invalid', token: 'other' }
  const all = {
    ...registration,
    alternates: [other, registration, other, { ...registration, origin: 'http://bad.invalid' }],
  }
  get.mockResolvedValueOnce(JSON.stringify(all))
  expect(await deviceVault.load()).toEqual({ ...registration, alternates: [other] })
})
