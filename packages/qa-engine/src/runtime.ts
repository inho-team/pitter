import type { Page } from '@playwright/test'
import type { QaCheckFinding } from './contract.js'

export const RUNTIME_RULES = ['console-error', 'uncaught-error', 'failed-response', 'failed-request'] as const

/** Drops what differs between two runs of the same fault: address, build hash, line and count. */
export const normalise = (text: string) =>
  text
    .replace(/https?:\/\/[^\s/"')]+/g, '')
    .replace(/\?[^\s"')]*/g, '')
    .replace(/-[\w-]{8}(?=\.(?:js|css)\b)/g, '')
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200)

const fault = (
  rule: (typeof RUNTIME_RULES)[number],
  where: string,
  expected: string,
  actual: string,
): QaCheckFinding => ({
  severity: 'P1',
  category: 'runtime',
  rule,
  where: where || '(no message)',
  expected,
  actual: actual.slice(0, 1000) || '(no message)',
})

/**
 * Listens to a page and every frame in it. Call it before the page opens, and read the result after the last action.
 * `allow` holds addresses whose failure is expected.
 */
export function watchRuntime(page: Page, allow: readonly RegExp[] = []): () => QaCheckFinding[] {
  const found: QaCheckFinding[] = []
  const expected = (url: string) => allow.some((pattern) => pattern.test(url))
  page.on('console', (message) => {
    const text = message.text()
    // Chromium also logs each failed request. The listeners below report those with their address.
    if (message.type() !== 'error' || text.startsWith('Failed to load resource:')) return
    found.push(fault('console-error', normalise(text), 'No error in the console', text))
  })
  // Playwright reports an exception nobody caught and a rejection nobody handled through this one event.
  page.on('pageerror', (error) =>
    found.push(fault('uncaught-error', normalise(error.message), 'No uncaught error or rejection', String(error))),
  )
  page.on('response', (response) => {
    const status = response.status()
    if (status < 400 || expected(response.url())) return
    const where = `${status} ${response.request().method()} ${normalise(response.url())}`
    found.push(fault('failed-response', where, 'A successful response', `HTTP ${status}`))
  })
  page.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? 'unknown reason'
    // The browser cancels its own requests when a frame navigates or an element goes away.
    if (reason === 'net::ERR_ABORTED' || expected(request.url())) return
    const where = `${request.method()} ${normalise(request.url())}`
    found.push(fault('failed-request', where, 'A completed request', reason))
  })
  return () => [...found]
}
