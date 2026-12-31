import { expect, test as baseTest, type Page } from '@playwright/test'
import { scenarios } from '../src/demo/scenarios.js'

type Scenario = (typeof scenarios)[number]
type Viewport = Scenario['viewport']
const sizes = { desktop: [1440, 900], mobile: [390, 844] }
const base = new URL(process.env.PITTER_DEMO_URL!)
const frame = (page: Page) => page.getByTestId('demo-frame').contentFrame()

// Keep these checks active for navigation, reloads and interactions, including requests from child frames.
const test = baseTest.extend({
  page: async ({ context, page }, runTest) => {
    const problems: string[] = []
    page.on('popup', () => problems.push('Unexpected popup'))
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text())
    })
    context.on('serviceworker', () => problems.push('Unexpected service worker'))
    await context.routeWebSocket('**/*', (socket) => {
      problems.push('Unexpected WebSocket')
      return socket.close()
    })
    await context.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (
        url.origin !== base.origin ||
        !url.pathname.startsWith(base.pathname) ||
        /\/(api|cli)(\/|$)/i.test(decodeURIComponent(url.pathname))
      ) {
        problems.push(request.method() + ' ' + url.origin + url.pathname)
        return route.abort()
      }
      return route.continue()
    })
    await runTest(page)
    expect(problems).toEqual([])
  },
})

for (const lang of ['ko', 'en']) {
  test(`pending activity shows a recent time and project in ${lang}`, async ({ page }) => {
    await page.goto(`?demo=1&scenario=reject&viewport=desktop&lang=${lang}&theme=dark&skin=pitter`)
    const app = frame(page)
    await app.getByRole('button', { name: lang === 'ko' ? '활동' : 'Activity', exact: true }).click()
    const row = app.locator('.activity-panel button').filter({
      hasText: lang === 'ko' ? '업로드 검사 오류 수정' : 'Fix flaky upload test',
    })
    await expect(row.locator('time')).toHaveText(lang === 'ko' ? '방금' : 'now')
    await expect(row.locator('small')).toContainText(lang === 'ko' ? '프로젝트 st' : 'Project st')
  })
}

function byKey(key: string) {
  const item = scenarios.find((scenario) => scenario.key === key)
  if (!item) throw new Error('Missing demo scenario: ' + key)
  return item
}

async function open(page: Page, scenario: Scenario, viewport: Viewport = 'desktop') {
  const url = new URL(base)
  url.search = new URLSearchParams({
    demo: '1',
    scenario: scenario.key,
    viewport,
    lang: 'en',
    theme: 'light',
    skin: 'pitter',
  }).toString()
  const response = await page.goto(url.href)
  expect(response?.ok()).toBe(true)
  await ready(page, scenario, viewport)
}

