import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerChatMediaTests() {
  for (const width of [1440, 390]) {
    test(
      'steps through images from several messages in order and annotates only the selected one ' + width,
      async ({ page }) => {
        await page.setViewportSize({ width, height: 800 })
        await page.goto('/?mock=1&lang=en&chat=gallery')
        await openMember(page, width)
        const open = page.getByRole('button', { name: 'Open design.png' })
        const thumbnails = page.locator('[data-sent-image] img')
        await expect(thumbnails).toHaveCount(2)
        await thumbnails.evaluateAll((imgs) => Promise.all(imgs.map((img) => (img as HTMLImageElement).decode())))
        await open.click()
        const viewer = page.getByRole('dialog')
        const previous = viewer.getByRole('button', { name: 'Previous image' })
        const next = viewer.getByRole('button', { name: 'Next image' })
        const count = viewer.locator('.media-count')
        await expect(previous).toBeDisabled()
        await expect(count).toHaveText('1 / 2')
        await expect(viewer.locator('.media-tools')).toBeInViewport({ ratio: 0.99 })
        await page.keyboard.press('ArrowLeft')
        await expect(viewer).toHaveAccessibleName('design.png')
        await page.keyboard.press('ArrowRight')
        await expect(viewer).toHaveAccessibleName('second.png')
        await expect(count).toHaveText('2 / 2')
        await expect(next).toBeDisabled()
        await previous.click()
        const zoom = viewer.getByRole('button', { name: 'Change zoom' })
        await expect(viewer).toHaveAccessibleName('design.png')
        await expect(viewer.locator('.media-image')).toBeVisible()
        await zoom.click()
        await expect(zoom).toHaveText(/%$/)
        await page.keyboard.press('ArrowRight')
        await expect(viewer).toHaveAccessibleName('design.png')
        await next.click()
        await expect(zoom).toHaveText('Fit')
        await viewer.getByRole('button', { name: 'Annotate' }).click()
        await viewer.locator('.media-stage').focus()
        await page.keyboard.press('Enter')
        const editor = viewer.locator('textarea')
        await editor.fill('second')
        await editor.press('ArrowLeft')
        await expect(previous).toBeDisabled()
        await editor.press('Enter')
        await expect(previous).toBeDisabled()
        await page.keyboard.press('ArrowLeft')
        await expect(viewer).toHaveAccessibleName('second.png')
        const mark = viewer.locator('[data-mark]')
        const before = (await mark.boundingBox())!.x
        const imageWidth = (await viewer.locator('.media-image').boundingBox())!.width
        await mark.press('Shift+ArrowRight')
        expect(Math.abs((await mark.boundingBox())!.x - before - imageWidth / 10)).toBeLessThan(1)
        await page.keyboard.press('Control+z')
        expect((await mark.boundingBox())!.x).toBeCloseTo(before, 0)
        await viewer.getByRole('button', { name: 'Done', exact: true }).click()
        await expect(viewer).toHaveCount(0)
        await expect(page.locator('[data-composer] textarea')).toHaveValue(/^Notes on second.png .*\n1\. second$/)
        await expect(page.getByRole('button', { name: 'Open second-notes.png' })).toBeVisible()
        await open.click()
        await expect(count).toHaveText('1 / 2')
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('Escape')
        await expect(open).toBeFocused()
      },
    )
  }

  test('zooming an image by click or wheel keeps the point under the pointer, and dragging only pans', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto('/?mock=1&lang=en&chat=images')
    await openMember(page, 390)
    await page.getByRole('button', { name: 'Open design.png' }).click()
    const viewer = page.getByRole('dialog')
    const picture = viewer.locator('.media-image')
    const zoom = viewer.getByRole('button', { name: 'Change zoom' })
    const stage = viewer.locator('.media-stage')
    await expect(viewer.getByRole('button', { name: 'Annotate' })).toBeEnabled()
    await expect(viewer.locator('.media-count')).toHaveCount(0)
    const box = (await picture.boundingBox())!
    const x = box.x + box.width * 0.6,
      y = box.y + box.height / 2
    const offset = async () => {
      const b = (await picture.boundingBox())!
      return Math.abs(b.x + b.width * 0.6 - x)
    }
    await page.mouse.click(x, y)
    await expect(zoom).toHaveText('100%')
    expect(await offset()).toBeLessThan(1.5)
    await stage.dispatchEvent('wheel', { clientX: x, clientY: y, deltaY: -100, ctrlKey: true, cancelable: true })
    await expect(zoom).toHaveText('195%')
    expect(await offset()).toBeLessThan(2)
    const start = await stage.evaluate((el) => el.scrollLeft)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x - 35, y, { steps: 4 })
    await page.mouse.up()
    await expect(zoom).toHaveText('195%')
    expect(await stage.evaluate((el) => el.scrollLeft)).toBeCloseTo(start + 35, 0)
    await page.keyboard.press('ArrowRight')
    expect(await stage.evaluate((el) => el.scrollLeft)).toBeCloseTo(start + 95, 0)
    await page.keyboard.press('0')
    await expect(zoom).toHaveText('Fit')
    await zoom.hover()
    const top = (await zoom.boundingBox())!.y
    await zoom.click()
    await expect(zoom).toHaveText('100%')
    expect(Math.abs((await zoom.boundingBox())!.y - top)).toBeLessThan(1)
    await page.mouse.move(2, 2)
    await expect.poll(async () => (await zoom.boundingBox())!.y).toBeGreaterThan(top + 20)
    await page.mouse.click(x, y)
    await expect(zoom).toHaveText('Fit')
    await stage.click({ position: { x: 8, y: 8 } })
    await expect(viewer).toHaveCount(0)
  })

  for (const surface of ['agent', 'terminal']) {
    test('copies the path from a chat file link and goes to the given line and column ' + surface, async ({ page }) => {
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (text: string) => {
              document.documentElement.dataset.copied = text
            },
          },
        }),
      )
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/?mock=1&lang=en&chat=file-links')
      if (surface === 'terminal') {
        await page.locator('[data-kind=terminal]').first().click()
        await page.getByRole('button', { name: 'Switch to chat' }).click()
      } else await openMember(page, 1440)
      const log = page.getByRole('log')
      await expect(log.getByRole('link')).toHaveCount(4)
      await expect(log.locator('a[href], pre [role=link]')).toHaveCount(0)
      await log.getByRole('link', { name: 'missing' }).click({ modifiers: ['ControlOrMeta'] })
      await expect(page.getByText(/Could not open this file/)).toBeVisible()
      const notes = log.getByRole('link', { name: 'Open notes' })
      await notes.click()
      const menu = page.getByRole('dialog', { name: 'docs/install/mac-mini.md:1:4' })
      const open = menu.getByRole('button', { name: 'Open file' })
      await expect(open).toBeFocused()
      await menu.getByRole('button', { name: 'Copy file path' }).click()
      await expect(page.locator('html')).toHaveAttribute('data-copied', 'docs/install/mac-mini.md')
      await page.keyboard.press('Escape')
      await expect(notes).toBeFocused()
      await notes.press('Enter')
      await open.click()
      await expect(page.locator('[data-file-view="docs/install/mac-mini.md"] [data-column="4"]')).toBeVisible()
    })
  }
}
