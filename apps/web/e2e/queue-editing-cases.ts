import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerQueueEditingTests() {
  for (const width of [390, 820, 1440])
    test(`edits and removes queued messages (${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/?mock=1&lang=ko&chat=queue')
      await openMember(page, width)
      const cards = page.locator('[data-queued]')
      await expect(cards).toHaveCount(3)
      const shot = async (name: string) => {
        if (process.env.PITTER_E2E_SHOTS)
          await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/${name}-${width}.png` })
      }
      await shot('queue')
      // On desktop, a row has 8px of inner padding, a 1px border and 6px of list margin inside the composer; on a phone it is as wide as the composer.
      const box = async (sel: string) => (await page.locator(sel).first().boundingBox())!
      const [card, input] = [await box('[data-queued]'), await box('[data-composer]')]
      expect(card.y + card.height).toBeLessThan(input.y)
      const inset = width === 390 ? 0 : 15
      expect([card.x, card.width]).toEqual([input.x + inset, input.width - 2 * inset])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)

      if (width !== 390) {
        const frame = await box('.queue-frame')
        expect(frame.x - input.x).toBe(8)
        expect(frame.y + frame.height - input.y).toBe(8)
        const extras = cards.first().locator('.queue-extra')
        const preview = cards.first().locator('.queue-text')
        await page.mouse.move(0, 0)
        await expect(extras).toHaveCSS('opacity', '0')
        const before = await preview.boundingBox()
        await cards.first().hover()
        await expect(extras).toHaveCSS('opacity', '1')
        expect(await preview.boundingBox()).toEqual(before)
        await page.mouse.move(0, 0)
        await cards.first().getByRole('button', { name: '고치기' }).focus()
        await expect(extras).toHaveCSS('opacity', '1')
        await page.getByRole('textbox').last().focus()
        await expect(extras).toHaveCSS('opacity', '0')
      }

      const act = async (id: string, name: string) => {
        const c = page.locator(`[data-queued="${id}"]`)
        if (width !== 390) await c.hover()
        if (width === 390) {
          await c.getByRole('button', { name: '메시지 동작' }).click()
          expect((await c.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
        }
        await shot('queue-menu')
        await c.getByRole('button', { name }).click()
        return c
      }
      const first = await act('m1', '고치기')
      await first.getByRole('textbox').fill('Run only the screen tests when done')
      // The chat stays at the bottom even when the card grows.
      await expect(page.getByRole('log').locator('[data-item]').last()).toBeInViewport({ ratio: 1 })
      await shot('queue-edit')
      await first.getByRole('button', { name: '저장' }).click()
      await expect(first).toContainText('Run only the screen tests when done')
      await act('m2', '빼기')
      await expect(page.locator('[data-queued="m2"]')).toHaveCount(0)
      await expect(cards).toHaveCount(3)

      const stop = page.getByRole('button', { name: /정지$/ })
      await expect(stop).toBeVisible()
      await page.locator('[data-composer] textarea').fill('one more')
      await expect(page.getByRole('button', { name: '보내기', exact: true })).toBeVisible()
      await expect(stop).toHaveCount(0)
      await shot('queue-typing')
    })

  test('moves queued messages by dragging or with arrow keys', async ({ page, browserName }) => {
    await page.goto('/?mock=1&lang=ko&chat=queue')
    await openMember(page, 1440)
    const order = () =>
      page.locator('[data-queued]').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.queued))
    const grip = (id: string) => page.locator(`[data-queued="${id}"]`).getByRole('button', { name: '순서 바꾸기' })
    const last = page.locator('[data-queued="m3"]')
    const source = grip('m1')
    await source.hover()
    const box = (await last.boundingBox())!
    const y = box.y + box.height - 10
    if (browserName === 'webkit' && process.platform === 'win32') {
      // Windows WebKit drops custom MIME types between native dragstart and dragover.
      // Carry the application's own payload through the same handlers.
      await expect(source).toHaveAttribute('draggable', 'true')
      const dataTransfer = await page.evaluateHandle(() => new DataTransfer())
      await source.dispatchEvent('dragstart', { dataTransfer })
      const target = { dataTransfer, clientX: box.x + 50, clientY: y }
      const accepted = await last.evaluate(
        (row, init) => !row.dispatchEvent(new DragEvent('dragover', { ...init, bubbles: true, cancelable: true })),
        target,
      )
      expect(accepted).toBe(true)
      await last.dispatchEvent('drop', target)
      await source.dispatchEvent('dragend', { dataTransfer })
      await dataTransfer.dispose()
    } else {
      await page.mouse.down()
      await page.mouse.move(box.x + 50, y, { steps: 8 })
      // WebKit needs another move inside the row before dropping.
      await page.mouse.move(box.x + 51, y)
      await page.mouse.move(box.x + 52, y)
      await page.mouse.up()
    }
    await expect.poll(order).toEqual(['m2', 'm3', 'm1'])
    // The order on screen changes before the response. The next input is accepted after the move finishes.
    await expect(grip('m3')).toBeEnabled()
    await grip('m3').focus()
    await page.keyboard.press('ArrowUp')
    await expect.poll(order).toEqual(['m3', 'm2', 'm1'])
    // Focus stays after the position changes, so it can be moved again.
    await expect(grip('m3')).toBeEnabled()
    await expect(grip('m3')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect.poll(order).toEqual(['m2', 'm3', 'm1'])
  })
}