async function ready(page: Page, scenario: Scenario, viewport: Viewport) {
  await expect(page.getByTestId('demo-shell')).toHaveAttribute('data-scenario', scenario.key)
  const iframe = page.getByTestId('demo-frame')
  await expect(iframe).toBeVisible()
  const root = frame(page).locator('html')
  await expect(page).toHaveURL(
    (url) =>
      url.origin === base.origin &&
      url.pathname === base.pathname &&
      url.searchParams.get('scenario') === scenario.key &&
      url.searchParams.get('viewport') === viewport,
  )
  const params = new URL(page.url()).searchParams
  const display = { lang: params.get('lang'), theme: params.get('theme'), skin: params.get('skin') }
  const query = { ...scenario.query, mock: '1', demoFrame: '1', scenario: scenario.key, ...display }
  // The application consumes session and chat parameters with replaceState after boot.
  await expect
    .poll(() =>
      iframe.evaluate((el) => {
        const url = new URL((el as HTMLIFrameElement).src)
        return {
          origin: url.origin,
          path: url.pathname,
          query: Object.fromEntries(url.searchParams),
          device: url.searchParams.get('device'),
        }
      }),
    )
    .toMatchObject({
      origin: base.origin,
      path: new URL('frame.html', base).pathname,
      query,
      device: viewport === 'mobile' ? '1' : null,
    })
  await expect
    .poll(() => root.evaluate(() => Object.fromEntries(new URLSearchParams(location.search))))
    .toMatchObject({ scenario: scenario.key, ...display })
  const app = frame(page)
  for (const [document, frameSource] of [
    [page, "'self'"],
    [app, "'none'"],
  ] as const) {
    const meta = document.locator('meta[http-equiv="Content-Security-Policy" i]')
    const policy = await meta.getAttribute('content')
    const directives = policy?.split(';').map((part) => part.trim().replace(/\s+/g, ' '))
    expect(directives).toEqual(
      expect.arrayContaining(["connect-src 'none'", "worker-src 'none'", 'frame-src ' + frameSource]),
    )
  }
  if (scenario.key === 'offline') await expect(app.locator('[data-offline]')).toBeVisible()
  else if (scenario.key === 'onboarding') await expect(app.locator('.kr input').first()).toBeVisible()
  else {
    await expect(app.locator(viewport === 'desktop' ? '.kr.ch-mode' : '.kr[data-layout="mobile"]')).toBeVisible()
    await expect(root).toHaveAttribute('data-skin', display.skin!)
    await expect.poll(() => root.evaluate((html) => html.classList.contains('light'))).toBe(display.theme === 'light')
    if (scenario.query.session) await expect(app.locator('[data-agent-pane]').first()).toBeVisible()
  }
  await expect(root).toHaveAttribute('lang', display.lang!)
  await expect.poll(() => root.evaluate(() => [innerWidth, innerHeight])).toEqual(sizes[viewport])
  expect(await root.evaluate((html) => html.scrollWidth)).toBeLessThanOrEqual(sizes[viewport][0]!)
  expect(await page.evaluate(() => 'pitter' in window)).toBe(false)
  expect(await root.evaluate(() => 'pitter' in window)).toBe(false)
}

for (const scenario of scenarios) {
  for (const viewport of ['desktop', 'mobile'] as const) {
    test(`demo: ${scenario.key} on ${viewport}`, async ({ page }) => {
      await open(page, scenario, viewport)
    })
  }
}

test('a delegated review expands to show the result', async ({ page }) => {
  await open(page, byKey('subagent'))
  const tool = frame(page).locator('[data-item="tool"]')
  await tool.getByText(/Harin/).click()
  await expect(tool.locator('[data-tool-output]')).toContainText('All 120 links open.')
})

test('sending a queued attachment keeps it in the conversation', async ({ page }) => {
  await open(page, byKey('queue'))
  const app = frame(page)
  const row = app.locator('[data-queued="m2"]')
  await row.hover()
  await row.getByRole('button', { name: 'Send now' }).click()
  await expect(row).toHaveCount(0)
  await expect(app.locator('[data-queued]')).toHaveCount(2)
  const message = app.locator('[data-item="user"]').filter({ hasText: 'Check if the table fits on a phone.' })
  await expect(message).toContainText('design.png')
})

test('the sample change links to a public Pitter review', async ({ page }) => {
  await open(page, byKey('changes'))
  await expect(
    frame(page)
      .getByText(/github.com\/inho-team\/pitter\/pull\/792/)
      .first(),
  ).toBeVisible()
})

test('search the catalog, step between scenarios and collapse the controls', async ({ page }) => {
  const target = byKey('queue')
  const next = scenarios[(scenarios.indexOf(target) + 1) % scenarios.length]!
  await open(page, byKey('tour'))
  await expect(page.locator('.demo-brand')).toContainText('sample data')
  await expect(page.locator('.demo-meta')).toContainText(/\b[0-9a-f]{7,40}\b/i)
  await expect(page.locator('.demo-meta time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T/)
  await page.getByTestId('demo-picker').press('Enter')
  const search = page.getByTestId('demo-search')
  await expect(search).toBeFocused()
  await search.fill(target.title.en)
  await expect(page.locator('button[data-scenario-key]')).toHaveCount(1)
  await page.locator(`button[data-scenario-key="${target.key}"]`).click()
  await ready(page, target, target.viewport)
  await page.getByTestId('demo-next').click()
  await ready(page, next, next.viewport)
  await page.getByTestId('demo-prev').click()
  await ready(page, target, target.viewport)
  const collapse = page.getByTestId('demo-collapse')
  await collapse.click()
  await expect(page.getByTestId('demo-picker')).toBeHidden()
  await expect(page.getByTestId('demo-frame')).toBeVisible()
  await collapse.click()
  await expect(page.getByTestId('demo-picker')).toBeVisible()
})

test('switch display settings, copy the deep link and restore it', async ({ page, context }) => {
  const item = byKey('approval')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base.origin })
  await open(page, item)
  await page.getByTestId('demo-mobile').click()
  await ready(page, item, 'mobile')
  await page.getByTestId('demo-theme').click()
  await ready(page, item, 'mobile')
  await page.getByTestId('demo-skin').selectOption('navy')
  await ready(page, item, 'mobile')
  await page.getByTestId('demo-lang').selectOption('ko')
  await expect(page.getByTestId('demo-picker')).toContainText(item.title.ko)
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('theme') === 'dark' &&
      url.searchParams.get('skin') === 'navy' &&
      url.searchParams.get('lang') === 'ko',
  )
  await ready(page, item, 'mobile')
  await page.getByTestId('demo-copy').click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(page.url())
  await page.reload()
  await ready(page, item, 'mobile')
  await page.getByTestId('demo-desktop').click()
  await ready(page, item, 'desktop')
})

