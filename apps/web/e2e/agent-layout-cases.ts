import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'
import { registerQueueEditingTests } from './queue-editing-cases.js'
import { registerComposerLayoutTests } from './composer-layout-cases.js'
import { registerTranscriptNavigationTests } from './transcript-navigation-cases.js'

export function registerAgentLayoutTests() {
  // Measurements from the agent tab mockup (01-design-mockup section 4.2). Opens a sample session from the mock API.
  test('the agent tab matches the mockup measurements', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto('/?mock=1&lang=en')
    await page.getByRole('button', { name: 'Bots', exact: true }).click()
    // Sample session a1 is linked to the member Seoha.
    await page.locator('[data-member="m1"] button').first().click()
    await expect(page.locator('[data-item="tool"]')).toBeVisible()
    // The body and composer grow up to 1100. In a 1600 window they fill the middle left between the side panels.
    const c = (await page.locator('[data-composer]').boundingBox())!
    expect(c.width).toBe(878)
    const status = (await page.locator('footer').boundingBox())!
    expect(status.y - (c.y + c.height)).toBe(16)
    // Text sits 5px inside the composer so both line up.
    const answer = (await page.locator('[data-item="answer"]').first().boundingBox())!
    expect(answer.x - c.x).toBe(5)
    expect(answer.width).toBe(848)
    const style = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((el) => {
          const s = getComputedStyle(el)
          return { radius: s.borderRadius, padding: s.padding }
        })
    expect(await style('[data-item="user"] > .ch-by + div')).toEqual({ radius: '14px', padding: '0px' })
    expect(await style('[data-composer]')).toEqual({ radius: '14px', padding: '6px' })
    expect(c.height).toBe(96)
    const box = (await page.locator('[data-composer] textarea').boundingBox())!
    expect([box.x - c.x, box.y - c.y, box.height]).toEqual([7, 7, 48])
    const attach = (await page.locator('[data-composer] button').first().boundingBox())!
    expect([attach.x - c.x, attach.y - c.y, attach.width, attach.height]).toEqual([7, 57, 32, 32])
  })

  for (const width of [390, 1440]) {
    test(`chat tables and inline code keep the text size and spacing of Orca (${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/?mock=1&lang=ko&chat=work')
      await openMember(page, width)
      const table = page.locator('.md table').first()
      const cell = table.locator('td').first()
      await expect(cell).toHaveCSS('padding', '6px 8px')
      await expect(cell).toHaveCSS('line-height', '20px')
      expect(await cell.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(
        ((width === 390 ? 13 : 15) * 13) / 14,
        3,
      )
      const code = page.locator('.md li code').first()
      await expect(code).toHaveCSS('padding', '1px 4px')
      await expect(code).toHaveCSS('border-radius', '4px')
      await expect(code).toHaveCSS('line-height', width === 390 ? '11.7px' : '13.5px')
      await expect(code).toHaveCSS('border-top-width', '0px')
    })
  }

  test('wide tables and code scroll inside, and the chat does not shift sideways', async ({ page }) => {
    await page.goto('/?mock=1&lang=ko&chat=markdown')
    await page.getByRole('button', { name: '봇', exact: true }).click()
    await page.locator('[data-member="m1"] button').first().click()
    await expect(page.locator('.md strong')).toHaveText('서울(본사)')
    const size = (sel: string) =>
      page
        .locator(sel)
        .first()
        .evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }))
    const chat = await page.getByRole('log').evaluate((el) => {
      const p = el.parentElement!
      return { scroll: p.scrollWidth, client: p.clientWidth }
    })
    expect(chat.scroll).toBe(chat.client)
    const code = await size('.md pre')
    expect(code.scroll).toBeGreaterThan(code.client)
    const block = page.locator('.md-code').first()
    const pre = block.locator('pre')
    const original = await pre.textContent()
    await expect(pre.locator('[data-token="keyword"]').first()).toHaveText('const')
    await block.getByRole('button', { name: '줄바꿈 켜기' }).click()
    await expect(pre).toHaveCSS('white-space', 'pre-wrap')
    await expect(pre).toHaveCSS('line-height', '16px')
    const wrapped = await size('.md pre')
    expect(wrapped.scroll).toBe(wrapped.client)
    expect(await pre.textContent()).toBe(original)
    await block.getByRole('button', { name: '줄바꿈 끄기' }).press('Enter')
    await expect(pre).toHaveCSS('white-space', 'pre')
    expect(await size('.md pre')).toEqual(code)
  })

  test('tools collapse to one line, tables with long text fill the body width, and code uses a monospace font', async ({
    page,
  }) => {
    await page.goto('/?mock=1&lang=ko&chat=work')
    await page.getByRole('button', { name: '봇', exact: true }).click()
    await page.locator('[data-member="m1"] button').first().click()
    const run = page.locator('[data-item="tool-run"]')
    await expect(run).toHaveCount(1)
    await expect(run).toContainText('도구 3개 사용')
    await expect(run).toContainText('1개 실패')
    await expect(page.getByText('gh run list --limit 5')).toHaveCount(0)
    await run.getByRole('button').first().click()
    await expect(run.locator('[data-item="tool"]')).toHaveCount(3)
    await run.getByRole('button', { name: /gh run list/ }).click()
    await expect(run.getByText('Bash 결과')).toBeVisible()

    const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
    // The 46px on the left is the place for the sender's avatar.
    expect((await box('.md-table')).width).toBe((await box('[data-item="answer"]')).width - 46)
    expect(await page.locator('.md-table').evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0)
    const font = await page
      .locator('.md pre code')
      .first()
      .evaluate((e) => getComputedStyle(e).fontFamily)
    expect(font).toContain('SF Mono')
  })

  for (const width of [390, 820, 1440])
    test(`answers a question (${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/?mock=1&lang=ko&chat=questions')
      await openMember(page, width)
      const card = page.locator('[data-item="question"]')
      await expect(card).toHaveCount(3)
      await expect(card.nth(0)).toContainText('응답함: 맥 미니')
      if (width === 390)
        for (const o of await card.locator('.question-option').all())
          expect((await o.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      const log = await page
        .getByRole('log')
        .evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)
      expect(log).toBe(0)
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/q-${width}.png` })

      await card.nth(1).getByText('지금 배포', { exact: true }).click()
      // Choosing an option never answers by itself.
      await card.nth(1).getByRole('button', { name: '답 보내기', exact: true }).click()
      await expect(card.nth(1)).toContainText('응답함: 지금 배포')
      const next = card.nth(2).getByRole('button', { name: '다음', exact: true })
      await expect(next).toBeDisabled()
      await card.nth(2).getByText('화면 시험').click()
      await next.click()
      const send = card.nth(2).getByRole('button', { name: '답 보내기' })
      await expect(send).toBeDisabled()
      await card.nth(2).getByLabel('직접 쓰기').fill('Winter')
      await send.click()
      await expect(card.nth(2)).toContainText('응답함: Winter')
    })

  registerQueueEditingTests()
  registerComposerLayoutTests()
  registerTranscriptNavigationTests()
}
