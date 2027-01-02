import { expect, test, type Locator, type Page } from '@playwright/test'
import { pick } from './pick.js'

/** Opens the message menu, searches for the ticket and links it. */
async function linkTicket(page: Page, line: Locator, key: string) {
  await line.hover()
  await line.getByRole('button', { name: 'More actions for this message' }).click()
  await page.getByRole('menuitem', { name: 'Link existing ticket' }).click()
  const dialog = page.getByRole('dialog', { name: 'Link existing ticket' })
  await dialog.getByLabel('Search').fill(key)
  await dialog.getByRole('button', { name: new RegExp(key) }).click()
  await expect(dialog).toBeHidden()
}

/** Opens the ticket list from the rail. */
async function showTickets(page: Page) {
  await page.getByRole('navigation', { name: 'App rail' }).getByRole('button', { name: 'Tickets' }).click()
  return page.locator('[data-region=left]')
}

const box = async (loc: import('@playwright/test').Locator) => (await loc.boundingBox())!

// 가짜 API로 티켓(시안 4.0.5·4.7·5.5·5.10절)을 확인한다.
test('tickets panel matches mockup and badge counts open tickets', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const panel = await showTickets(page)
  await expect(panel.getByRole('heading', { name: 'Tickets 7' })).toBeVisible()
  const heads = panel.locator('h3')
  await expect(heads).toHaveText(['In progress 3', 'To do 3', 'Review 1', 'Done 2'])
  const row = page.locator('[data-ticket="k40"]')
  await expect(row).toContainText('PIT-40')
  await expect(page.getByLabel('PIT-40 · Assignee').locator('option:checked')).toHaveText('서하')
  expect(Math.round((await box(page.getByRole('button', { name: 'New ticket' }))).width)).toBe(28)
})

test('kanban drag and drop moves a card and the panel follows', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const panel = await showTickets(page)
  await panel.getByRole('button', { name: 'Kanban board' }).click()
  const board = page.getByRole('region', { name: 'Kanban board' })
  const review = board.getByRole('group', { name: 'Review' })
  await expect(review.locator('[data-ticket]')).toHaveCount(1)
  await board.locator('[data-ticket="k41"]').dragTo(review)
  await expect(review.locator('[data-ticket]')).toHaveCount(2)
  await expect(board.getByRole('group', { name: 'Review' }).locator('[data-ticket="k41"]')).toBeVisible()
  await board.getByRole('button', { name: 'Needs you', exact: true }).click()
  // 가짜 데이터에서 Needs you인 담당은 도윤(PIT-44)뿐이다.
  await expect(board.locator('[data-ticket]')).toHaveCount(1)
  // The list beside the open board follows.
  await expect(panel.locator('h3')).toHaveText(['In progress 3', 'To do 2', 'Review 2', 'Done 2'])
})

