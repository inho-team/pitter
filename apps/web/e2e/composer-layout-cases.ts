import { expect, test } from '@playwright/test'
import { openMember } from './open-member.js'

export function registerComposerLayoutTests() {
  test('the composer starts at two lines and grows with the chat pane height and attachments', async ({ page }) => {
    await page.goto('/?mock=1&lang=ko&chat=work')
    await openMember(page, 1440)
    const box = page.locator('[data-composer] textarea')
    const height = () => box.evaluate((el) => (el as HTMLElement).offsetHeight)
    expect(await height()).toBe(48)
    expect(await page.locator('[data-composer]').evaluate((el) => el.getBoundingClientRect().height)).toBe(96)
    // A last empty line counts too.
    await box.fill('one\ntwo\nthree\n')
    expect(await height()).toBe(88)
    await expect(page.getByRole('log').locator('[data-item]').last()).toBeInViewport({ ratio: 1 })
    await box.fill('line\n'.repeat(80))
    const pane = page.locator('[data-agent-pane]').first()
    const chromeHeight = await pane.evaluate((el) => innerHeight - el.clientHeight)
    const resize = async (h: number) => {
      await page.setViewportSize({ width: 1440, height: chromeHeight + h })
      await expect(pane).toHaveCSS('height', h + 'px')
    }
    await resize(800)
    expect(await height()).toBe(300)
    await resize(400)
    expect(await height()).toBe(140)
    await page
      .locator('[data-attach-input]')
      .setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('sample') })
    await expect(page.locator('[data-composer]')).not.toContainText('KB ')
    await expect(box).toHaveCSS('height', '70px')
    await expect(page.locator('.transcript-viewport')).toHaveCSS('height', '188px')
    await resize(320)
    expect(await height()).toBe(48)
    await page.locator('.draft-remove').click()
    await expect(box).toHaveCSS('height', '92px')
    await resize(800)
    await expect(box).toHaveValue('line\n'.repeat(80))
    await box.press('Enter')
    await expect(box).toHaveValue('')
    expect(await height()).toBe(48)
  })

  for (const width of [390, 1440]) {
    test(`handoff and checkpoint controls stay accessible with a draft (${width})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/?mock=1&lang=en&chat=compare')
      await openMember(page, width)
      const pane = page.locator('[data-agent-pane]').first()
      const box = pane.locator('[data-composer] textarea')
      await box.fill('Keep my draft')
      const handoff = pane.getByRole('button', { name: 'Hand off to agent' })
      const checkpoint = pane.getByRole('button', { name: 'Go back to before this turn' }).last()
      await expect(checkpoint).toHaveCSS('height', width === 390 ? '44px' : '24px')
      const add = pane.locator('.draft-plus')
      await expect(handoff).toHaveCount(0)
      await add.click()
      await expect(handoff).toBeInViewport({ ratio: 1 })
      await expect(pane.getByRole('button', { name: 'Draft stash' })).toBeInViewport({ ratio: 1 })
      await page.keyboard.press('Escape')
      await expect(handoff).toHaveCount(0)
      await expect(add).toBeFocused()
      await add.press('Enter')
      await handoff.press('Enter')
      const dialog = page.getByRole('dialog', { name: 'Hand off to another agent' })
      // The picker keeps its full width inside the composer.
      expect((await dialog.locator('.handoff-trigger').boundingBox())!.width).toBeGreaterThan(200)
      await dialog.getByText('Full text to send').click()
      await expect(dialog.getByRole('textbox', { name: 'Full text to send' })).toHaveValue(/Review the parser change/)
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      await expect(box).toHaveValue('Keep my draft')
    })
  }

  for (const theme of ['dark', 'light']) {
    test(`the handoff dialog follows the ${theme} theme`, async ({ page }) => {
      // The part of an iPhone screen that Safari leaves for the page.
      await page.setViewportSize({ width: 390, height: 713 })
      await page.goto(`/?mock=1&lang=en&chat=compare&theme=${theme}`)
      await openMember(page, 390)
      await page.locator('.draft-plus').click()
      await page.getByRole('button', { name: 'Hand off to agent' }).click()
      const dialog = page.getByRole('dialog', { name: 'Hand off to another agent' })
      await expect(dialog).toBeVisible()
      // Computed values of the theme colors, read inside the dialog.
      const colors = await dialog.evaluate((el) => {
        const probe = el.appendChild(document.createElement('i'))
        probe.style.cssText = 'color: var(--text); background: var(--menu)'
        const { color, backgroundColor } = getComputedStyle(probe)
        probe.remove()
        return { color, backgroundColor }
      })
      await expect(dialog).toHaveCSS('background-color', colors.backgroundColor)
      await expect(dialog).toHaveCSS('color', colors.color)
      for (const name of ['Start session', 'Cancel']) {
        await expect(dialog.getByRole('button', { name })).toHaveClass(/ui-btn/)
        await expect(dialog.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
      }
      await dialog.getByText('Full text to send').click()
      await expect(dialog.getByRole('button', { name: 'Restore original' })).toHaveClass(/ui-btn/)
      await expect(dialog.getByRole('textbox', { name: 'Full text to send' })).toHaveClass(/ui-input/)
    })
  }

  test('a long chat does not shift the app screen', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 420 })
    await page.goto('/?mock=1&lang=ko&chat=work')
    await openMember(page, 1440)
    await expect(page.locator('[role="log"] .sr-only').first()).toBeAttached()
    expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBe(0)
  })

  test('resumes a paused queue', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto('/?mock=1&lang=ko&chat=paused')
    await openMember(page, 390)
    const resume = page.getByRole('button', { name: '이어 보내기' })
    if (process.env.PITTER_E2E_SHOTS)
      await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/queue-paused.png` })
    await resume.click()
    await expect(resume).toHaveCount(0)
  })

  for (const width of [320, 360, 390])
    test(`composer buttons are not squeezed and do not overflow at narrow widths (${width})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 900 })
      await page.goto('/?mock=1&lang=ko&chat=queue')
      await openMember(page, 390)
      await page.setViewportSize({ width, height: 640 })
      const box = page.locator('[data-composer]')
      for (const draft of ['', 'one more']) {
        await box.locator('textarea').fill(draft)
        const outer = (await box.boundingBox())!
        for (const name of ['추가', /^모델/, '음성 입력', draft ? '보내기' : /정지$/]) {
          const b = (await box.getByRole('button', { name, exact: true }).boundingBox())!
          expect(b.width).toBeGreaterThanOrEqual(36)
          expect(b.x + b.width).toBeLessThanOrEqual(outer.x + outer.width)
        }
      }
      if (process.env.PITTER_E2E_SHOTS)
        await page.screenshot({ path: `${process.env.PITTER_E2E_SHOTS}/narrow-${width}.png` })
    })

  test('keeps the text being typed and focus when jumping to the latest message', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 540 })
    await page.goto('/?mock=1&lang=en&chat=markdown')
    await openMember(page, 1440)
    const input = page.locator('[data-composer] textarea')
    await input.fill('Still typing')
    const scroll = page.getByRole('log').locator('..')
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(48)
    await scroll.evaluate((el) => (el.scrollTop = 0))
    const jump = page.getByRole('button', { name: 'Jump to latest' })
    await expect(jump).toBeVisible()
    await jump.click()
    await expect(input).toBeFocused()
    await expect(input).toHaveValue('Still typing')
    await expect(jump).toHaveCount(0)
    expect(await scroll.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)).toBeLessThanOrEqual(1)
  })
}
