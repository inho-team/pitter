import { expect, test } from '@playwright/test'

// #1007: the question about an existing name said "moves" for a download, and the transfer named a file that was not saved.
test('a name conflict tells the direction and the transfer shows the saved name', async ({ page }) => {
  await page.goto('?demo=1&scenario=questions&viewport=desktop&lang=ko')
  const app = page.getByTestId('demo-frame').contentFrame()
  await app.getByRole('button', { name: 'SFTP', exact: true }).click()
  await app.locator('[data-connection="c-dev"] .cn-open').click()

  for (const [from, to, verb, name] of [
    ['remote', 'local', '내려받아요', '내려받기'],
    ['local', 'remote', '올려요', '올리기'],
  ] as const) {
    const file = app.locator(`[data-side=${from}] [data-name="notes.txt"]`)
    await file.dragTo(app.locator(`[data-side=${to}] [data-name="notes.txt"]`))
    const ask = app.getByRole('dialog', { name: '같은 이름이 1개 있어요' })
    await expect(ask).toContainText(verb)
    // With one file there is nothing to decide for all of them.
    await expect(ask.getByRole('radio')).toHaveCount(0)
    await ask.getByRole('combobox').selectOption('rename')
    await ask.getByRole('button', { name }).click()
    await expect(app.locator(`[data-side=${to}] [data-name="notes (2).txt"]`)).toBeVisible()
    const card = app.locator('.rf-transfer').filter({ has: app.getByRole('img', { name }) })
    await expect(card).toContainText('notes (2).txt')
  }
})
