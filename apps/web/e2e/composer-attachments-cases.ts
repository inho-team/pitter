import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerComposerAttachmentsTests() {
  for (const width of [1600, 820, 390]) {
    test('works with the approval card and attachment preview from the composer ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/?mock=1&lang=en&chat=approval')
      await openMember(page, width)
      const card = page.locator('[data-item="approval"]')
      const composer = page.locator('[data-composer]')
      await expect(card).toBeVisible()
      const before = (await card.boundingBox())!
      const c = (await composer.boundingBox())!
      expect(Math.abs(before.width - c.width)).toBeLessThanOrEqual(1)
      expect(Math.abs(before.x - c.x)).toBeLessThanOrEqual(1)
      expect(before.y + before.height).toBeLessThan(c.y)
      const allow = card.getByRole('button', { name: 'Allow', exact: true })
      expect((await allow.boundingBox())!.height).toBe(width === 390 ? 44 : 24)
      if (width === 1600) expect(before.height).toBe(108)
      await card.getByRole('button', { name: 'Collapse approval' }).click()
      await expect(allow).toHaveCount(0)
      await card.getByRole('button', { name: 'Expand approval' }).click()
      await expect(allow).toBeVisible()
      await composer.locator('[data-attach-input]').setInputFiles([
        {
          name: 'sample.png',
          mimeType: 'image/png',
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==',
            'base64',
          ),
        },
        { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') },
      ])
      const image = composer.getByRole('button', { name: 'Open sample.png' })
      await expect(image).toBeVisible()
      expect(await image.boundingBox()).toMatchObject({ width: 56, height: 56 })
      expect(await composer.locator('.draft-file').boundingBox()).toMatchObject({ width: 160, height: 56 })
      await image.click()
      await expect(page.getByRole('dialog', { name: 'sample.png' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(image).toBeFocused()
      await composer.getByRole('button', { name: 'Remove sample.png' }).click()
      await expect(image).toHaveCount(0)
      await expect(composer.getByText('notes.pdf')).toBeVisible()
      await card.getByRole('button', { name: 'Deny' }).click()
      await expect(page.locator('.approval-dock')).toHaveCount(0)
      await expect(card).toContainText('Answered: Deny')
      await expect(allow).toHaveCount(0)
    })
  }

  for (const width of [1440, 390]) {
    test('adds image pins and boxes to the draft as a numbered PNG and notes ' + width, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 })
      await page.goto('/?mock=1&lang=en&chat=images')
      await openMember(page, width)
      const composer = page.locator('[data-composer]')
      const draft = composer.locator('textarea')
      await draft.fill('Review')
      await page.getByRole('button', { name: 'Open design.png' }).click()
      const viewer = page.getByRole('dialog')
      await viewer.getByRole('button', { name: 'Annotate' }).click()
      const picture = viewer.locator('.media-image')
      await picture.click({ position: { x: 50, y: 40 } })
      const editor = viewer.locator('textarea')
      await editor.fill('first')
      await editor.press('Enter')
      const box = (await picture.boundingBox())!
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.3)
      await page.mouse.down()
      await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.7, { steps: 5 })
      await page.mouse.up()
      await editor.fill('second')
      await editor.press('Enter')
      await expect(viewer.locator('[data-kind=box]')).toHaveCount(1)
      await viewer.getByRole('button', { name: 'Done', exact: true }).click()
      await expect(viewer).toHaveCount(0)
      await expect(draft).toHaveValue(
        'Review\n\nNotes on design.png (numbered marks in the attached image):\n1. first\n2. second',
      )
      const copy = composer.getByRole('button', { name: 'Open design-notes.png' })
      await expect(copy).toBeVisible()
      expect(
        await copy.locator('img').evaluate((img: HTMLImageElement) => {
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          const ctx = canvas.getContext('2d')!
          ctx.drawImage(img, 0, 0)
          const pixel = ctx.getImageData(256, 180, 1, 1).data
          return [canvas.width, canvas.height, ...pixel]
        }),
      ).toEqual([640, 400, 47, 91, 211, 255])
      await copy.click()
      await viewer.getByRole('button', { name: 'Annotate' }).click()
      await picture.click({ position: { x: 75, y: 60 } })
      await editor.fill('third')
      await editor.press('Enter')
      await expect(viewer.locator('[data-mark]')).toHaveText('3')
      await viewer.getByRole('button', { name: 'Done', exact: true }).click()
      await expect(composer.locator('.draft-thumbnail')).toHaveCount(2)
      await expect(composer.getByRole('button', { name: 'Open design-notes-2.png' })).toBeVisible()
      await expect(draft).toHaveValue(/3\. third$/)
    })
  }
}