for (const viewport of ['desktop', 'mobile'] as const) {
  test(`approve the video caption and reset on reload (${viewport})`, async ({ page }) => {
    const tour = byKey('tour')
    await open(page, tour, viewport)
    const guide = page.locator('.tour-guide')
    await expect(guide.locator('summary')).toContainText('I’m Seoha')
    await guide.locator('summary').click()
    await expect(guide.locator('p')).toHaveCount(5)
    await expect(guide.getByText(/I’m Jian/)).toBeVisible()
    await guide.locator('summary').click()
    await expect(guide.locator('li svg')).toHaveCount(1)
    const app = frame(page)
    const approve = app.getByRole('button', { name: 'Approve draft', exact: true })
    await expect(page.locator('.demo-tour').getByRole('status')).toContainText('1 / 2')
    await approve.click()
    await expect(app.getByRole('log')).toContainText('Saved your video caption as a draft.')
    await expect(approve).toBeHidden()
    await expect(page.locator('.demo-tour').getByRole('status')).toContainText('2 / 2')
    await expect(guide.locator('li svg')).toHaveCount(2)
    await page.reload()
    await ready(page, tour, viewport)
    await expect(approve).toBeVisible()
    await expect(page.locator('.demo-tour').getByRole('status')).toContainText('1 / 2')
  })
}

test('answer both questions in the sample conversation', async ({ page }) => {
  await open(page, byKey('questions'))
  const app = frame(page)
  const card = app.locator('.question-surface')
  await card.getByText('New users', { exact: true }).click()
  await card.getByRole('button', { name: 'Next', exact: true }).click()
  await card.getByText('Checklist', { exact: true }).click()
  await card.getByRole('button', { name: 'Send answer' }).click()
  await expect(app.getByRole('log')).toContainText('Open a new chat.')
  await expect(app.getByRole('log')).toContainText('Describe what you need and who it’s for.')
  await expect(app.getByRole('log')).toContainText('Try sending “Write a welcome note for a new teammate.”')
})

test('retry replaces the usage limit and stays resolved', async ({ page }) => {
  await open(page, byKey('usage-limit'))
  const app = frame(page)
  const retry = app.getByRole('button', { name: 'Try again now' })
  await retry.click()
  await expect(app.getByRole('log')).toContainText('All 120 links opened on the second check.')
  await expect(retry).toHaveCount(0)
})

test('retry from the offline screen without contacting a server', async ({ page }) => {
  await open(page, byKey('offline'), 'mobile')
  const app = frame(page)
  await app.locator('[data-offline] button').click()
  await expect(app.locator('.kr[data-layout="mobile"]')).toBeVisible()
})

test('keep browser storage out of the shell and the sample app', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('demo-probe', 'existing')
    sessionStorage.setItem('demo-probe', 'existing')
  })
  const url = new URL(base)
  url.search = '?demoFrame=1&mock=0&scenario=tour&viewport=desktop&lang=en'
  await page.goto(url.href)
  await ready(page, byKey('tour'), 'desktop')
  for (const document of [page, frame(page)]) {
    expect(
      await document
        .locator('html')
        .evaluate(() => [localStorage.getItem('demo-probe'), sessionStorage.getItem('demo-probe')]),
    ).toEqual([null, null])
  }
})

