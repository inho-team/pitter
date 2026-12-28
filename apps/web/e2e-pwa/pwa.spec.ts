import { expect, test, type Page } from '@playwright/test'

/** Waits until the service worker controls this page (the first visit is uncontrolled, so it reloads once). */
async function controlled(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready)
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload()
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true)
}

test('installable shell', async ({ page, request }) => {
  const m = await (await request.get('/manifest.webmanifest')).json()
  expect(m.display).toBe('standalone')
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.goto('/?lang=en')
  await controlled(page)
})

test('only replacing an existing worker prompts for a reload', async ({ page }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.goto('/?lang=en')
  await controlled(page)
  const notice = page.locator('.pwa-reload')
  await expect(notice).toHaveCount(0)
  await page.evaluate(async () => {
    const changed = new Promise<void>((resolve) => {
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
    })
    await navigator.serviceWorker.register('/sw.js?lang=ko', { scope: '/' })
    await changed
  })
  await expect(notice).toHaveCount(0)
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?lang=ko&revision=2', { scope: '/' })
  })
  await expect(notice).toContainText('A new version of Pitter is ready')
  await notice.getByRole('button', { name: 'Later' }).click()
  await expect(notice).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add this phone' })).toBeVisible()
})

test('unreachable shows offline screen, retry reaches pairing', async ({ page }) => {
  let down = true
  await page.route('**/api/**', (r) => (down ? r.abort() : r.fulfill({ status: 401, body: '{}' })))
  await page.goto('/?lang=en')
  await expect(page.getByText("Can't reach Pitter on the server computer")).toBeVisible()
  down = false
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('button', { name: 'Add this phone' })).toBeVisible()
})

test('offline reload serves cached shell and never caches api', async ({ page, context }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.goto('/?lang=en')
  await controlled(page)
  // Offline, only the app shell comes from the cache. If /api responses had been cached, the pairing screen would have appeared.
  await page.unroute('**/api/**')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText("Can't reach Pitter on the server computer")).toBeVisible()
  await context.setOffline(false)
})

test('only one cache remains', async ({ page }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.goto('/?lang=en')
  await controlled(page)
  const keys = await page.evaluate(() => caches.keys())
  expect(keys.filter((k) => /^(pitter|krill)-/.test(k))).toHaveLength(1)
})

test('Korean installation caches only shell scripts and works offline', async ({ page, context }) => {
  await page.route('**/api/**', (r) => r.fulfill({ status: 401, body: '{}' }))
  await page.addInitScript(() => localStorage.setItem('pitter.lang', 'ko'))
  await page.goto('/')
  await controlled(page)
  const scripts = await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) => key.startsWith('pitter-'))!
    const files = await (await caches.open(name)).keys()
    return files.map((req) => new URL(req.url).pathname).filter((path) => path.endsWith('.js'))
  })
  expect(scripts.filter((path) => /\/(en|ko)-/.test(path))).toEqual([expect.stringMatching(/\/ko-/)])
  const shell = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll('script[src],link[rel="modulepreload"]'),
      (el) => el.getAttribute('src') ?? el.getAttribute('href'),
    ),
  )
  expect(scripts.filter((path) => !path.includes('/ko-')).sort()).toEqual(shell.sort())
  await page.unroute('**/api/**')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByText('서버 컴퓨터의 Pitter에 연결할 수 없어요')).toBeVisible()
})