test('create a ticket from the panel', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const panel = await showTickets(page)
  await panel.getByRole('button', { name: 'New ticket' }).click()
  const dlg = page.getByRole('dialog', { name: 'New ticket' })
  await dlg.getByLabel('Title').fill('Write B6 docs')
  await dlg.getByRole('combobox', { name: 'Tag' }).fill('Wiki')
  await page.keyboard.press('Escape')
  await pick(dlg.getByRole('button', { name: /Assignee$/ }), /^지안/)
  await dlg.getByRole('button', { name: 'Create ticket' }).click()
  await expect(dlg).toBeHidden()
  await expect(page.locator('[data-ticket="k47"]')).toContainText('PIT-47')
  await expect(panel.getByRole('heading', { name: 'Tickets 8' })).toBeVisible()
})

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('phone ticket actions fit and close without saving', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await page.getByRole('button', { name: 'Tickets', exact: true }).click()
    await page.locator('[data-ticket="k40"]').click()
    const dialog = page.getByRole('dialog', { name: 'PIT-40' })
    await expect(dialog).toBeVisible()
    const actions = dialog.locator('.phone-ticket button:visible')
    await expect(actions.first()).toBeVisible()
    expect(
      await actions.evaluateAll((nodes) =>
        nodes.filter((n) => n.getBoundingClientRect().height < 44).map((n) => n.textContent),
      ),
    ).toEqual([])
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(dialog).toBeHidden()
  })

  test('every control on the phone ticket list is easy to tap', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await page.getByRole('button', { name: 'Tickets', exact: true }).click()
    await expect(page.locator('[data-ticket]').first()).toBeVisible()
    const short = () =>
      page
        .locator('button:visible, select:visible')
        .evaluateAll((nodes) =>
          nodes
            .filter((n) => n.getBoundingClientRect().height < 44)
            .map((n) => `${n.textContent} ${n.getBoundingClientRect().height}px`),
        )
    expect.soft(await short()).toEqual([])
    // A conversation without tickets offers a button to create one.
    await page.getByLabel('This conversation').selectOption({ label: '@태오' })
    await expect(page.getByRole('button', { name: 'Create ticket' })).toBeVisible()
    expect.soft(await short()).toEqual([])
  })

  test('tickets screen, sheet and board', async ({ page }) => {
    await page.goto('/?mock=1&device=1&lang=en')
    await page.getByRole('button', { name: 'Tickets' }).click()
    await expect(page.getByRole('heading', { name: 'Tickets' })).toBeVisible()
    await expect(page.getByText('In progress · 3')).toBeVisible()
    await page.getByRole('button', { name: 'Unassigned' }).click()
    await expect(page.locator('[data-ticket]')).toHaveCount(2)
    await page.locator('[data-ticket="k41"]').click()
    const sheet = page.getByRole('dialog', { name: 'PIT-41' })
    await sheet.getByRole('button', { name: 'Done' }).click()
    await sheet.getByRole('button', { name: 'Save' }).click()
    await expect(sheet).toBeHidden()
    await expect(page.getByText('Done · 1')).toBeVisible()

    await page.getByRole('button', { name: 'Kanban board' }).click()
    const board = page.getByRole('dialog', { name: 'Kanban board' })
    expect(Math.round((await box(board.getByRole('group', { name: 'To do' }))).width)).toBe(300)
    await board.locator('[data-ticket="k45"]').click()
    await expect(page.getByRole('dialog', { name: 'PIT-45' })).toBeVisible()
  })
})

