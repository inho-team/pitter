import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { startupTimes } from '../src/startup-times.js'

function file() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-times-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  vi.spyOn(console, 'info').mockImplementation(() => {})
  return join(dir, 'startup-times.json')
}
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as { version: string; steps: object }[]

test('each step keeps the time it was first reached, counted from the start of the process', () => {
  const path = file()
  let now = 1000
  const times = startupTimes(1000, '1.0.0', () => now)
  now = 1250.4
  times.mark('ready')
  now = 1900
  times.mark('ready')
  times.mark('server')
  times.painted(path)
  expect(read(path)).toEqual([
    { version: '1.0.0', at: new Date(1000).toISOString(), steps: { ready: 250, server: 900, painted: 900 } },
  ])
})

test('the file keeps the last 20 runs and starts over when it is damaged', () => {
  const path = file()
  writeFileSync(path, 'not json')
  for (let i = 0; i < 22; i++) startupTimes(0, String(i), () => 0).painted(path)
  expect(read(path).map((r) => r.version)).toEqual(Array.from({ length: 20 }, (_, i) => String(i + 2)))
})
