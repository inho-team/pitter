import { readFileSync } from 'node:fs'
import { _electron } from '@playwright/test'
import { afterAll, expect } from 'vitest'
import { opensWindow, takeScreen } from './screen-lock.js'

// Wait here, before the hooks and tests of the file start their timers.
const release = opensWindow(readFileSync(expect.getState().testPath!, 'utf8')) ? await takeScreen() : undefined
if (release) afterAll(release)

// Playwright keeps the app's output to itself, so a failed start would only show up as a missing window.
const launch = _electron.launch.bind(_electron)
_electron.launch = async (options) => {
  if (!release)
    throw new Error('This file opens a window without the screen lock. Update opensWindow in screen-lock.ts.')
  const app = await launch(options)
  app.process().stderr?.on('data', (d: Buffer) => {
    const text = d.toString()
    if (text.includes('[pitter] Could not start')) process.stderr.write(text)
  })
  return app
}
