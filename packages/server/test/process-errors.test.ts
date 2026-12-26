import { EventEmitter } from 'node:events'
import { expect, test, vi } from 'vitest'
import { installProcessErrorLogging } from '../src/shared/process-errors.js'

test('embedded server and desktop log once and leave fatal exception handling to the runtime', () => {
  const runtime = new EventEmitter()
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    installProcessErrorLogging(runtime)
    installProcessErrorLogging(runtime)
    const error = new Error('failed')
    runtime.emit('unhandledRejection', error)
    runtime.emit('uncaughtExceptionMonitor', error, 'uncaughtException')
    expect(log.mock.calls).toEqual([
      ['Unhandled rejection', error],
      ['Uncaught exception', error],
    ])
    expect(runtime.listenerCount('uncaughtException')).toBe(0)
  } finally {
    log.mockRestore()
  }
})
