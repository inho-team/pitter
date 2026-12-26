import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { awakeFile, readAwake } from '../src/caffeinate.js'
import { loadRemote, saveRemote } from '../src/remote.js'
import { loadState, saveState } from '../src/window-state.js'

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return { ...fs, renameSync: vi.fn(fs.renameSync), writeFileSync: vi.fn(fs.writeFileSync) }
})
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pitter-state-'))
})
afterEach(() => {
  vi.resetAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

test('a partial write or failed rename leaves the old address and cleans only our temp', async () => {
  const path = join(dir, 'remote.json')
  saveRemote(path, 'https://old.example')
  writeFileSync(path + '.tmp', '{"')
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs')
  vi.mocked(writeFileSync).mockImplementationOnce((fd) => {
    fs.writeFileSync(fd, '{"url":')
    throw Error('disk full')
  })
  expect(() => saveRemote(path, 'https://new.example')).toThrow('disk full')
  expect(loadRemote(path)).toBe('https://old.example')
  vi.mocked(renameSync).mockImplementationOnce(() => {
    throw Error('denied')
  })
  expect(() => saveRemote(path, undefined)).toThrow('denied')
  expect(loadRemote(path)).toBe('https://old.example')
  expect(readdirSync(dir).sort()).toEqual(['remote.json', 'remote.json.tmp'])
})

test('a second writer can finish while the first awaits rename', async () => {
  const path = join(dir, 'window-state.json')
  const state = { x: 10, y: 20, width: 1200, height: 800, maximized: true }
  const second = { ...state, x: 100 }
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs')
  vi.mocked(renameSync).mockImplementationOnce((tmp, file) => {
    saveState(path, second)
    expect(loadState(path)).toEqual(second)
    fs.renameSync(tmp, file)
  })
  saveState(path, state)
  expect(loadState(path)).toEqual(state)
  expect(readFileSync(path, 'utf8')).toBe(JSON.stringify(state) + '\n')
  expect(readdirSync(dir)).toEqual(['window-state.json'])
})

test('old sleep settings migrate on save and reopen', () => {
  const path = join(dir, 'caffeinate.json')
  writeFileSync(path, '{"on":false}')
  expect(readAwake(awakeFile(path).load())).toEqual({ mode: 'off', screen: false })
  awakeFile(path).save({ mode: 'agents', screen: true })
  expect(awakeFile(path).load()).toEqual({ mode: 'agents', screen: true })
})

test('failed track persistence keeps the old options and leaves another writer’s temp file alone', async () => {
  const { desktopOptions } = await import('../src/desktop-options.js')
  const path = join(dir, 'desktop-options.json')
  const options = desktopOptions(path)
  options.save({ updateTrack: 'nightly' })
  writeFileSync(path + '.tmp', 'other writer')
  vi.mocked(renameSync).mockImplementationOnce(() => {
    throw Error('denied')
  })
  expect(() => options.save({ updateTrack: 'stable' })).toThrow('denied')
  expect(options.get().updateTrack).toBe('nightly')
  expect(desktopOptions(path).get().updateTrack).toBe('nightly')
  expect(readFileSync(path + '.tmp', 'utf8')).toBe('other writer')
  expect(readdirSync(dir).sort()).toEqual(['desktop-options.json', 'desktop-options.json.tmp'])
})
