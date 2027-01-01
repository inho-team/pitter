import type { Locator, Page } from '@playwright/test'
import { runStep } from '@pitter/qa-engine'
import type { View } from './screens.js'

/** Takes pictures until three in a row are the same. A screen that keeps moving is used as it is after five seconds. */
async function settle(element: Locator): Promise<Buffer> {
  const shoot = () => element.screenshot({ animations: 'disabled' })
  const until = Date.now() + 5000
  let last = await shoot()
  for (let same = 0; same < 2 && Date.now() < until;) {
    await element.page().waitForTimeout(250)
    const next = await shoot()
    same = next.equals(last) ? same + 1 : 0
    last = next
  }
  return last
}

/** Opens a demo view at a fixed time, runs its steps and waits until it stops moving. */
export async function openView(page: Page, view: Pick<View, 'query' | 'size' | 'ready' | 'steps'>) {
  await page.context().clock.setFixedTime(new Date('2026-12-31T06:00:00Z'))
  await page.addInitScript(() => {
    let seed = 1
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  })
  await page.goto(`?${new URLSearchParams(view.query)}`)
  const element = page.getByTestId('demo-frame')
  await element.evaluate((frame, { width, height }) => {
    frame.style.width = `${width}px`
    frame.style.height = `${height}px`
  }, view.size)
  const frame = await (await element.elementHandle())!.contentFrame()
  if (!frame) throw new Error('The demo shell has no app frame')
  await runStep(frame, { do: 'waitForSelector', target: view.ready })
  for (const step of view.steps) await runStep(frame, step)
  return { element, frame, shot: await settle(element) }
}
