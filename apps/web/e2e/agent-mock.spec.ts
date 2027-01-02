import { registerMarkdownKeys } from './markdown-key-cases.js'
import { registerChatShortcuts } from './chat-shortcut-cases.js'
import { registerAgentLayoutTests } from './agent-layout-cases.js'
import { registerAgentComposerTests } from './agent-composer-cases.js'
import { registerAgentInteractionsTests } from './agent-interactions-cases.js'

import { test, expect } from '@playwright/test'
import { openMember } from './open-member.js'
registerAgentLayoutTests()
registerAgentComposerTests()
registerAgentInteractionsTests()
registerChatShortcuts()
registerMarkdownKeys()

test('답변별 활동을 펼치고 변경 파일과 PR을 독립적으로 숨기고 복원한다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=ko&chat=activity')
  await openMember(page, 1440)
  const card = page.locator('.turn-summary')
  await card.getByRole('button', { name: /^1개 파일/ }).click()
  const [changes, opened] = await card
    .locator('section')
    .evaluateAll((all) => all.map((el) => el.getBoundingClientRect()))
  expect([opened!.left, opened!.width]).toEqual([changes!.left, changes!.width])
  expect(opened!.top).toBeGreaterThanOrEqual(changes!.bottom)
  await expect(card.locator('summary')).toContainText('+1 −1')
  await card.locator('summary').click()
  await expect(card.locator('pre')).toContainText('+after')
  await expect(card.getByRole('link')).toHaveAttribute('href', 'https://github.com/example/pitter/pull/42')
  await card.screenshot({ path: 'test-results/settings-ko-turnActivity.png' })
  await card.getByRole('button', { name: '변경 파일 요약 숨기기' }).click()
  await expect(card.locator('.turn-files')).toHaveCount(0)
  await card.getByRole('button', { name: 'PR 및 MR 요약 숨기기' }).click()
  await expect(card).toHaveCount(0)
  await page.getByRole('button', { name: '설정', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '설정' })
  await dialog.getByRole('button', { name: '채팅', exact: true }).click()
  await dialog.getByLabel('답변 아래에 변경 파일과 줄 수 표시').check()
  await dialog.getByLabel('새로 만든 GitHub PR과 GitLab MR 표시').check()
  await page.keyboard.press('Escape')
  await expect(card.locator('.turn-files')).toBeVisible()
  await expect(card.getByRole('link')).toBeVisible()
})

test('일반 대화의 사본을 새 터미널 탭에서 연다', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&device=1&lang=ko&soloChat')
  await page.getByRole('button', { name: '스페이스' }).click()
  await page.getByRole('button', { name: /zsh · st/ }).click()
  await page.getByRole('button', { name: '뒤로', exact: true }).click()
  await page
    .locator('[data-kind=host]')
    .getByRole('button', { name: /Summarize the 0.3.1/ })
    .click()
  const fork = page.getByRole('button', { name: '터미널에서 사본 열기' })
  await expect(fork).toBeVisible()
  await page.screenshot({ path: 'test-results/settings-ko-terminalFork.png' })
  await fork.click()
  await expect(page.locator('[data-shortcut-keys]:visible')).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(3)
})

test('jumps across a history gap, keeps the gap in place when filling it and returns to the live tail', async ({
  page,
}) => {
  await page.goto('/?mock=1&lang=en&chat=paged')
  await openMember(page, 1440)
  await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
  await page.getByRole('button', { name: 'Jump to the beginning' }).click()
  await expect(page.locator('[data-prompt-id=u0]')).toBeInViewport()
  await expect(page.locator('[data-tick="114"]')).toHaveCount(1)
  await page.locator('[data-tick="0"]').hover()
  await page.getByRole('button', { name: 'Search your messages' }).click()
  const search = page.getByRole('combobox', { name: 'Filter your messages' })
  await search.fill('Question 15')
  await search.press('Enter')
  await expect(page.locator('[data-prompt-id=u14]')).toBeInViewport()
  const gap = page.getByRole('button', { name: 'Messages skipped · Load more' })
  await expect(gap).toBeInViewport()
  const top = (await gap.boundingBox())!.y
  await gap.click()
  await expect(page.locator('[data-tick="214"]')).toHaveCount(1)
  await expect.poll(async () => Math.abs((await gap.boundingBox())!.y - top)).toBeLessThanOrEqual(1)
  await page.getByRole('button', { name: 'Jump to latest' }).click()
  await expect(page.locator('[data-prompt-id=u999]')).toBeInViewport()
})
