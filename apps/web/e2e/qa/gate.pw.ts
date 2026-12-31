import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { stripVTControlCharacters } from 'node:util'
import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import {
  checkPage,
  compareKnown,
  describeStep,
  KnownFindings,
  runStep,
  viewId,
  watchRuntime,
  type QaCheckFinding,
  type QaNewFinding,
} from '@pitter/qa-engine'
import { BASELINES, BUNDLE, KNOWN } from './paths.js'
import { views, type View } from './screens.js'

const known = KnownFindings.parse(JSON.parse(readFileSync(KNOWN, 'utf8')))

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

async function open(page: Page, view: View) {
  await page.context().clock.setFixedTime(new Date('2026-12-31T06:00:00Z'))
  await page.addInitScript(() => {
    let seed = 1
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  })
  await page.goto(`?${new URLSearchParams(view.query)}`)
  const element = page.getByTestId('demo-frame')
  const frame = await (await element.elementHandle())!.contentFrame()
  if (!frame) throw new Error('The demo shell has no app frame')
  await runStep(frame, { do: 'waitForSelector', target: view.ready })
  for (const step of view.steps) await runStep(frame, step)
  return { element, frame, shot: await settle(element) }
}

async function comparePixels(element: Locator, id: string, info: TestInfo) {
  try {
    await expect(element).toHaveScreenshot(`${id}.png`)
    return undefined
  } catch (error) {
    const missing = !existsSync(`${BASELINES}/${id}.png`)
    const finding: QaCheckFinding = {
      severity: 'P2',
      category: 'visual',
      rule: 'screenshot',
      where: 'whole frame',
      expected: `The picture in e2e/qa/baselines/${id}.png`,
      actual: missing ? 'That file does not exist' : stripVTControlCharacters(String(error)).slice(0, 1000),
    }
    const diff = info.attachments.find((file) => file.name.endsWith('-diff.png'))?.path
    if (diff) await copyFile(diff, `${BUNDLE}/shots/${id}.diff.png`)
    return { finding, shots: diff ? [`shots/${id}.diff.png`] : [] }
  }
}

for (const view of views) {
  const id = viewId(view)
  test(id, async ({ page }, info) => {
    const runtime = watchRuntime(page)
    const { element, frame, shot } = await open(page, view)
    await mkdir(`${BUNDLE}/shots`, { recursive: true })
    await writeFile(`${BUNDLE}/shots/${id}.png`, shot)

    const steps = [`Open the demo with ${new URLSearchParams(view.query)}`, ...view.steps.map(describeStep)]
    const complete = (finding: QaCheckFinding, extra: string[] = []): QaNewFinding => ({
      ...finding,
      view: id,
      steps,
      shots: [`shots/${id}.png`, ...extra],
    })
    const findings: QaNewFinding[] = []

    const skipped = view.noPixels ?? (process.platform === 'linux' ? undefined : 'Baselines come from Linux')
    if (skipped) info.annotations.push({ type: 'pixels not compared', description: skipped })
    else {
      const pixels = await comparePixels(element, id, info)
      if (pixels) findings.push(complete(pixels.finding, pixels.shots))
    }
    for (const finding of await checkPage(frame, view.size)) findings.push(complete(finding))
    for (const finding of runtime()) findings.push(complete(finding))
    // The reporter turns this into the bundle. A view without it counts as never judged.
    await info.attach('findings', { body: JSON.stringify(findings), contentType: 'application/json' })

    const { fresh, gone } = compareKnown(id, findings, known)
    expect.soft(fresh, 'New findings. Fix them, or see docs/qa-engine.md').toEqual([])
    expect.soft(gone, 'These no longer occur. Remove them from known-findings.json').toEqual([])
  })
}

test('every known finding belongs to a checked view', () => {
  const ids = new Set(views.map(viewId))
  expect(known.filter((entry) => !ids.has(entry.view))).toEqual([])
})
