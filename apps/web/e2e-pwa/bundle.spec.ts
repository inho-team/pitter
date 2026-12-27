import { pick, select } from '../e2e/pick.js'
import { expect, test } from '@playwright/test'
import { openView } from '../e2e/open-view.js'

test('the desktop shell loads one locale and waits for the first mail tab', async ({ page }) => {
  const scripts: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname)
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=en')
  await expect(page.locator('.kr').first()).toBeVisible()
  expect(scripts.filter((path) => /\/(en|ko)-/.test(path))).toEqual([expect.stringMatching(/\/en-/)])
  expect(
    scripts.filter((path) =>
      /\/(TerminalPane|Markdown|BrowserPane|MailPane|Videos|SettingsDialog|KnowledgePane|WorkflowEditor)-/.test(path),
    ),
  ).toEqual([])
  await openView(page, 'Mail')
  await expect(page.getByRole('region', { name: 'Mail', exact: true })).toBeVisible()
  expect(scripts.some((path) => path.includes('/MailPane-'))).toBe(true)
})

test('terminal, settings and bilingual search load their dependencies on demand', async ({ page }) => {
  const scripts: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname)
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/?mock=1&lang=en')
  const terminal = page.locator('[data-kind="terminal"]').first()
  await expect(terminal).toBeVisible()
  expect(scripts.some((path) => path.includes('/TerminalPane-'))).toBe(false)
  await terminal.click()
  await expect(page.locator('.xterm-rows').first()).toBeVisible()
  expect(scripts.some((path) => path.includes('/TerminalPane-'))).toBe(true)
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Settings' })
  const search = dialog.getByRole('searchbox', { name: 'Search settings' })
  await expect(search).toBeVisible()
  expect(scripts.some((path) => path.includes('/ko-'))).toBe(false)
  await search.fill('터미널')
  await expect(dialog.locator('nav').getByRole('button', { name: 'Terminal', exact: true })).toBeVisible()
  expect(scripts.some((path) => path.includes('/ko-'))).toBe(true)
  await search.clear()
  await pick(select(dialog, 'Language'), '한국어')
  await expect(page.getByRole('dialog', { name: '설정' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
})

test('a failed dictionary download leaves a reload action', async ({ page }) => {
  await page.route('**/assets/ko-*.js', (route) => route.abort(), { times: 1 })
  await page.goto('/?mock=1&lang=ko')
  await page.getByRole('button', { name: '다시 불러오기' }).click()
  await expect(page.locator('.kr').first()).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'ko')
})
