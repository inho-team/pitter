import { afterEach, beforeEach, vi } from 'vitest'
import type { BrowserPageAction } from '@pitter/protocol'
import { PageDriver, type AttachOptions } from '../src/index.js'
import { page } from './fake-page.js'

export function fakeClock() {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })
}

export async function setup(answers: Parameters<typeof page>[0] = {}, options?: AttachOptions) {
  const p = page(answers)
  const driver = await PageDriver.attach(p.cdp, options)
  await vi.advanceTimersByTimeAsync(0)
  const signal = new AbortController().signal
  const run = (action: BrowserPageAction, stop = signal) => driver.run(action, stop)
  const calls = (method: string) => p.sent.filter((s) => s.method === method).map((s) => s.params)
  return { ...p, driver, run, calls }
}

export const save = 'loc=role:button[name=Save]'
export const mouse = 'Input.dispatchMouseEvent'
export const keys = 'Input.dispatchKeyEvent'
export const invoke = 'Runtime.callFunctionOn'
export const evaluate = 'Runtime.evaluate'
export const capture = 'Page.captureScreenshot'
export const ax = 'Accessibility.getFullAXTree'
export const pending = () => new Promise<never>(() => {})
