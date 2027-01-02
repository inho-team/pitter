import { readFileSync } from 'node:fs'
import { _electron, type ElectronApplication } from '@playwright/test'
import { afterAll, expect } from 'vitest'
import { opensWindow, takeScreen } from './screen-lock.js'

const needsScreen = opensWindow(readFileSync(expect.getState().testPath!, 'utf8'))
if (needsScreen && process.env.MODE === 'quick')
  throw new Error('The quick run must not open windows. Check the exclude list in vitest.config.ts.')

// Wait here, before the hooks and tests of the file start their timers.
const release = needsScreen ? await takeScreen() : undefined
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
  const evaluate = app.evaluate.bind(app) as (fn: typeof inOwnTurn, call: Call) => Promise<unknown>
  app.evaluate = ((fn: unknown, arg: unknown) =>
    evaluate(inOwnTurn, { source: String(fn), arg })) as ElectronApplication['evaluate']
  return app
}

type Call = { source: string; arg: unknown }
/**
 * Runs in the app. Playwright sends commands through the debugger, which can run them in the middle of synchronous code.
 * If that code then writes back a state it read before, the change made by the command is lost. Users cannot cause this.
 * So give each command its own turn of the event loop.
 */
function inOwnTurn(electron: unknown, { source, arg }: Call) {
  return new Promise<unknown>((resolve, reject) =>
    setImmediate(() => {
      try {
        // Playwright sends functions as text too.
        resolve(new Function('electron', 'arg', `return (${source})(electron, arg)`)(electron, arg))
      } catch (e) {
        reject(e)
      }
    }),
  )
}
