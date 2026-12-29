import { mkdirSync } from 'node:fs'
import { expect, test } from 'vitest'
import { ScreenSetting } from '../src/screen-module/setting.js'
import { cleanup, testDir, waitFor } from './helpers.js'

test('the screen switch notices repeated atomic replacements from another writer', async () => {
  const dir = testDir()
  mkdirSync(dir, { recursive: true })
  const local = new ScreenSetting(dir)
  const remote = new ScreenSetting(dir)
  let state: boolean | undefined
  const close = local.watch(
    () => {
      state = local.get()
    },
    () => state === true,
  )
  try {
    for (const on of [true, false, true, false]) {
      remote.set(on)
      await waitFor(() => expect(state).toBe(on))
    }
  } finally {
    close()
    await cleanup(dir)
  }
})

test('an unavailable watcher leaves the screen off and periodic reads usable', async () => {
  const dir = testDir()
  const warnings: string[] = []
  const setting = new ScreenSetting(dir, (line) => warnings.push(line))
  let state: boolean | undefined
  const close = setting.watch(
    () => {
      state = setting.get()
    },
    () => state === true,
  )
  try {
    expect(warnings).toHaveLength(1)
    expect(setting.get()).toBe(false)
    mkdirSync(dir, { recursive: true })
    setting.set(true)
    await waitFor(() => expect(state).toBe(true), 2000)
    setting.set(false)
    await waitFor(() => expect(state).toBe(false), 2000)
  } finally {
    close()
    await cleanup(dir)
  }
})
