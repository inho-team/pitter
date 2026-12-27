import { EventEmitter } from 'node:events'
import { test, expect, vi, afterEach } from 'vitest'
import { BrowserWindow } from 'electron'
import { voiceHud } from '../src/voice-hud.js'

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: {
    getCursorScreenPoint: () => ({ x: 5, y: 2 }),
    getDisplayNearestPoint: () => ({ workArea: { width: 320, height: 280, x: 0, y: 0 } }),
  },
}))
afterEach(() => {
  vi.useRealTimers()
  vi.resetAllMocks()
})
function windowFixture() {
  const webContents = Object.assign(new EventEmitter(), { isLoading: () => false, send: vi.fn() })
  const view = {
    webContents,
    setIgnoreMouseEvents: vi.fn(),
    setVisibleOnAllWorkspaces: vi.fn(),
    setContentProtection: vi.fn(),
    showInactive: vi.fn(),
    loadURL: vi.fn(async () => {}),
    destroy: vi.fn(),
  }
  vi.mocked(BrowserWindow).mockImplementationOnce(function () {
    return Object.assign(view, {} as Electron.BrowserWindow)
  })
  return view
}
test('a delayed microphone window cannot show after review replaces it, and review does not time out', () => {
  vi.useFakeTimers()
  const first = windowFixture()
  const review = windowFixture()
  const show = voiceHud('fixture', false)
  show('starting')
  expect(first.setIgnoreMouseEvents).toHaveBeenCalledWith(true)
  show('review', 'draft')
  expect(first.destroy).toHaveBeenCalledOnce()
  first.webContents.emit('did-finish-load')
  expect(first.showInactive).not.toHaveBeenCalled()
  expect(BrowserWindow).toHaveBeenLastCalledWith(
    expect.objectContaining({ width: 320, height: 280, x: 0, y: 0, focusable: false }),
  )
  expect(review.setIgnoreMouseEvents).toHaveBeenCalledWith(false)
  expect(review.setContentProtection).toHaveBeenCalledWith(true)
  review.webContents.emit('did-finish-load')
  expect(review.webContents.send).toHaveBeenCalledWith('voice-hud', expect.objectContaining({ preview: 'draft' }))
  vi.advanceTimersByTime(5000)
  expect(review.destroy).not.toHaveBeenCalled()
  show('inserted')
  expect(review.webContents.send).toHaveBeenLastCalledWith('voice-hud', expect.objectContaining({ preview: '' }))
  vi.advanceTimersByTime(3200)
  expect(review.destroy).toHaveBeenCalledOnce()
})

test.each([true, false])('Windows permission guidance only requests microphone access (ko=%s)', (ko) => {
  vi.useFakeTimers()
  const platform = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  try {
    const view = windowFixture()
    const show = voiceHud('fixture', ko)
    show('permissions')
    view.webContents.emit('did-finish-load')
    expect(view.webContents.send).toHaveBeenCalledWith('voice-hud', {
      label: ko ? 'Windows 설정에서 마이크 액세스를 허용하세요.' : 'Allow microphone access in Windows settings.',
      preview: '',
      level: 0,
    })
    show()
  } finally {
    platform.mockRestore()
  }
})
