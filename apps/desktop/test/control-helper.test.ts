import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { configureControlHelper } from '../src/prepare-process.js'

vi.mock('@pitter/server', () => ({ installProcessErrorLogging: vi.fn() }))

afterEach(() => {
  vi.unstubAllEnvs()
})

test('the packaged desktop leaves helper discovery to the installed resources', () => {
  vi.stubEnv('PITTER_CONTROL_HELPER', undefined)
  configureControlHelper('build', true)
  expect(process.env.PITTER_CONTROL_HELPER).toBeUndefined()
})

test('only a development Mac selects the local Pitter helper', () => {
  vi.stubEnv('PITTER_CONTROL_HELPER', undefined)
  configureControlHelper('build', false)
  const expected = process.platform === 'darwin' ? join('build', 'native', 'pitter-control') : undefined
  expect(process.env.PITTER_CONTROL_HELPER).toBe(expected)
})
