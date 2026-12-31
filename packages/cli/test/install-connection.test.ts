import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { afterEach, expect, test, vi } from 'vitest'
import { createConnectionFile } from '../../server/src/cli/connection-file.js'
import { device } from './install-device.js'

vi.mock('../../server/src/cli/connection-file.js', () => ({
  // As slow as PowerShell in comparison, so that code that does not wait for the file always fails.
  createConnectionFile: vi.fn(async (path: string, input: string) => {
    await new Promise((done) => setTimeout(done, 20))
    writeFileSync(path, input, { flag: 'wx' })
  }),
}))
vi.mock(import('node:fs/promises'), async (original) => {
  const fs = await original()
  return { ...fs, chmod: vi.fn(async () => undefined), rename: vi.fn(fs.rename) }
})

afterEach(() => {
  vi.resetAllMocks()
})

test.each(['new', 'ordinary', 'protected'])('installs a private connection over a %s path', async (kind) => {
  const d = device('win32')
  const path = d.paths.connection
  if (kind === 'ordinary') {
    mkdirSync(d.paths.dir, { recursive: true })
    writeFileSync(path, 'old')
  } else if (kind === 'protected') {
    await d.installed()
  }
  vi.clearAllMocks()
  expect((await d.install()).code).toBe(0)
  expect(createConnectionFile).toHaveBeenCalledOnce()
  const [temp, body] = vi.mocked(createConnectionFile).mock.calls[0]!
  expect(temp.startsWith(path + '.')).toBe(true)
  expect(JSON.parse(body).token).toBe('device-token')
  expect(rename).toHaveBeenCalledWith(temp, path)
  expect(readFileSync(path, 'utf8')).toBe(body)
})

test.each(['create', 'rename'])('keeps the previous connection when %s fails', async (failure) => {
  const d = device('win32')
  await d.installed()
  const path = d.paths.connection
  writeFileSync(path, 'old')
  const entries = readdirSync(d.paths.dir)
  const error = Object.assign(new Error('device-token'), { code: 'EACCES' })
  if (failure === 'create') {
    vi.mocked(createConnectionFile).mockImplementationOnce(async (temp) => {
      writeFileSync(temp, 'partial')
      throw error
    })
  } else {
    vi.mocked(rename).mockImplementation(async (from, to) => {
      if (to === path) throw error
      renameSync(from, to)
    })
  }
  const result = await d.install()
  expect(result.code).toBe(1)
  expect(result.err).toContain('Install again with a new code')
  expect(result.err).not.toMatch(/device-token|EACCES/)
  expect(readFileSync(path, 'utf8')).toBe('old')
  expect(readdirSync(d.paths.dir)).toEqual(entries)
})
