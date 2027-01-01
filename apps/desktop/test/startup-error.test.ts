import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { expect, onTestFinished, test, vi } from 'vitest'
import { openStore } from '../../../packages/server/src/storage/store.js'
import { startupError } from '../src/startup-error.js'

function setup(choice = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-startup-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const app = { quit: vi.fn(), relaunch: vi.fn(), exit: vi.fn() }
  const dialog = { showErrorBox: vi.fn(), showMessageBoxSync: vi.fn(() => choice) }
  const start = () =>
    Promise.resolve()
      .then(() => openStore(dir).close())
      .catch((error: unknown) => startupError(error, true, dialog, app))
  return { app, dialog, dir, file: join(dir, 'pitter.db'), start }
}

test('a newer database reports the unsupported version and quits without backing up or resetting it', async () => {
  const { app, dialog, dir, file, start } = setup()
  const db = new DatabaseSync(file)
  db.exec('PRAGMA user_version=999')
  db.close()
  await start()
  expect(dialog.showErrorBox).toHaveBeenCalledWith(
    'Pitter를 시작할 수 없습니다.',
    '지원하지 않는 Pitter DB 버전입니다. (999)',
  )
  expect(dialog.showMessageBoxSync).not.toHaveBeenCalled()
  expect(app.quit).toHaveBeenCalledOnce()
  expect(readdirSync(dir)).toEqual(['pitter.db'])
})

test.each([
  [true, '작업이 끝나면 이 컴퓨터에서 Pitter를 종료하고 다시 시도하세요.'],
  [false, 'Quit Pitter on this computer after your tasks finish, then try again.'],
])('the reason follows the app language (Korean: %s)', (ko, message) => {
  const { app, dialog } = setup()
  startupError(new Error('Quit Pitter on this computer after your tasks finish, then try again.'), ko, dialog, app)
  expect(dialog.showErrorBox).toHaveBeenCalledWith(expect.any(String), message)
})

test.each([0, 1])('quarantine defaults to quit and requires explicit consent to start empty (%i)', async (choice) => {
  const { app, dialog, dir, file, start } = setup(choice)
  writeFileSync(file, 'invalid database')
  await start()
  expect(dialog.showMessageBoxSync).toHaveBeenCalledWith(
    expect.objectContaining({ defaultId: 0, cancelId: 0, detail: expect.stringContaining(file + '.broken-') }),
  )
  expect(app.quit).toHaveBeenCalledOnce()
  expect(app.relaunch).toHaveBeenCalledTimes(choice)
  expect(readdirSync(dir).includes('pitter.db')).toBe(choice === 1)
  if (choice === 1) openStore(dir).close()
})

test('a hidden app that cannot start prints the reason and exits instead of waiting on a dialog', async () => {
  const { dir } = setup()
  // A folder in place of the lock file makes the server refuse this profile.
  mkdirSync(join(dir, 'profile-owner.sqlite'))
  const electron = createRequire(import.meta.url)('electron') as string
  const child = spawn(electron, [fileURLToPath(new URL('../out/main.mjs', import.meta.url)), '--lang=en'], {
    env: { ...process.env, PITTER_USER_DATA: dir, PITTER_TEST_HIDDEN: '1' },
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  onTestFinished(() => void child.kill('SIGKILL'))
  let printed = ''
  child.stderr.on('data', (d: Buffer) => (printed += d))
  expect(await once(child, 'close', { signal: AbortSignal.timeout(20_000) })).toEqual([1, null])
  expect(printed).toContain('[pitter] Could not start Error: Quit Pitter on this computer')
}, 30_000)