test('DM ticket creation, inline edits and room isolation', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  const dm = async (name: string) => {
    await page.getByRole('button', { name: 'Channels', exact: true }).click()
    await page.locator('.ch-row').filter({ hasText: name }).first().click()
    await showTickets(page)
  }
  await dm('하린')
  const panel = page.locator('[data-region=left]')
  await panel.getByRole('button', { name: 'Create ticket' }).click()
  const dlg = page.getByRole('dialog', { name: 'New ticket' })
  await dlg.getByLabel('Title').fill('DM regression')
  await dlg.getByRole('button', { name: 'Create ticket' }).click()
  await expect(panel.getByText('DM regression')).toBeVisible()
  await panel.getByLabel('PIT-47 · Status').selectOption('review')
  await panel.getByLabel('PIT-47 · Assignee').selectOption({ label: '서하' })
  await expect(panel.getByLabel('PIT-47 · Assignee').locator('option:checked')).toHaveText('서하')
  await dm('태오')
  await expect(panel.getByText('DM regression')).toHaveCount(0)
  const scope = panel.getByRole('group', { name: 'Tickets shown' })
  await expect(scope.getByRole('button', { name: 'This chat' })).toHaveAttribute('aria-pressed', 'true')
  await scope.getByRole('button', { name: 'All', exact: true }).click()
  await expect(scope.getByRole('button', { name: 'All', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(panel.getByText('DM regression')).toBeVisible()
})

test('a channel message can create a ticket and be quoted in an existing one', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('.room-compose textarea').fill('Review migration\nCheck schema')
  await page.locator('.room-send').click()
  const line = page.locator('article.room-line').filter({ hasText: 'Review migration' }).first()
  await line.hover()
  const more = line.getByRole('button', { name: 'More actions for this message' })
  const bubble = await box(line.locator('.room-text'))
  const beside = await box(more)
  expect(bubble.x - (beside.x + beside.width)).toBeLessThan(12)
  await more.click()
  await page.getByRole('menuitem', { name: 'Create ticket from message' }).click()
  const dlg = page.getByRole('dialog', { name: 'New ticket' })
  await expect(dlg.getByLabel('Title')).toHaveValue('Review migration')
  await expect(dlg.getByLabel('Description')).toHaveValue(/Check schema/)
  await dlg.getByRole('button', { name: 'Create ticket', exact: true }).click()
  await expect(line.getByRole('button', { name: /PIT-47/ })).toBeVisible()
  await linkTicket(page, line, 'PIT-41')
  await line.getByRole('button', { name: /PIT-41/ }).click()
  await expect(page.getByRole('dialog').getByText(/Check schema/)).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Open message' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()
  await expect(line).toBeInViewport()
})

test('mobile room picker filters and saves a ticket in the chosen DM', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&device=1&lang=en')
  await page.getByRole('button', { name: 'Tickets' }).click()
  const picker = page.getByLabel('This conversation')
  await picker.selectOption('dm:m1')
  await page.getByRole('button', { name: 'Create ticket' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Title').fill('Check account')
  await dialog.getByRole('button', { name: 'Create ticket' }).click()
  await expect(page.getByText('Check account')).toBeVisible()
  await picker.selectOption('dm:m2')
  await expect(page.getByText('Check account')).toHaveCount(0)
  await picker.selectOption('')
  await expect(page.getByText('Check account')).toBeVisible()
})

test('a linked thread opens the exact run and returns to the original message', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await page.locator('.room-compose textarea').fill('Review ticket trace')
  await page.locator('.room-send').click()
  const message = page.locator('article.room-line').filter({ hasText: 'Review ticket trace' }).first()
  await linkTicket(page, message, 'PIT-40')
  await message.getByRole('button', { name: /#11/ }).click()
  const editor = page.getByRole('dialog')
  await expect(editor.getByRole('button', { name: /#11/ })).toHaveAttribute('aria-pressed', 'true')
  await editor.getByRole('button', { name: /Thread · Review ticket trace/ }).click()
  await expect(editor).toBeHidden()
  await expect(message.getByRole('button', { name: /PIT-40/ })).toBeVisible()
})
test('a linked thread session opens the exact run and ticket from the desktop header', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await showTickets(page)
  await page.locator('[data-ticket="k40"]').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: /#11/ }).click()
  await dialog.getByRole('button', { name: /Open conversation ·/ }).click()
  const head = page.locator('.ch-top')
  await head.getByRole('button', { name: '#11', exact: true }).click()
  await expect(dialog.getByRole('button', { name: /#11/ })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await head.getByRole('button', { name: 'PIT-40', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'PIT-40' })).toBeVisible()
})
test('open a specific ticket run and return to the saved ticket', async ({ page }) => {
  await page.goto('/?mock=1&lang=en')
  await showTickets(page)
  await page.locator('[data-ticket="k40"]').click()
  const dlg = page.getByRole('dialog', { name: 'PIT-40' })
  await dlg.getByLabel('Title').clear()
  const runs = page.getByRole('region', { name: 'Recent runs' })
  await expect(dlg.getByRole('button', { name: /#3\b/ })).toHaveCount(0)
  await runs.getByRole('button', { name: /#11/ }).click()
  await expect(dlg).toBeVisible()
  await dlg.getByLabel('Title').fill('Review release notes')
  await runs.getByRole('button', { name: /#11/ }).click()
  await expect(runs.getByRole('button', { name: /#11/ })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Open ticket PIT-40', exact: true }).click()
  await expect(dlg.getByLabel('Title')).toHaveValue('Review release notes')
})

test('phone re-review keeps the ticket draft and sends it once in the original thread', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/?mock=1&device=1&lang=en&workThread=1&workTicket=1&workReview=1')
  await page.getByRole('button', { name: 'Tickets', exact: true }).click()
  await page
    .getByText(/Record 0\.3\.1 release notes/)
    .first()
    .click()
  await page.getByRole('button', { name: 'Thread', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Release #1 · Done' })).toBeDisabled()
  const draft = page.getByLabel('Message', { exact: true })
  await draft.fill('Check changes')
  const review = page.getByRole('button', { name: 'Request another review' })
  await review.click()
  await review.click()
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue('/recheck Check changes')
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(draft).toHaveValue('')
  await expect(page.locator('.room-log').getByText('/recheck Check changes', { exact: true })).toHaveCount(1)
})
