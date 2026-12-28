import { _electron as electron } from '@playwright/test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect } from 'vitest'

test('local Studio preload sends commands to the main process without accepting a renderer project path', async () => {
  const userData = mkdtempSync(join(tmpdir(), 'pitter-studio-'))
  const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
  const app = await electron.launch({
    args: [main],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.titlebar-left', { timeout: 30000 })
    const result = await win.evaluate(async () => {
      const run = (window as Window & { pitter?: { unity: (input: unknown) => Promise<unknown> } }).pitter!.unity
      const empty = await run('enter')
      let refused = false
      try {
        await run({ action: 'enter', path: '/not-selected' })
      } catch {
        refused = true
      }
      return { empty, refused }
    })
    expect(result).toEqual({ empty: null, refused: true })
  } finally {
    await app.close()
    rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
  }
})
