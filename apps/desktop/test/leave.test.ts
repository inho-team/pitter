import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import { guardLeave } from '../src/leave.js'

const { showMessageBox } = vi.hoisted(() => ({ showMessageBox: vi.fn() }))
vi.mock('electron', () => ({ dialog: { showMessageBox } }))

test.each([
  ['Discard', 0, 1, 0],
  ['Go Back', 1, 0, 1],
])('%s while quitting with unsaved text', async (_, response, quits, backs) => {
  showMessageBox.mockResolvedValue({ response })
  const webContents = new EventEmitter()
  const w = { webContents, isDestroyed: () => false } as unknown as Electron.BrowserWindow
  const quit = vi.fn()
  const back = vi.fn()
  guardLeave(w, { ko: () => false, quitting: () => true, stay: () => {}, back, quit, show: () => {} })
  webContents.emit('will-prevent-unload', { preventDefault: () => {} })
  await vi.waitFor(() => expect(quit.mock.calls.length + back.mock.calls.length).toBe(1))
  expect(quit).toHaveBeenCalledTimes(quits)
  expect(back).toHaveBeenCalledTimes(backs)
})
