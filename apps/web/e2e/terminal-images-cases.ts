import { expect, test } from '@playwright/test'

export function registerTerminalImagesTests() {
  test('tells images with the same name in a terminal draft apart and skips broken attachments', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.locator('[data-kind=terminal]').first().click()
    await page.getByRole('button', { name: 'Switch to chat' }).click()
    const composer = page.locator('.terminal-compose')
    const png = {
      name: 'same.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/yA9iFgAAAABJRU5ErkJggg==',
        'base64',
      ),
    }
    await composer
      .locator('[data-attach-input]')
      .setInputFiles([
        png,
        { ...png, name: 'broken.png', buffer: Buffer.from('broken') },
        { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') },
        png,
      ])
    await expect(composer.locator('.draft-thumbnail')).toHaveCount(2)
    const imgs = composer.locator('.draft-thumbnail img')
    await imgs.evaluateAll((els) => Promise.all(els.map((img) => (img as HTMLImageElement).decode())))
    const second = composer.getByRole('button', { name: 'Open same.png' }).last()
    await second.click()
    const viewer = page.getByRole('dialog')
    const photo = viewer.locator('.media-image img')
    await expect(viewer.locator('.media-count')).toHaveText('2 / 2')
    await expect(photo).toHaveAttribute('src', (await imgs.last().getAttribute('src'))!)
    await page.keyboard.press('ArrowLeft')
    await expect(photo).toHaveAttribute('src', (await imgs.first().getAttribute('src'))!)
    await page.keyboard.press('Escape')
    await expect(second).toBeFocused()
    await expect(composer.locator('.draft-files li')).toHaveCount(4)
  })
  test('steps from images in terminal history to ones added live, and annotates them', async ({ page }) => {
    await page.addInitScript(() => {
      window.addEventListener('error', (event) => {
        if (event.message.includes('ResizeObserver loop')) document.documentElement.dataset.resizeLoop = 'true'
      })
    })
    await page.goto('/?mock=1&lang=en&chat=terminal-images')
    await page.locator('[data-kind=terminal]').first().click()
    await page.getByRole('button', { name: 'Switch to chat' }).click()
    const area = page.locator('.terminal-chat')
    await expect(area.getByRole('log')).toContainText('Read complete')
    await expect(area.locator('[data-attached]')).toHaveText(['deleted.png · Image unavailable', 'notes.pdf'])
    const imgs = area.locator('[data-sent-image] img')
    await expect(imgs).toHaveCount(2)
    await imgs.evaluateAll((els) => Promise.all(els.map((e) => (e as HTMLImageElement).decode())))
    await area.getByRole('button', { name: 'Open design.png' }).click()
    const dialog = page.getByRole('dialog')
    await page.keyboard.press('ArrowRight')
    await expect(dialog).toHaveAccessibleName('second.png')
    await dialog.getByRole('button', { name: 'Annotate' }).click()
    await dialog.locator('.media-stage').focus()
    await page.keyboard.press('Enter')
    await dialog.locator('textarea').fill('Check')
    await dialog.locator('textarea').press('Enter')
    await dialog.getByRole('button', { name: 'Done', exact: true }).click()
    await expect(area.locator('.terminal-compose textarea')).toHaveValue(/Notes on second.png/)
    await expect(area.getByRole('button', { name: 'Open second-notes.png' })).toBeVisible()
    await expect(page.locator('html')).not.toHaveAttribute('data-resize-loop', 'true')
  })
}
