import { expect, test, vi } from 'vitest'
import { windowsStop } from '../src/computer-stop.js'
import { windowsOwner } from '../src/passwords/owner.js'
vi.mock('electron', () => ({}))

test('a conflicting emergency hotkey never arms or unregisters another shortcut', () => {
  const keys = { register: vi.fn(() => false), unregister: vi.fn(), isRegistered: vi.fn(() => true) }
  const guard = windowsStop(keys)
  const stop = vi.fn()
  guard.arm(stop)
  expect(guard.state()).toBe('unarmed')
  guard.disarm()
  expect(keys.unregister).not.toHaveBeenCalled()
  keys.register.mockReturnValueOnce(true).mockReturnValueOnce(false)
  guard.arm(stop)
  expect(guard.state()).toBe('armed')
  expect(keys.register).toHaveBeenCalledWith('Control+Alt+Shift+F10', stop)
  guard.disarm()
  expect(keys.unregister).toHaveBeenCalledOnce()
  expect(keys.unregister).toHaveBeenCalledWith('Control+Alt+Shift+F10')
})
test('Windows Hello fails closed without a window, on failure and on cancellation', async () => {
  const run = vi.fn(async (_args: string[]) => 'available')
  const owner = windowsOwner(run, () => 12n)
  expect(await owner.check()).toBe('windows-hello')
  expect(await windowsOwner(run, () => undefined).confirm('show')).toBe(false)
  run.mockRejectedValueOnce(new Error('cancel'))
  expect(await owner.confirm('show')).toBe(false)
  expect(await owner.confirm('show')).toBe(true)
  expect(run).toHaveBeenLastCalledWith(['12'])
  run.mockRejectedValue(new Error('offline'))
  expect(await owner.confirm('fill', true)).toBe(false)
  expect(await owner.check()).toBe('windows-hello-unavailable')
})

test('only browser native host registry paths use the bundled lookup helper', async () => {
  const { nativeRegistry } = await import('../src/extensions/windows-host.js')
  const read = vi.fn(() => String.raw`C:\한글 경로\manifest.json`)
  const registry = nativeRegistry(read)
  const key = String.raw`Software\Google\Chrome\NativeMessagingHosts\org.example.app`
  expect(registry.getRegistryKey('HKCU', key)?.[''].value).toBe(read())
  read.mockClear()
  expect(registry.getRegistryKey('HKCU', key + '\\other')).toBeNull()
  expect(registry.getRegistryKey('HKLM', 'SOFTWARE\\Other')).toBeNull()
  expect(read).not.toHaveBeenCalled()
})

test('a local Windows guard registers the Escape alias once and releases both keys', () => {
  const keys = { register: vi.fn(() => true), unregister: vi.fn(), isRegistered: vi.fn(() => true) }
  const guard = windowsStop(keys)
  const stop = vi.fn()
  guard.arm(stop)
  guard.arm(stop)
  expect(keys.register).toHaveBeenCalledTimes(2)
  expect(keys.register).toHaveBeenCalledWith('Control+Alt+Shift+Escape', stop)
  guard.disarm()
  expect(keys.unregister).toHaveBeenCalledWith('Control+Alt+Shift+Escape')
  expect(keys.unregister).toHaveBeenCalledWith('Control+Alt+Shift+F10')
})
