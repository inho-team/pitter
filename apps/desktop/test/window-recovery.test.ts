import { afterEach, expect, test, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { boundedQuit, watchWindow } from '../src/window-recovery.js'

afterEach(() => {
  vi.useRealTimers()
})

function fixture() {
  vi.useFakeTimers()
  const webContents = Object.assign(new EventEmitter(), { reload: vi.fn(), isDestroyed: () => false })
  const win = Object.assign(new EventEmitter(), { webContents, isDestroyed: () => false })
  const actions = { quitting: vi.fn(() => false), ask: vi.fn(async () => false), quit: vi.fn(), warn: vi.fn() }
  watchWindow(win as unknown as BrowserWindow, actions)
  return { win, webContents, actions, crash: () => webContents.emit('render-process-gone', {}, { reason: 'crashed' }) }
}

test('reloads once per window and asks after another crash', async () => {
  const { webContents, crash, actions } = fixture()
  crash()
  webContents.emit('did-finish-load')
  crash()
  await vi.advanceTimersByTimeAsync(0)
  expect(webContents.reload).toHaveBeenCalledTimes(1)
  expect(actions.ask).toHaveBeenCalledWith(true, expect.any(AbortSignal))
  expect(actions.quit).toHaveBeenCalledTimes(1)
  actions.quitting.mockReturnValue(true)
  crash()
  expect(actions.ask).toHaveBeenCalledTimes(1)
})

test('a brief hang does not prompt and a sustained hang offers a single reload', async () => {
  const { win, webContents, actions } = fixture()
  win.emit('unresponsive')
  win.emit('responsive')
  await vi.advanceTimersByTimeAsync(5000)
  expect(actions.ask).not.toHaveBeenCalled()
  actions.ask.mockResolvedValue(true)
  win.emit('unresponsive')
  win.emit('unresponsive')
  await vi.advanceTimersByTimeAsync(5000)
  expect(actions.ask).toHaveBeenCalledTimes(1)
  expect(webContents.reload).toHaveBeenCalledTimes(1)
})

test('an answer after recovery cannot reload a responsive window', async () => {
  const { win, webContents, actions } = fixture()
  const answer = Promise.withResolvers<boolean>()
  actions.ask.mockReturnValue(answer.promise)
  win.emit('unresponsive')
  await vi.advanceTimersByTimeAsync(5000)
  win.emit('responsive')
  answer.resolve(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(webContents.reload).not.toHaveBeenCalled()
})

function shutdown() {
  vi.useFakeTimers()
  const actions = { flush: vi.fn(async () => {}), close: vi.fn(async () => {}), warn: vi.fn(), finish: vi.fn() }
  const event = { preventDefault: vi.fn() }
  const quit = boundedQuit(actions)
  return { actions, event, quit: () => quit(event) }
}

test('flushes before closing once, blocks reentry and lets the final quit through', async () => {
  const { actions, event, quit } = shutdown()
  quit()
  quit()
  await vi.runAllTimersAsync()
  expect(actions.flush).toHaveBeenCalledTimes(1)
  expect(actions.flush).toHaveBeenCalledBefore(actions.close)
  expect(actions.close).toHaveBeenCalledTimes(1)
  expect(actions.finish).toHaveBeenCalledExactlyOnceWith(false)
  quit()
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
})

test.each(['flush', 'close'] as const)('bounds a stuck %s and ignores late completion', async (phase) => {
  const { actions, quit } = shutdown()
  const pending = Promise.withResolvers<void>()
  actions[phase].mockReturnValue(pending.promise)
  quit()
  await vi.advanceTimersByTimeAsync(4999)
  expect(actions.finish).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(actions.finish).toHaveBeenCalledExactlyOnceWith(true)
  pending.resolve()
  await vi.runAllTimersAsync()
  expect(actions.finish).toHaveBeenCalledTimes(1)
  if (phase === 'flush') expect(actions.close).not.toHaveBeenCalled()
})

test('a synchronous flush error still allows the server to close', async () => {
  const { actions, quit } = shutdown()
  actions.flush.mockImplementation(() => {
    throw new Error('flush')
  })
  quit()
  await vi.runAllTimersAsync()
  expect(actions.close).toHaveBeenCalledTimes(1)
  expect(actions.finish).toHaveBeenCalledExactlyOnceWith(false)
})
