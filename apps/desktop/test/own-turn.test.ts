import { _electron as electron } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'

// An app that is almost always between reading its state and writing it back.
const BUSY = `
require('electron').app.setPath('userData', __dirname)
globalThis.state = { open: true, writes: 0 }
setInterval(() => {
  const old = globalThis.state
  const end = Date.now() + 20
  while (Date.now() < end);
  globalThis.state = { ...old, writes: old.writes + 1 }
}, 2)
`
type Busy = { state: { open: boolean; writes: number } }

test('a command from a test does not run in the middle of synchronous code of the app', async ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'pitter-own-turn-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))
  const main = join(dir, 'main.cjs')
  writeFileSync(main, BUSY)
  const app = await electron.launch({ args: [main] })
  onTestFinished(() => app.close())
  const state = () => app.evaluate(() => (globalThis as unknown as Busy).state)
  let lost = 0
  for (let i = 0; i < 20; i++) {
    const open = i % 2 === 1
    const { writes } = await app.evaluate((_e, open) => {
      const g = globalThis as unknown as Busy
      return (g.state = { ...g.state, open })
    }, open)
    // Look after the app has written its state twice more.
    await expect.poll(async () => (await state()).writes).toBeGreaterThan(writes + 1)
    if ((await state()).open !== open) lost++
  }
  expect(lost).toBe(0)
  await expect(app.evaluate(() => Promise.reject(new Error('from the app')))).rejects.toThrow('from the app')
})
