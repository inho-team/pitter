import { existsSync, readFileSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { expect, test, type Browser, type Page, type TestInfo } from '@playwright/test'
import {
  compareKnown,
  KnownFindings,
  viewId,
  type QaCheckFinding,
  type QaNewFinding,
  type QaView,
} from '@pitter/qa-engine'
import { BUNDLE, KNOWN } from './paths.js'

export type StressView = Pick<QaView, 'screen' | 'size' | 'theme' | 'lang'>
export type Conclusion = { findings: QaNewFinding[]; shots: string[] }

const known = KnownFindings.parse(JSON.parse(readFileSync(KNOWN, 'utf8')))
const complete = (view: StressView, finding: QaCheckFinding, steps: string[] = [], shots: string[] = []) => ({
  ...finding,
  view: viewId(view),
  steps,
  shots,
})
/** Random runs do not reach every known problem each time, so nothing is said about the ones that stayed away. */
const fresh = (view: StressView, findings: QaNewFinding[]) => compareKnown(viewId(view), findings, known).fresh
export const isFresh = (view: StressView, finding: QaCheckFinding) => fresh(view, [complete(view, finding)]).length > 0

/** Declares a test that judges one view. The reporter learns the view even if the test never finishes. */
export function stress(view: StressView, run: (page: Page, info: TestInfo, browser: Browser) => Promise<void>) {
  const annotation = { type: 'view', description: JSON.stringify(view) }
  test(viewId(view), { annotation }, ({ page, browser }, info) => run(page, info, browser))
}

const shotOf = (view: StressView) => `shots/${viewId(view)}.png`

/** Takes the picture that goes into the bundle. The last one of a view stays. */
export async function shoot(page: Page, view: StressView): Promise<void> {
  await mkdir(`${BUNDLE}/shots`, { recursive: true })
  // A frozen page cannot be drawn. The finding is worth more than its picture.
  await page.screenshot({ path: `${BUNDLE}/${shotOf(view)}`, timeout: 5000 }).catch(() => {})
}

/** Hands the result to the bundle, then fails the test if it holds a problem that is not listed as known. */
export async function conclude(info: TestInfo, view: StressView, found: QaCheckFinding[], steps: string[]) {
  const shot = shotOf(view)
  const shots = existsSync(`${BUNDLE}/${shot}`) ? [shot] : []
  const findings = found.map((finding) => complete(view, finding, steps, shots))
  const body: Conclusion = { findings, shots }
  await info.attach('conclusion', { body: JSON.stringify(body), contentType: 'application/json' })
  expect(fresh(view, findings), 'Problems found. docs/qa-engine.md says how to replay them').toEqual([])
}
