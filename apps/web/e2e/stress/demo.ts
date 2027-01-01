import type { Browser, Frame, Page } from '@playwright/test'
import type { DesignSize } from '@pitter/protocol'
import { checkAlive, checkOneState, checkUnique, type QaCheckFinding, type Surface } from '@pitter/qa-engine'
import type { StressView } from './conclude.js'

export const DESKTOP: DesignSize = { width: 1440, height: 900 }
export const PHONE: DesignSize = { width: 390, height: 844 }
export const view = (screen: string, size = DESKTOP): StressView => ({ screen, size, theme: 'dark', lang: 'en' })

export const CHAT = '[data-agent-pane]'
export const TAB = '[data-tab] [role=tab]'
export const COMPOSER = '[data-composer] textarea'
/** What stands in for a panel whose drawing crashed. */
export const CRASHED = '[role=alert]:has(button:text-is("Retry this panel")), [role=alert]:has(> h1:text-is("Pitter"))'
export const BUSY = '.ui-spinner'

export const surface: Surface = {
  controls: 'button, a[href], select, summary, [role=button], [role=menuitem], [role=option], [role=checkbox]',
  fields: 'textarea, input:not([type=checkbox], [type=radio], [type=file], [type=range], [type=color])',
  tabs: TAB,
  // Outside links and reloading leave the scenario. The terminal's own field only echoes keys.
  avoid: 'a[href^="http"], [download], button:has(+ input[type=file])',
}

/** Opens a scenario of the demo with the same chance results every time. */
export async function openDemo(page: Page, scenario: string, size: DesignSize): Promise<Frame> {
  await page.addInitScript(() => {
    let seed = 1
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  })
  const query = { scenario, viewport: size === PHONE ? 'mobile' : 'desktop', lang: 'en', theme: 'dark', skin: 'pitter' }
  await page.goto(`?${new URLSearchParams({ demo: '1', ...query })}`)
  const frame = await (await page.getByTestId('demo-frame').elementHandle())!.contentFrame()
  if (!frame) throw new Error('The demo shell has no app frame')
  return frame
}

/** Holds after every action, whatever it was. */
export async function checkDemo(frame: Frame): Promise<QaCheckFinding[]> {
  const alive = await checkAlive(frame, { root: '#root', crashed: CRASHED })
  if (alive.length) return alive
  return [
    ...(await checkUnique(frame, { items: '[data-tab]', key: 'data-tab' })),
    // One of the three states that #998 showed together.
    ...(await checkOneState(frame, { within: '.rf-side', states: { failed: '.rf-error', loading: BUSY } })),
  ]
}

export type OpenPage = <T>(browser: Browser, run: (page: Page) => Promise<T>) => Promise<T>
/** Every attempt starts without anything stored by the one before. */
export const inNewPage: OpenPage = async (browser, run) => {
  const context = await browser.newContext()
  try {
    return await run(await context.newPage())
  } finally {
    // After a crash of the browser this would replace the error of the run.
    await context.close().catch(() => {})
  }
}
