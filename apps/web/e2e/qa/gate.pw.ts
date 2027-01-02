import { existsSync, readFileSync } from 'node:fs'
import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import { stripVTControlCharacters } from 'node:util'
import { expect, test, type Locator, type TestInfo } from '@playwright/test'
import {
  checkPage,
  compareKnown,
  describeStep,
  KnownFindings,
  viewId,
  watchRuntime,
  type QaCheckFinding,
  type QaNewFinding,
} from '@pitter/qa-engine'
import { openView } from './open-view.js'
import { BASELINES, BUNDLE, KNOWN } from './paths.js'
import { views } from './screens.js'

const known = KnownFindings.parse(JSON.parse(readFileSync(KNOWN, 'utf8')))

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
    const { element, frame, shot } = await openView(page, view)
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

    if (process.platform !== 'linux')
      info.annotations.push({ type: 'pixels not compared', description: 'Baselines come from Linux' })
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
