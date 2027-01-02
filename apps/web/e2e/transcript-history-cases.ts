import { expect, test, type Page } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerTranscriptHistoryTests() {
  test('joins earlier messages and keeps the position of repeated questions and the latest answer', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'IntersectionObserver', { value: undefined })
    })
    await page.goto('/?mock=1&lang=en&chat=paged')
    await openMember(page, 1440)
    const view = page.getByRole('log').locator('..')
    const first = page.locator('[data-prompt-id=u900]')
    await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
    await view.evaluate((el) => el.scrollTo(0, 0))
    await expect(first).toBeInViewport()
    const y = (await first.boundingBox())!.y
    const load = page.getByRole('button', { name: 'Load earlier messages' })
    await load.click()
    await expect(page.locator('[data-tick="199"]')).toHaveCount(1)
    await expect(first).toBeInViewport()
    await expect.poll(async () => Math.abs((await first.boundingBox())!.y - y)).toBeLessThanOrEqual(1)
    await view.evaluate((el) => el.scrollTo(0, 0))
    await expect(page.locator('[data-prompt-id=u800]')).toBeInViewport()
    await page.getByRole('button', { name: 'Jump to latest' }).click()
    await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
  })

  test('keeps reading earlier history until short pages fill the window', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1100 })
    await page.goto('/?mock=1&lang=en&chat=shortPages')
    await openMember(page, 1440)
    await expect(page.locator('[data-prompt-id=u0]')).toBeInViewport()
    await expect(page.locator('[data-prompt-id=u3]')).toBeInViewport()
    await expect(page.locator('.history-load')).toHaveCount(0)
  })

  registerAutoLoadTest()
  registerLateFormatTests()

  test('tells interruption from failure and rereads truncated tool output only on request', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=outputs')
    await openMember(page, 1440)
    const run = page.locator('[data-item=tool-run]')
    await expect(run).toContainText('1 interrupted')
    await expect(run).toContainText('1 failed')
    await run.getByRole('button').click()
    await expect(run.locator('[data-item=tool][data-state=interrupted]')).toHaveCount(1)
    await run.getByRole('button', { name: /report.txt/ }).click()
    await expect(run.locator('[data-tool-output]')).toHaveText('Ready…')
    await run.getByRole('button', { name: 'Show full output' }).click()
    await expect(run.locator('[data-tool-output]')).toHaveText(/^Ready[a]+END$/)
    await expect(run.getByRole('button', { name: 'Show full output' })).toHaveCount(0)
  })

  test('shows attached images in the chat and enlarges them', async ({ page }) => {
    await page.goto('/?mock=1&lang=ko&chat=images')
    await openMember(page, 1440)
    const open = page.getByRole('button', { name: 'design.png 크게 보기' })
    const box = (await open.boundingBox())!
    expect(box.height).toBe(200)
    // Deleted images and files that are not images keep their names.
    await expect(page.locator('[data-attached]')).toHaveText(['deleted.png · 그림을 불러올 수 없어요', 'notes.pdf'])
    if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/images.png` })
    await open.click()
    await expect(page.getByRole('dialog', { name: 'design.png' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).toHaveCount(0)
  })
}

function registerAutoLoadTest() {
  test('loads earlier messages only once when within 600px of the top of the list', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=paged')
    await openMember(page, 1440)
    await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
    const view = page.getByRole('log').locator('..')
    await view.evaluate((el) => el.scrollTo(0, 900))
    await expect(page.locator('[data-prompt-id=u906]')).toBeInViewport()
    const y = async (id: number) => (await page.locator(`[data-prompt-id=u${id}]`).boundingBox())!.y
    const pitch = (await y(907)) - (await y(906))
    await expect(page.locator('[data-tick="99"]')).toHaveCount(1)
    await view.evaluate((el) => el.scrollTo(0, 500))
    await expect(page.locator('[data-tick="199"]')).toHaveCount(1)
    await expect(page.locator('[data-prompt-id=u903]')).toBeInViewport()
    await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBe(500 + 100 * pitch)
  })
}

/** Holds back the code that formats answers, which can arrive at any moment after a chat opens. */
async function holdFormatting(page: Page) {
  let release!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/src/agent/Markdown.tsx*', async (route) => {
    const response = await route.fetch()
    await released
    await route.fulfill({ response })
  })
  return release
}

function registerLateFormatTests() {
  test('a scroll up without input stays when the answers were formatted just before it', async ({ page }) => {
    const release = await holdFormatting(page)
    await page.goto('/?mock=1&lang=en&chat=paged')
    await openMember(page, 1440)
    await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
    const view = page.getByRole('log').locator('..')
    await expect(view.locator('.md[aria-busy]')).not.toHaveCount(0)
    const scrolled = view.evaluate(
      (el) =>
        new Promise<number>((resolve) => {
          const formatted = () => {
            if (el.querySelector('.md[aria-busy]')) return
            observer.disconnect()
            el.scrollTo(0, 900)
            setTimeout(() => resolve(el.scrollTop), 300)
          }
          const observer = new MutationObserver(formatted)
          observer.observe(el, { subtree: true, childList: true })
        }),
    )
    release()
    expect(await scrolled).toBe(900)
  })

  test('stays at the end when an answer is formatted right after jumping to it', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 540 })
    const release = await holdFormatting(page)
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await openMember(page, 1440)
    const view = page.getByRole('log').locator('..')
    await expect.poll(() => view.evaluate((el) => el.scrollTop)).toBeGreaterThan(48)
    await view.evaluate((el) => (el.scrollTop = 0))
    await page.getByRole('button', { name: 'Jump to latest' }).click()
    release()
    await expect(view.locator('.md-code .ui-hint')).not.toHaveCount(0)
    await expect
      .poll(() => view.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop))
      .toBeLessThanOrEqual(1)
  })
}
