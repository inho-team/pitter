import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { stripVTControlCharacters } from 'node:util'
import type { FullConfig, FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter'
import { viewId, writeBundle, type QaNewFinding, type QaView } from '@pitter/qa-engine'
import { BUNDLE } from './paths.js'
import { views } from './screens.js'

const byId = new Map(views.map((view) => [viewId(view), view]))

/** Runs once, in the main process, so results from parallel workers meet here and nowhere else. */
export default class BundleReporter implements Reporter {
  private readonly startedAt = new Date().toISOString()
  private readonly judged: QaView[] = []
  private readonly findings: QaNewFinding[] = []
  private readonly notCompared = new Map<string, number>()
  private url = ''

  onBegin(config: FullConfig) {
    this.url = config.projects[0]!.use.baseURL!
    rmSync(BUNDLE, { recursive: true, force: true })
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const view = byId.get(test.title)
    if (!view) return
    const attached = (name: string) => result.attachments.find((file) => file.name === name)
    /** Moves evidence into the bundle unless the test already put it there. */
    const keep = (file: string, from: string | undefined) => {
      const path = `${BUNDLE}/${file}`
      if (from && !existsSync(path)) {
        mkdirSync(`${BUNDLE}/${file.split('/')[0]}`, { recursive: true })
        copyFileSync(from, path)
      }
      return existsSync(path) ? file : undefined
    }

    const { screen, size, theme, lang, steps } = view
    const shot = keep(`shots/${test.title}.png`, attached('screenshot')?.path)
    const trace = keep(`traces/${test.title}.zip`, attached('trace')?.path)
    const body = attached('findings')?.body
    if (body) this.findings.push(...(JSON.parse(body.toString()) as QaNewFinding[]))
    const reason = stripVTControlCharacters(result.error?.message ?? `The check ended as ${result.status}`)
    this.judged.push({
      screen,
      size,
      theme,
      lang,
      steps,
      result: body ? { state: 'checked' } : { state: 'failed', reason },
      shots: shot ? [shot] : [],
      ...(trace ? { trace } : {}),
    })
    for (const { type, description } of result.annotations)
      if (type === 'pixels not compared')
        this.notCompared.set(description!, (this.notCompared.get(description!) ?? 0) + 1)
  }

  async onEnd(): Promise<{ status?: FullResult['status'] }> {
    for (const [reason, count] of this.notCompared) console.log(`Pixels not compared in ${count} views: ${reason}.`)
    if (!this.judged.length) return {}
    try {
      const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
      const { version } = JSON.parse(readFileSync(new URL('../../../../version.json', import.meta.url), 'utf8'))
      const target = { url: this.url, commit, appVersion: version }
      const { startedAt } = this
      const finishedAt = new Date().toISOString()
      await writeBundle(
        BUNDLE,
        { version: 1, layer: 'L1', target, startedAt, finishedAt, views: this.judged },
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
