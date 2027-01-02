import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { opensWindow, takeScreen } from './screen-lock.js'

function lockFile() {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-screen-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  return join(dir, 'screen.db')
}

test('a second run waits until the first one releases the screen', async () => {
  const file = lockFile()
  const release = await takeScreen(file)
  let taken = false
  const second = takeScreen(file).then((done) => {
    taken = true
    return done
  })
  await new Promise((r) => setTimeout(r, 500))
  expect(taken).toBe(false)
  release()
  ;(await second)()
})

test('a killed run frees the screen', async () => {
  const file = lockFile()
  const code = `const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(process.argv[1])
    db.exec('BEGIN EXCLUSIVE')
    process.stdout.write('held')
    setInterval(() => db.isOpen, 1000)`
  const child = spawn(process.execPath, ['-e', code, file], { stdio: ['ignore', 'pipe', 'inherit'] })
  onTestFinished(() => void child.kill('SIGKILL'))
  await once(child.stdout, 'data')
  await expect(takeScreen(file, 0)).rejects.toThrow('Could not reserve the screen')
  const exited = once(child, 'exit')
  child.kill('SIGKILL')
  await exited
  ;(await takeScreen(file, 5000))()
})

test.each([
  ['main-smoke.test.ts', true],
  ['browser-tools.test.ts', true],
  ['updates.test.ts', true],
  ['startup-error.test.ts', true],
  ['knowledge.test.ts', true],
  ['notify.test.ts', false],
  ['main-permissions.test.ts', false],
  ['browser-host-unit.test.ts', false],
])('%s opens a window: %s', (name, expected) => {
  expect(opensWindow(readFileSync(new URL(name, import.meta.url), 'utf8'))).toBe(expected)
})
