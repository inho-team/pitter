import { pickValue, select, showUsage } from './pick.js'
import { expect, test } from '@playwright/test'

for (const width of [820, 1440])
  test(`linked AI cards have matching heights and bar positions (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/?mock=1&lang=ko')
    await showUsage(page, 'ko')
    await page.getByRole('button', { name: /^Claude Code · / }).click()
    await page.setViewportSize({ width, height: 1000 })
    const cards = page.locator('.usage-card:has(> .usage-slots)')
    await expect(cards).toHaveCount(6)
    const mini = page.getByRole('region', { name: 'Mac mini' })
    const windows = page.getByRole('region', { name: 'Windows PC' })
    await expect(mini).toContainText('사용량을 확인하려면 다시 로그인해 주세요.')
    await expect(mini).not.toContainText(/401|Unauthorized/)
    await expect(windows).toContainText('46%')
    await expect(windows).not.toContainText('23%')
    if (process.env.PITTER_E2E_SHOTS) {
      await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/usage-${width}.png` })
    }
    const at = await cards.evaluateAll((list) =>
      list.map((c) => {
        const box = c.getBoundingClientRect()
        const bars = [...c.querySelectorAll('.usage-slots > *')].map((b) => b.getBoundingClientRect())
        const label = (i: number) => c.querySelectorAll('.usage-slots > *')[i]!.textContent!
        return {
          height: Math.round(box.height),
          left: Math.round(bars[0]!.x - box.x),
          top: Math.round(bars[0]!.y - box.y),
          first: label(0),
          second: label(1),
        }
      }),
    )
    // Heights stay equal even when a narrow pane stacks the two limits.
    await page.addStyleTag({ content: '.usage-card:has(> .usage-slots) { width: 300px }' })
    const narrow = await cards.evaluateAll((list) => list.map((c) => Math.round(c.getBoundingClientRect().height)))
    expect(new Set(narrow).size).toBe(1)
    expect(narrow[0]).toBeGreaterThan(at[0]!.height)

    for (const c of at) expect(c).toMatchObject({ height: at[0]!.height, left: at[0]!.left, top: at[0]!.top })
    for (const card of [...at.slice(0, 3), at[5]!]) {
      expect(card.first).toMatch(/^주간 한도/)
      expect(card.second).toMatch(/^5시간 한도/)
    }
    expect(at[3]!.first).toMatch(/^주간 한도/)
    expect(at[3]!.second).toBe('')
    expect(at[4]!.first).toBe('사용량 정보 없음')
    expect(at[4]!.second).toBe('')
  })

test('picks a device and period in usage and cost, and manages records per provider', async ({ page }) => {
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const d = page.getByRole('dialog', { name: '설정' })
  await d.locator('nav').getByRole('button', { name: '사용량과 비용', exact: true }).click()
  const provider = select(d, 'AI 공급자')
  const days = d.locator('.history-bars span')
  await expect(days).toHaveCount(30)
  await expect(d.getByText(/일부 모델이나 공급자/)).toBeVisible()
  await pickValue(select(d, '조회 기간'), '7d')
  await expect(days).toHaveCount(7)
  await pickValue(provider, 'claude')
  const total = d.locator('[data-setting=historyTokens] dd').first()
  const before = await total.innerText()
  await d.getByText('기록 설정', { exact: true }).click()
  await pickValue(select(d, '집계 범위'), 'all')
  await expect(total).not.toHaveText(before)
  await expect(d.getByText('캐시 재사용률')).toBeVisible()
  await pickValue(select(d, '세부 내역'), 'recent')
  const table = d.locator('.history-table')
  await expect(table.locator(':scope > div')).toHaveCount(7)
  await expect(table).toContainText('Claude Sonnet')
  await table.scrollIntoViewIfNeeded()
  await d.screenshot({ path: 'test-results/settings-ko-historyDetail.png' })
  await pickValue(select(d, '세부 내역'), 'projects')
  await expect(table).toContainText('Demo')
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        write: async (items: ClipboardItem[]) => {
          const blob = await items[0]!.getType('image/png')
          document.body.dataset.png = String(blob.size)
        },
      },
    }),
  )
  await d.getByRole('button', { name: '공유 카드 미리보기' }).click()
  await d.getByRole('button', { name: '이미지 복사', exact: true }).click()
  await expect(d.getByText('이미지를 복사했어요.')).toBeVisible()
  expect(await page.evaluate(() => Number(document.body.dataset.png))).toBeGreaterThan(1000)
  await d.locator('.history-preview').evaluate((e) => e.scrollIntoView({ block: 'center' }))
  await d.screenshot({ path: 'test-results/settings-ko-historyCard.png' })
  await pickValue(provider, 'muse')
  const track = d.getByRole('checkbox', { name: 'Muse 사용량 기록' })
  await expect(track).not.toBeChecked()
  page.once('dialog', (dialog) => dialog.dismiss())
  await track.click()
  await expect(track).not.toBeChecked()
  page.once('dialog', (dialog) => dialog.accept())
  await track.check()
  await expect(d.getByText('Muse는 비용 정보를 제공하지 않아요.')).toBeVisible()
  await expect(d.locator('[data-setting=historyTokens]')).not.toContainText('$0.00')
  await d.getByText('기록 다시 집계', { exact: true }).click()
  await pickValue(select(d, '조회 기간'), '90d')
  await expect(days).toHaveCount(90)
  // Another device starts the page over, with its options closed.
  await pickValue(select(d, '대상 기기'), 'mini')
  await d.getByText('기록 설정', { exact: true }).click()
  await expect(track).not.toBeChecked()
  await pickValue(select(d, '대상 기기'), 'mac')
  await d.getByText('기록 설정', { exact: true }).click()
  await expect(track).toBeChecked()
  page.once('dialog', (dialog) => dialog.accept())
  await track.uncheck()
  await expect(track).not.toBeChecked()
})
