import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'
import { registerQuestionInteractionsTests } from './question-interactions-cases.js'
import { registerChatMediaTests } from './chat-media-cases.js'

export function registerAgentInteractionsTests() {
  registerQuestionInteractionsTests()
  registerChatMediaTests()
  test('a narrow chat pane turns the model into an icon and moves less used buttons into More', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/?mock=1&lang=en&chat=compare')
    await openMember(page, 1440)
    const box = page.locator('[data-composer]')
    const input = box.locator('textarea')
    const model = box.getByRole('button', { name: /^Model/ })
    const more = box.getByRole('button', { name: 'More chat controls' })
    const menu = box.getByRole('dialog', { name: 'More chat controls' })
    const resize = async (width: number) => box.evaluate((el, w) => (el.style.width = w + 'px'), width)
    await resize(180)
    const drafts = box.getByRole('button', { name: 'Draft stash' })
    const handoff = box.getByRole('button', { name: 'Hand off to agent' })
    await expect(drafts).toBeVisible()
    await expect(handoff).toBeVisible()
    await expect
      .poll(async () => {
        const left = (await drafts.boundingBox())!
        const right = (await handoff.boundingBox())!
        return left.x + left.width <= right.x && Math.abs(left.y - right.y) < 5
      })
      .toBe(true)
    expect((await box.boundingBox())!.height).toBeLessThanOrEqual(130)
    // The usage notice appears with the first keystroke and can wrap independently of the input.
    const initial = (await input.boundingBox())!.height
    await input.fill('one\ntwo\nthree')
    await expect.poll(async () => (await input.boundingBox())!.height).toBe(initial + 20)
    await expect(box.getByText('Used 1 of 256 KB.')).toBeVisible()
    await input.fill('Keep draft')
    await page.evaluate(() => document.fonts.ready)
    for (const [width, modelX, moreX] of [
      [290, 'label', -1],
      [270, 155, -1],
      [195, 80, -1],
      [180, 103, 71],
      [165, 88, 41],
      [145, 68, 7],
      [110, 77, 45],
    ] as const) {
      await resize(width)
      const offset = async (el: typeof model) =>
        el.evaluate((n) =>
          Math.round(n.getBoundingClientRect().left - n.closest('[data-composer]')!.getBoundingClientRect().left),
        )
      if (modelX === 'label') {
        // The label uses the system font, so its width and the left edge of the button differ by device. The right
        // edge does not: it always ends 6px before the microphone, which starts at 207px.
        const right = () =>
          model.evaluate(
            (n) => n.getBoundingClientRect().right - n.closest('[data-composer]')!.getBoundingClientRect().left,
          )
        await expect.poll(right).toBe(201)
        await expect(model.locator('[data-model-icon]')).toBeHidden()
        // The button fits its label, with 6px on each side.
        const sides = await model.evaluate((n) => {
          const outer = n.getBoundingClientRect()
          const inner = n.querySelector('[data-model-label]')!.getBoundingClientRect()
          return [inner.left - outer.left, outer.right - inner.right]
        })
        expect(sides).toEqual([6, 6])
        for (const text of ['Opus 5.5', 'Med']) {
          const part = model.locator('[data-model-label]').getByText(text, { exact: true })
          await expect(part).toBeVisible()
          // Nothing is cut off with an ellipsis.
          expect(await part.evaluate((n) => n.scrollWidth - n.clientWidth)).toBe(0)
        }
      } else await expect.poll(() => offset(model)).toBe(modelX)
      if (moreX === -1) await expect(more).toHaveCount(0)
      else await expect.poll(() => offset(more)).toBe(moreX)
      expect(await offset(box.getByRole('button', { name: 'Send', exact: true }))).toBe(width - 39)
    }
    await resize(145)
    await more.click()
    await expect(menu.getByRole('button', { name: /Attach/ })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await more.press('Enter')
    await resize(656)
    await expect(menu.getByRole('button', { name: 'Voice input' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(more).toHaveCount(0)
    await expect(input).toBeFocused()
    await resize(165)
    await more.click()
    await menu.getByRole('button', { name: /Permissions/ }).click()
    await expect(box.getByRole('menu', { name: 'Permissions' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(input).toHaveValue('Keep draft')
  })

  test('does not navigate away before Open in browser is chosen in the chat web link menu', async ({ page }) => {
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await page.evaluate(() => {
      window.open = (url) => {
        document.body.dataset.opened = String(url)
        return null
      }
    })
    await openMember(page, 1440)
    await page.getByRole('log').locator('a[href="https://example.com/report"]').first().click()
    const menu = page.getByRole('dialog', { name: 'https://example.com/report' })
    await expect(menu).toBeVisible()
    await expect(page.locator('body')).not.toHaveAttribute('data-opened', /.+/)
    await menu.getByRole('button', { name: 'Open in browser' }).click()
    await expect(page.locator('body')).toHaveAttribute('data-opened', 'https://example.com/report')
  })

  for (const width of [1440, 390]) {
    test(
      'inserts image numbers at the cursor and removes only the earlier image or only its reference in the text ' +
        width,
      async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/?mock=1&lang=en&chat=compare')
        await openMember(page, width)
        const composer = page.locator('[data-composer]')
        const box = composer.locator('textarea')
        const img = {
          name: 'same.png',
          mimeType: 'image/png',
          buffer: Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/VscvDQAAAABJRU5ErkJggg==',
            'base64',
          ),
        }
        await box.fill('a swap b')
        await box.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(2, 6))
        await composer
          .locator('[data-attach-input]')
          .setInputFiles([img, { name: 'note.pdf', mimeType: 'application/pdf', buffer: Buffer.from('doc') }, img])
        const marks = composer.locator('[data-image-reference]')
        await expect(marks).toHaveText(['Image #1', 'Image #2'])
        await expect(composer.locator('.draft-number')).toHaveText(['#1', '#2'])
        await expect(box).toBeFocused()
        await page.keyboard.insertText('new')
        await expect(box).toHaveValue(/^a .*#2.*new b$/)
        await composer.getByRole('button', { name: 'Remove same.png' }).first().click()
        await expect(marks).toHaveText(['Image #1'])
        await expect(box).toHaveValue(/^a .*#1.*new b$/)
        await composer.getByRole('button', { name: 'Remove note.pdf' }).click()
        await box.focus()
        await box.evaluate((e: HTMLTextAreaElement) => {
          const at = e.value.indexOf(']') + 1
          e.setSelectionRange(at, at)
        })
        await box.press('Backspace')
        await expect(marks).toHaveCount(0)
        await expect(composer.locator('.draft-number')).toHaveText('#1')
        await expect(box).toHaveValue('a new b')
      },
    )
  }

  test('browses sent messages only from an empty composer or the first or last line of a recalled message', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/?mock=1&lang=en&chat=recall')
    await openMember(page, 1440)
    const box = page.locator('[data-composer] textarea')
    await box.press('Shift+ArrowUp')
    await box.dispatchEvent('keydown', { key: 'ArrowUp', isComposing: true })
    await expect(box).toHaveValue('')
    await box.press('ArrowUp')
    await expect(box).toHaveValue('one\ntwo')
    await box.press('ArrowUp')
    await expect(box).toHaveValue('one\ntwo')
    await box.press('ArrowUp')
    await expect(box).toHaveValue('/compact')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await box.press('ArrowUp')
    await expect(box).toHaveValue(/^Compare/)
    await box.press('ArrowUp')
    await expect(box).toHaveValue(/^Compare/)
    await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0))
    await box.press('ArrowDown')
    await expect(box).toHaveValue(/^Compare/)
    await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0))
    await box.press('ArrowUp')
    await expect(box).toHaveValue('Show me')
    await box.press('ArrowDown')
    await expect(box).toHaveValue(/^Compare/)
    await box.press('ArrowDown')
    await expect(box).toHaveValue('/compact')
    await box.press('ArrowDown')
    await expect(box).toHaveValue('one\ntwo')
    await box.press('ArrowDown')
    await expect(box).toHaveValue('')
    await box.press('ArrowUp')
    await box.press('x')
    await box.press('Backspace')
    await box.press('ArrowDown')
    await expect(box).toHaveValue('one\ntwo')
  })
}
