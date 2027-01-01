import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { chromium, expect, type Browser, type Frame, type Page } from '@playwright/test'
import {
  checkBudget,
  measureFrames,
  medians,
  readVitals,
  viewId,
  watchRuntime,
  watchVitals,
  type Metrics,
  type QaCheckFinding,
} from '@pitter/qa-engine'
import { conclude, shoot, stress } from './conclude.js'
import { CHAT, COMPOSER, inNewPage, openDemo, TAB, view } from './demo.js'
import { BUNDLE, WEB } from './paths.js'

// docs/qa-engine.md says how these limits were measured and what each number covers.

const RUNS = 5
/** The processor does this many times less work than it could. */
const SLOWER = 4

const round = (all: Metrics) =>
  Object.fromEntries(Object.entries(all).map(([name, value]) => [name, Math.round(value * 1000) / 1000]))

/** Measures one thing in several new pages and judges the median of each metric. */
function measure(name: string, scenario: string, budget: Metrics, run: (page: Page, frame: Frame) => Promise<Metrics>) {
  const of = view(`perf-${name}`)
  stress(of, async (_page, info, browser: Browser) => {
    const runs: Metrics[] = []
    const errors: QaCheckFinding[] = []
    for (let n = 0; n < RUNS; n++)
      await inNewPage(browser, async (page) => {
        const runtime = watchRuntime(page)
        await watchVitals(page)
        // A fast computer would hide a slowdown that people with a slower one notice.
        const cdp = await page.context().newCDPSession(page)
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWER })
        const frame = await openDemo(page, scenario, of.size)
        await frame.locator(CHAT).first().waitFor()
        // The status bar fills in two seconds after the start. Nothing else is due after it.
        await page.waitForTimeout(3000)
        runs.push(await run(page, frame))
        errors.push(...runtime())
        await shoot(page, of)
      })
    for (const metrics of runs) console.log(`${viewId(of)}: ${JSON.stringify(round(metrics))}`)
    const middle = medians(runs)
    console.log(`${viewId(of)}: median ${JSON.stringify(round(middle))}`)
    await conclude(
      info,
      of,
      [...checkBudget(middle, budget, name), ...errors],
      [`Open the demo scenario ${scenario} ${RUNS} times on a ${SLOWER} times slower processor and take the median`],
    )
  })
}

measure('load', 'queue', { lcp: 2500, cls: 0.05, longestTask: 400, blocked: 600 }, (_page, frame) => readVitals(frame))

measure('tabs', 'queue', { inp: 200, longestTask: 150, dropped: 30, longestFrame: 120 }, async (_page, frame) => {
  await readVitals(frame)
  const tabs = frame.locator(TAB)
  const frames = await measureFrames(frame, async () => {
    for (let n = 0; n < 40; n++) await tabs.nth(n % 2).click()
  })
  const { inp, longestTask, blocked } = await readVitals(frame)
  return { ...frames, inp: inp!, longestTask: longestTask!, blocked: blocked! }
})

measure('typing', 'queue', { inp: 100, longestTask: 100, dropped: 5, longestFrame: 100 }, async (page, frame) => {
  await readVitals(frame)
  await frame.locator('[data-composer] textarea').click()
  const frames = await measureFrames(frame, () =>
    page.keyboard.type('The quick brown fox jumps over the lazy dog. '.repeat(3), { delay: 20 }),
  )
  const { inp, longestTask, blocked } = await readVitals(frame)
  return { ...frames, inp: inp!, longestTask: longestTask!, blocked: blocked! }
})

measure('scroll', 'stream', { longestTask: 100, dropped: 5, longestFrame: 100 }, async (page, frame) => {
  const log = frame.locator(`${CHAT} [role=log]`)
  const top = () => log.evaluate((el) => el.getBoundingClientRect().top)
  await log.getByText('Use the same devices and widths').waitFor({ timeout: 60_000 })
  // The sample answer may fit on the screen, so a message taller than the screen follows it.
  const lines = Array.from({ length: 60 }, (_, n) => `Line ${n + 1} of a long message`)
  await frame.locator(COMPOSER).fill(lines.join('\n'))
  await frame.locator(COMPOSER).press('Enter')
  await log.getByText(lines.at(-1)!).waitFor()
  await log.hover()
  await readVitals(frame)
  const places = new Set<number>()
  const frames = await measureFrames(frame, async () => {
    for (let n = 0; n < 60; n++) {
      await page.mouse.wheel(0, n % 30 < 15 ? -100 : 100)
      await page.waitForTimeout(16)
      if (n % 15 === 14) places.add(Math.round(await top()))
    }
  })
  // A list that never moved would be perfectly smooth.
  expect(places.size, 'The conversation did not scroll').toBeGreaterThan(1)
  const { longestTask, blocked } = await readVitals(frame)
  return { ...frames, longestTask: longestTask!, blocked: blocked! }
})

type Asserted = {
  auditId: string
  auditProperty?: string[]
  expected: number
  actual: number
  values: number[]
  url: string
  passed: boolean
}

const lighthouse = view('perf-lighthouse')
stress(lighthouse, async (_page, info) => {
  const cwd = `${BUNDLE}/lighthouse`
  mkdirSync(cwd, { recursive: true })
  const cli = createRequire(import.meta.url).resolve('@lhci/cli/src/cli.js')
  const config = `--config=${fileURLToPath(new URL('lighthouserc.json', import.meta.url))}`
  const lhci = (...args: string[]) =>
    promisify(execFile)(process.execPath, [cli, ...args, config], {
      cwd,
      env: { ...process.env, CHROME_PATH: chromium.executablePath() },
    })
  // Outside a frame, Lighthouse sees the app itself. In the demo it sees the page around the frame.
  await lhci('collect', `--staticDistDir=${WEB}dist`, '--url=http://localhost/index.html?mock=1&lang=en')
  await lhci('collect', '--additive', `--url=${info.project.use.baseURL}?demo=1&scenario=queue&lang=en`)
  const report = `${cwd}/.lighthouseci/assertion-results.json`
  // It ends with an error when a budget is exceeded, and that is a finding rather than a failed run.
  await lhci('assert').catch((error: unknown) => {
    if (!existsSync(report)) throw error
  })
  const results: Asserted[] = JSON.parse(readFileSync(report, 'utf8'))
  expect(results.length).toBeGreaterThan(0)
  const findings = results.flatMap(({ auditId, expected, actual, values, url, passed }): QaCheckFinding[] => {
    const where = new URL(url).pathname
    console.log(`${where} ${auditId}: median ${actual} of ${values.join(', ')}, limit ${expected}`)
    if (passed) return []
    return [
      {
        severity: 'P2',
        category: 'perf',
        rule: auditId,
        where,
        expected: `At most ${expected}`,
        actual: String(actual),
      },
    ]
  })
  await conclude(info, lighthouse, findings, ['Run Lighthouse 5 times on each address and take the median'])
})
