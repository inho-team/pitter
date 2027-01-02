import { expect, test, type Locator, type Page } from '@playwright/test'

// Every button on these phone screens takes a 44×44 touch (issue #1358).
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

/**
 * Lists the controls whose touch area is under 44×44. It asks the page which control answers at each point,
 * so an enlarged area counts and an area covered by a neighbour does not. A checkbox counts with its label.
 */
async function small(scope: Locator) {
  const found: string[] = []
  for (const control of await scope.locator('button:visible, a[href]:visible, input[type="checkbox"]:visible').all()) {
    const at = await control.evaluate((el) => {
      const target = el.closest('label') ?? el
      target.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      const box = target.getBoundingClientRect()
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      const reach = (dx: number, dy: number) => {
        let n = 0
        while (n < 400 && target.contains(document.elementFromPoint(x + dx * n, y + dy * n))) n += 0.5
        return n - 0.5
      }
      const name = el.getAttribute('aria-label') ?? target.textContent ?? ''
      return { name: name.trim(), width: reach(-1, 0) + reach(1, 0), height: reach(0, -1) + reach(0, 1) }
    })
    // The edges are found in half-pixel steps.
    if (at.width < 43.5 || at.height < 43.5) found.push(`${at.name} ${at.width}×${at.height}`)
  }
  return found
}

const shot = async (page: Page, name: string) => {
  if (process.env.PITTER_E2E_SHOTS) await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/touch-${name}.png` })
}

test('the workflow screen and its step sheet', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&theme=light')
  await page.getByRole('button', { name: 'More: Release' }).click()
  await page.getByRole('menuitem', { name: 'Team workflow' }).click()
  const screen = page.getByRole('dialog', { name: 'Release pipeline' })
  await expect(screen.getByRole('button', { name: 'Approve' })).toBeVisible()
  await shot(page, 'workflow')
  expect.soft(await small(screen)).toEqual([])
  await screen.getByRole('button', { name: '+ Add step' }).click()
  const sheet = screen.getByRole('dialog', { name: 'Add a step' })
  await expect(sheet).toBeVisible()
  await shot(page, 'steps')
  expect(await small(sheet)).toEqual([])
})

test('the changes screen', async ({ page }) => {
  await page.goto('/?mock=1&lang=en&theme=light')
  await page.getByRole('button', { name: 'Spaces' }).click()
  await page.getByRole('button', { name: /^Git ·/ }).click()
  await page.getByRole('button', { name: 'MacBook / docs/release-0.3.1-result' }).click()
  await expect(page.getByRole('button', { name: /Push \d/ })).toBeVisible()
  await shot(page, 'changes')
  const screen = page.getByRole('heading', { name: 'Changes', exact: true, level: 1 }).locator('../..')
  expect.soft(await small(screen)).toEqual([])
  await page.getByRole('tab', { name: 'Whole branch' }).click()
  await expect(page.getByText('3 files committed since main')).toBeVisible()
  await shot(page, 'branch')
  expect(await small(screen)).toEqual([])
})

test('the new team and new bot sheets', async ({ page }) => {
  await page.goto('/?mock=1&device=1&lang=en&theme=light')
  await page.getByRole('button', { name: '+ New team' }).click()
  const team = page.getByRole('dialog', { name: 'New team' })
  await team.getByRole('button', { name: 'Choose bots' }).click()
  await shot(page, 'team')
  expect.soft(await small(team)).toEqual([])
  await team.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: '+ Add bot' }).click()
  const bot = page.getByRole('dialog', { name: /bot/i })
  await bot.locator('button[aria-expanded]').click()
  await shot(page, 'bot')
  expect(await small(bot)).toEqual([])
})
