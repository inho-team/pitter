import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { closeSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { inUse } from '../src/projects/local-removal.js'
import { windowsInUse } from '../src/projects/windows-occupancy.js'

function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "pitter occupancy '$& ")))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const nested = join(dir, 'nested')
  mkdirSync(nested)
  const file = join(nested, 'tracked')
  writeFileSync(file, 'fixture')
  return { dir, nested, file }
}

test('only an explicit clean Windows result allows removal', async () => {
  const { dir } = fixture()
  const result = (stdout: string, stderr = '') => windowsInUse(dir, async () => ({ stdout, stderr }))
  expect(await result('idle')).toBe(false)
  expect(await result('')).toBe(true)
  expect(await result('idle', 'partial scan')).toBe(true)
  expect(await result('unexpected')).toBe(true)
  expect(
    await windowsInUse(dir, async () => {
      throw new Error('timed out')
    }),
  ).toBe(true)
})

test('an open nested file holds a checkout until the handle closes', async () => {
  const { dir, file } = fixture()
  const fd = openSync(file, 'r')
  try {
    expect(await inUse(dir)).toBe(true)
  } finally {
    closeSync(fd)
  }
  expect(await inUse(dir)).toBe(false)
}, 45000)

test('a shell working inside the checkout holds it even without an open file', async () => {
  const { dir, nested } = fixture()
  const shell = spawn(process.execPath, ['-e', "process.stdin.resume();process.stdout.write('ready')"], {
    cwd: nested,
    stdio: 'pipe',
  })
  const closed = once(shell, 'close')
  try {
    await Promise.race([
      once(shell.stdout, 'data'),
      closed.then(() => {
        throw new Error('Fixture exited early')
      }),
    ])
    expect(await inUse(dir)).toBe(true)
  } finally {
    shell.stdin.end()
    await closed
  }
  expect(await inUse(dir)).toBe(false)
}, 45000)

test.runIf(process.platform === 'win32')(
  'a junction prevents cleanup without following it',
  async () => {
    const { dir, nested } = fixture()
    symlinkSync(nested, join(dir, 'alias'), 'junction')
    expect(await inUse(dir)).toBe(true)
  },
  30000,
)
