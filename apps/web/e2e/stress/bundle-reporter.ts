import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { stripVTControlCharacters } from 'node:util'
import type { FullConfig, FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { viewId, writeBundle, type QaNewFinding, type QaView } from '@pitter/qa-engine'
import { BUNDLE } from './paths.js'
import type { Conclusion, StressView } from './conclude.js'

/** Collects what `conclude` attached to each test. A test that never got there counts as not judged. */
export default class BundleReporter implements Reporter {
  private readonly startedAt = new Date().toISOString()
  private readonly judged: QaView[] = []
  private readonly findings: QaNewFinding[] = []
  private url = ''

  onBegin(config: FullConfig) {
    this.url = config.projects[0]!.use.baseURL!
    rmSync(BUNDLE, { recursive: true, force: true })
    console.log(
      `Seed ${process.env.PITTER_STRESS_SEED}, ${process.env.PITTER_STRESS_SECONDS} seconds for each monkey run`,
    )
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const attached = (name: string) => result.attachments.find((file) => file.name === name)
    // Tests of the checks themselves judge no screen.
    const declared = test.annotations.find(({ type }) => type === 'view')?.description
    if (!declared || result.status === 'skipped') return
    const view: StressView = JSON.parse(declared)
    const body = attached('conclusion')?.body
    const { findings = [], shots = [] }: Partial<Conclusion> = body ? JSON.parse(body.toString()) : {}
    const recorded = attached('trace')?.path
    const trace = recorded && `traces/${viewId(view)}.zip`
    if (recorded) {
      mkdirSync(`${BUNDLE}/traces`, { recursive: true })
      copyFileSync(recorded, `${BUNDLE}/${trace}`)
    }
    const reason = stripVTControlCharacters(result.error?.message ?? `The run ended as ${result.status}`)
    this.findings.push(...findings)
    this.judged.push({
      ...view,
      steps: [],
      result: body ? { state: 'checked' } : { state: 'failed', reason },
      shots,
      ...(trace ? { trace } : {}),
    })
  }

  async onEnd(): Promise<{ status?: FullResult['status'] }> {
    if (!this.judged.length) return {}
    try {
      const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      const { version } = JSON.parse(readFileSync(new URL('../../../../version.json', import.meta.url), 'utf8'))
      await writeBundle(
        BUNDLE,
        {
          version: 1,
          layer: 'L2',
          target: { url: this.url, commit, appVersion: version },
          startedAt: this.startedAt,
          finishedAt: new Date().toISOString(),
          views: this.judged,
        },
        this.findings,
      )
      console.log(`Evidence bundle: ${BUNDLE}`)
      return {}
    } catch (error) {
      // Playwright only prints what a reporter throws. A run without its evidence must fail.
      console.error(error)
      return { status: 'failed' }
    }
  }
}
