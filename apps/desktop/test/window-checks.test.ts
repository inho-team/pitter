import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test'
import {
  checkFocusTrap,
  checkPage,
  compareKnown,
  describeStep,
  KnownFindings,
  runStep,
  viewId,
  watchRuntime,
  writeBundle,
  type QaNewFinding,
  type QaView,
} from '@pitter/qa-engine'
import { afterAll, beforeAll, expect, test } from 'vitest'

// The checks of docs/qa-engine.md in the real window, with its own server and an empty profile. Pictures are evidence
// only. Fonts differ between systems, and the version is on them, so they have no baseline.
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
const BUNDLE = path('../test-results/qa-bundle')
const known = KnownFindings.parse(JSON.parse(readFileSync(path('./window-known-findings.json'), 'utf8')))

type Opened = Pick<QaView, 'screen' | 'steps'>
const DIALOG = { do: 'waitForSelector', target: 'loc=css:[role=dialog]' } as const
const screens: Opened[] = [
  { screen: 'window-start', steps: [] },
  {
    screen: 'window-phone-access',
    steps: [{ do: 'click', target: 'loc=css:.room-start button:last-of-type' }, DIALOG],
  },
  { screen: 'window-settings', steps: [{ do: 'click', target: 'loc=css:.rail button[aria-label="설정"]' }, DIALOG] },
  {
    screen: 'window-tickets',
    steps: [
      { do: 'click', target: 'loc=css:.rail [data-screen=tickets]' },
      { do: 'waitForSelector', target: 'loc=css:[data-region="left"] .tool-actions h2' },
    ],
  },
]
const views = screens.flatMap((screen) =>
  [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ].flatMap((size) => (['dark', 'light'] as const).map((theme) => ({ ...screen, size, theme, lang: 'ko' as const }))),
)

const startedAt = new Date().toISOString()
const judged: QaView[] = []
const findings: QaNewFinding[] = []
let app: ElectronApplication
let win: Page
let url: string
let userData: string
let runtime: ReturnType<typeof watchRuntime>

beforeAll(async () => {
  rmSync(BUNDLE, { recursive: true, force: true })
  mkdirSync(`${BUNDLE}/shots`, { recursive: true })
  userData = mkdtempSync(join(tmpdir(), 'pitter-window-checks-'))
  app = await electron.launch({
    args: [path('../out/main.mjs'), '--lang=ko'],
    env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1' },
  })
  win = await app.firstWindow()
  await win.waitForSelector('.titlebar-left', { timeout: 30_000 })
  url = win.url()
  runtime = watchRuntime(win)
})

afterAll(async () => {
  await app?.close()
  rmSync(userData, { recursive: true, force: true })
  if (!judged.length) return
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
  const { version } = JSON.parse(readFileSync(path('../../../version.json'), 'utf8')) as { version: string }
  const target = { url, commit, appVersion: version }
  const finishedAt = new Date().toISOString()
  await writeBundle(BUNDLE, { version: 1, layer: 'L1', target, startedAt, finishedAt, views: judged }, findings)
})

async function open({ size, theme, steps }: (typeof views)[number]) {
  await win.setViewportSize(size)
  await win.evaluate(async (value) => {
    const { sessionToken } = (window as unknown as { pitter: { sessionToken: string } }).pitter
    const headers = { authorization: `Bearer ${sessionToken}`, 'content-type': 'application/json' }
    await fetch('/api/v1/settings', { method: 'PATCH', headers, body: JSON.stringify({ theme: value }) })
    localStorage.clear()
  }, theme)
  await win.reload()
  await win.locator('.room-start').waitFor()
  await win.evaluate(() => document.fonts.ready)
  for (const step of steps) await runStep(win.mainFrame(), step)
  // The status bar fills in two seconds after the start.
  await win.waitForTimeout(2500)
}

test.each(views.map((view) => [viewId(view), view] as const))('%s', async (id, view) => {
  const shot = `shots/${id}.png`
  const earlier = runtime().length
  try {
    await open(view)
    await win.screenshot({ path: `${BUNDLE}/${shot}`, animations: 'disabled' })
    expect(await win.evaluate(() => [innerWidth, innerHeight])).toEqual([view.size.width, view.size.height])
    const found = [...(await checkPage(win.mainFrame(), view.size)), ...runtime().slice(earlier)].map((finding) => ({
      ...finding,
      view: id,
      steps: ['Open the desktop app with an empty profile', ...view.steps.map(describeStep)],
      shots: [shot],
    }))
    findings.push(...found)
    judged.push({ ...view, result: { state: 'checked' }, shots: [shot] })
    expect(compareKnown(id, found, known), 'Fix new findings, or see docs/qa-engine.md').toEqual({
      fresh: [],
      gone: [],
    })
  } catch (error) {
    if (!judged.some((one) => viewId(one) === id))
      judged.push({ ...view, result: { state: 'failed', reason: String(error).slice(0, 1000) }, shots: [] })
    throw error
  }
})

// Tab starts over at the end of this window, which must not hide a part of it that really holds the focus.
test('reports a focus trap in the window', async () => {
  await open(views[0]!)
  await win.evaluate(() => {
    const [first, second] = document.querySelectorAll<HTMLElement>('.room-start button')
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key !== 'Tab' || !document.activeElement?.closest('.room-start')) return
        event.preventDefault()
        ;(document.activeElement === first ? second : first)?.focus()
      },
      true,
    )
  })
  expect((await checkFocusTrap(win.mainFrame())).map(({ rule }) => rule)).toEqual(['focus-trap'])
})