test('the Korean tour opens in navy, offers developer controls and advances after a decision', async ({ page }) => {
  await page.goto(base.href + '?demo=1&lang=ko')
  await expect(page.locator('html')).toHaveAttribute('data-skin', 'navy')
  const app = frame(page)
  await expect(app.locator('html')).toHaveClass(/tour-focus/)
  await expect(page.locator('.demo-brand')).toContainText('로그인 없이')
  await expect(page.locator('.tour-guide summary')).toContainText('서하예요')
  await page.getByRole('button', { name: '개발자 화면 보기' }).click()
  await expect(app.locator('html')).not.toHaveClass(/tour-focus/)
  await page.getByRole('button', { name: '대화만 보기' }).click()
  await app.getByRole('button', { name: '초안 승인', exact: true }).click()
  await expect(page.locator('.demo-tour').getByRole('status')).toContainText('초안을 저장했어요')
  await page.locator('.tour-next').click()
  await expect(page.getByTestId('demo-shell')).toHaveAttribute('data-scenario', 'questions')
})

test('the developer approval still edits both guides', async ({ page }) => {
  await open(page, byKey('approval'))
  const app = frame(page)
  await app.getByRole('button', { name: 'Approve edits', exact: true }).click()
  await expect(app.getByRole('log')).toContainText('I added the steps for starting a chat to both guides.')
})

test.describe('phone tour', () => {
  test.use({ hasTouch: true, isMobile: true })
  for (const width of [320, 390, 430]) {
    test('keeps the approval and questions readable at ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 844 })
      await page.goto(base.href + '?demo=1&lang=en')
      const shell = page.getByTestId('demo-frame')
      const app = frame(page)
      const approve = app.getByRole('button', { name: 'Approve draft', exact: true })
      await expect(approve).toBeVisible()
      await expect.poll(async () => Math.round((await shell.boundingBox())!.width)).toBeGreaterThanOrEqual(width - 2)
      const toggle = page.getByTestId('demo-collapse')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(approve).toBeInViewport()
      expect((await approve.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await approve.tap()
      await expect(page.locator('.tour-next')).toBeVisible()
      await toggle.tap()
      await expect(page.getByTestId('demo-picker')).toBeVisible()
      await expect.poll(async () => Math.round((await shell.boundingBox())!.width)).toBeGreaterThanOrEqual(width - 2)
      await toggle.tap()
      await expect(page.locator('.demo-tour')).toContainText('2 / 2')
      await page.locator('.tour-next').tap()
      const card = app.locator('.question-surface')
      await expect(card).toBeVisible()
      await expect(app.locator('[data-composer]')).toBeHidden()
      await expect(app.locator('[data-mobile-tab]')).toBeHidden()
      await card.locator('.question-heading [aria-expanded=true]').tap()
      await expect(app.locator('[data-composer]')).toBeVisible()
      await card.locator('.question-heading [aria-expanded=false]').tap()
      await card.getByText('New users', { exact: true }).tap()
      await card.getByRole('button', { name: 'Next', exact: true }).tap()
      await card.getByText('Checklist', { exact: true }).tap()
      await card.getByRole('button', { name: 'Send answer' }).tap()
      await expect(app.locator('[data-composer]')).toBeVisible()
      await expect(app.getByRole('log')).toContainText('Open a new chat.')
      expect(await page.locator('.demo-shell').evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(width)
    })
  }
})

test('announces the phone and desktop views when stepping between scenarios', async ({ page }) => {
  await open(page, byKey('tour'))
  await page.getByTestId('demo-next').click()
  await expect(page.locator('.demo-meta')).toContainText('Showing this scenario on a phone.')
  await page.getByTestId('demo-prev').click()
  await expect(page.locator('.demo-meta')).toContainText('Showing this scenario on a computer.')
})

test('phone tour keeps the Korean approval visible on a short screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await page.goto(base.href + '?demo=1&lang=ko')
  const approve = frame(page).getByRole('button', { name: '초안 승인', exact: true })
  await expect(approve).toBeInViewport({ ratio: 1 })
  await approve.click()
  await page.locator('.tour-next').click()
  await expect(frame(page).locator('.question-surface')).toBeVisible()
  await expect(page.locator('.demo-meta')).toContainText('휴대폰 화면')
})
