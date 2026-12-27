// Opt-in release check. The offline PR smoke job must never depend on the production site.
import assert from 'node:assert/strict'
import { chromium, webkit } from '@playwright/test'

const site = 'https://pitter.iknow.run'
const links = [
  { lang: 'ko', path: '/privacy', heading: 'Pitter 개인정보처리방침' },
  { lang: 'en', path: '/privacy#en', heading: 'Pitter Privacy Policy' },
]

for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    const home = await context.newPage()
    assert.equal((await home.goto(site))?.status(), 200, 'Homepage unavailable')
    for (const { lang, path, heading } of links) {
      const url = site + path
      assert.equal(await home.locator(`footer a[href="${path}"]`).count(), 1, `Missing footer link to ${path}`)
      // Start with a fresh page so the English fragment cannot reuse the Korean document.
      const page = await context.newPage()
      assert.equal((await page.goto(url))?.status(), 200, url)
      assert.equal(page.url(), url)
      const policy = page.locator(`article[lang="${lang}"]`)
      await policy.getByRole('heading', { level: 1, name: heading, exact: true }).waitFor({ state: 'visible' })
      assert.equal(await page.locator('article:visible').count(), 1)
      assert.ok(await policy.locator('section p:visible').count(), `Missing policy text in ${lang}`)
      await page.evaluate(() => document.fonts.ready.then(() => true))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${url}`)
      console.log(engine.name(), url, heading)
      await page.close()
    }
  } finally {
    await browser.close()
  }
}
