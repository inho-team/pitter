import { unlockedPhone } from './test-phone.js'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findCheckout as found, REPO, scratchCheckout } from './local-project.js'
import { existsSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// A real server. Creates and deletes the test worktree on screen.
// With PITTER_E2E_AGENT=1 a real Claude creates the files; otherwise the test writes them directly.
const hostName = process.env.PITTER_E2E_HOST
test.skip(!hostName, 'Skipped without PITTER_E2E_HOST')
test.describe.configure({ mode: 'serial' })
test.setTimeout(180_000)

const suffix = Date.now().toString(36)
async function writer(name: string) {
  const checkout = await found(name)
  if (!checkout) throw Error('No test worktree.')
  return (file: string, text: string) => writeFile(join(checkout.path, file), text)
}
async function create(p: Page, name: string) {
  await p.getByRole('button', { name: `New worktree in ${REPO}` }).click({ timeout: 20_000 })
  const dialog = p.getByRole('dialog', { name: 'New worktree' })
  await expect(dialog.getByRole('textbox', { name: 'Base branch' })).toHaveValue(/^ma/, { timeout: 20_000 })
  await dialog.getByLabel('Name', { exact: true }).fill(name)
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(p.getByText('Start agent')).toBeVisible({ timeout: 60_000 })
  expect(await found(name)).toBeTruthy()
}
const row = (p: Page, name: string) => p.locator('[data-kind="worktree"]').filter({ hasText: name })
const removeDialog = (p: Page) => p.getByRole('dialog', { name: 'Delete worktree' })
const expectRemoved = async (name: string, path: string) => {
  expect(await found(name)).toBeUndefined()
  expect(existsSync(path)).toBe(false)
}

test('creates from the Mac window, does not delete if it changes during confirmation, and deletes after confirming again', async ({
  page: wide,
}) => {
  const name = `${E2E_SCRATCH}w${suffix}`
  await wide.goto(E2E_URL)
  await create(wide, name)
  const { path } = (await found(name))!

  if (process.env.PITTER_E2E_AGENT === '1') {
    await wide.getByRole('menuitem', { name: /Claude Code/ }).click()
    const box = wide.locator('[data-composer] textarea')
    await box.fill('Create a file named made.txt containing the word one. Then reply with only: DONE-42')
    await box.press('Enter')
    await expect(wide.locator('[data-item="answer"]').filter({ hasText: 'DONE-42' })).toBeVisible({ timeout: 120_000 })
  } else await wide.keyboard.press('Escape')
  const write = await writer(name)
  if (process.env.PITTER_E2E_AGENT !== '1') await write('made.txt', 'one')
  await expect(row(wide, name)).toBeVisible()

  await row(wide, name).getByText(name).click({ button: 'right' })
  await wide.getByRole('menuitem', { name: 'Delete worktree' }).click()
  const dialog = removeDialog(wide)
  await expect(dialog.getByText('1 uncommitted files will be lost')).toBeVisible({ timeout: 20_000 })
  await dialog.getByRole('textbox').fill(name)
  // The file count is the same and only the content changes.
  await write('made.txt', 'two')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog.getByText('Something changed. Please review it again.')).toBeVisible({ timeout: 20_000 })
  await expect(dialog.getByRole('textbox')).toHaveValue('')
  expect(await found(name)).toBeTruthy()

  await dialog.getByRole('checkbox').check()
  await expect(dialog.getByText('This branch has never been pushed')).toBeVisible()
  await dialog.getByRole('textbox').fill(name)
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toBeHidden({ timeout: 90_000 })
  await expect(row(wide, name)).toHaveCount(0, { timeout: 15_000 })
  await expect(wide.locator('[data-tab]')).toHaveCount(0)
  // A closed session does not remain as 'another session'.
  await expect(wide.locator('[data-kind="agent"]:not([data-session^="empty-"])')).toHaveCount(0, { timeout: 30_000 })
  await expect(wide.locator('[data-rect="notices"]')).toHaveCount(0)
  await expectRemoved(name, path)
})

test('an unlocked phone cannot create or remove a local checkout', async ({ request }) => {
  const phone = await unlockedPhone(request)
  const scratch = await scratchCheckout()
  const name = E2E_SCRATCH + 'p' + suffix
  const create = await phone.post('/worktrees', { name, baseBranch: 'main', requestId: name })
  expect(create.status()).toBe(403)
  expect(await create.json()).toMatchObject({ code: 'forbidden' })
  expect(await found(name)).toBeUndefined()
  const remove = await phone.post('/worktrees/remove', {
    worktree: scratch.id,
    token: 'test',
    force: true,
    deleteBranch: false,
  })
  expect(remove.status()).toBe(403)
  expect(await remove.json()).toMatchObject({ code: 'forbidden' })
  expect((await scratchCheckout()).path).toBe(scratch.path)
  expect(existsSync(scratch.path)).toBe(true)
})
