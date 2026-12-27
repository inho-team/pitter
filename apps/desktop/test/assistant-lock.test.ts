import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import { ipcMain, powerMonitor } from 'electron'
import { ASSISTANT_UNLOCK } from '../src/commands.js'
import { listenAssistantLock } from '../src/assistant-lock.js'

vi.mock('electron', () => ({
  ipcMain: new EventEmitter(),
  powerMonitor: Object.assign(new EventEmitter(), { getSystemIdleState: vi.fn() }),
}))

test('the local assistant refuses locked, unknown and untrusted screens and invalidates stale reviews', () => {
  const idle = vi.mocked(powerMonitor.getSystemIdleState)
  idle.mockReturnValue('active')
  const trusted = vi.fn(() => true)
  listenAssistantLock(trusted)
  const read = () => {
    const event = { returnValue: undefined }
    ipcMain.emit(ASSISTANT_UNLOCK, event)
    return event.returnValue
  }
  expect(read()).toBe(0)
  powerMonitor.emit('lock-screen')
  expect(read()).toBeNull()
  powerMonitor.emit('unlock-screen')
  expect(read()).toBe(2)
  powerMonitor.emit('suspend')
  expect(read()).toBeNull()
  powerMonitor.emit('resume')
  expect(read()).toBe(4)
  idle.mockReturnValue('locked')
  expect(read()).toBeNull()
  idle.mockReturnValue('unknown')
  expect(read()).toBeNull()
  idle.mockReturnValue('active')
  trusted.mockReturnValue(false)
  expect(read()).toBeNull()
})
