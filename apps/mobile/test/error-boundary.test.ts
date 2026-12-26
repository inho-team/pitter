import { expect, test, vi } from 'vitest'
import { localLog } from '@pitter/recovery'

test('a missing or unwritable native log does not interrupt recovery', () => {
  const fail = () => {
    throw new Error('private path')
  }
  const logger = localLog({ read: fail, write: fail, clear: fail }, 'private path')
  logger.record('screen', new Error('content'))
  logger.record('screen', undefined, undefined, true)
  expect(logger.read().map((row) => row.retry)).toEqual([false, true])
  expect(JSON.stringify(logger.read())).not.toMatch(/private|content/)
  expect(logger.clear()).toBe(false)
  expect(logger.read()).toEqual([])
})

test('the native log survives an app restart and only keeps the latest 50 records', () => {
  let file = ''
  const storage = {
    read: () => file,
    write: (s: string) => {
      file = s
    },
    clear: () => {
      file = ''
    },
  }
  const network = vi.spyOn(globalThis, 'fetch')
  try {
    const log = localLog(storage, '1.0.0')
    for (let i = 0; i < 51; i++) log.record(i ? 'screen' : 'global', Error('terminal output'))
    const restored = localLog(storage, '1.0.0')
    expect(restored.read()).toHaveLength(50)
    expect(file).not.toMatch(/global|terminal output/)
    restored.clear()
    expect(file).toBe('')
    expect(network).not.toHaveBeenCalled()
  } finally {
    network.mockRestore()
  }
})
