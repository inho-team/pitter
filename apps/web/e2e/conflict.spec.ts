import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, scratchCheckout } from './local-project.js'
import { expect, test } from '@playwright/test'
import { E2E_SCRATCH, E2E_URL } from './real-env.js'

// Resolves a rebase conflict with a real server and continues. Commits only in the test worktree.
const hostName = process.env.PITTER_E2E_HOST
test.skip(!hostName, 'Skipped without PITTER_E2E_HOST')
test.setTimeout(150_000)
test.use({ actionTimeout: 30_000 })

test('resolves a rebase conflict and continues', async ({ page }) => {
  const { path, branch } = await scratchCheckout()
  const run = (...args: string[]) => git(path, ...args)
  const filePath = join(path, 'fight.txt')
  const commit = (text: string) => {
    writeFileSync(filePath, text + '\n')
    run('add', 'fight.txt')
    run('commit', '-m', 'test: ' + text)
    return run('rev-parse', 'HEAD')
  }
  const base = commit('base')
  run('switch', '--detach', base)
  const side = commit('side')
  run('switch', branch)
  const mine = commit('mine')
  expect(() => run('rebase', side)).toThrow()
  expect(run('diff', '--name-only', '--diff-filter=U')).toBe('fight.txt')

  await page.goto(E2E_URL)
  await page.locator('[data-kind="worktree"]', { hasText: E2E_SCRATCH }).first().click({ timeout: 20_000 })
  await page.getByRole('tab', { name: /^Git/ }).click()
  const bar = page.getByRole('region', { name: 'Rebase stopped' })
  const file = bar.locator('[data-conflict="fight.txt"]')
  await file.getByRole('button', { name: 'Mark resolved', exact: true }).click()
  await expect(file.getByText(/still has conflict markers/)).toBeVisible()
  expect(run('diff', '--name-only', '--diff-filter=U')).toBe('fight.txt')

  await file.getByRole('button', { name: 'Open file' }).click()
  const editor = page.getByRole('textbox', { name: 'fight.txt editor' })
  await expect(editor).toBeFocused()
  await expect(page.locator('.cm-activeLine')).toHaveText(/^<<<<<<< /)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('both')
  await page.keyboard.press('ControlOrMeta+s')
  await expect(page.getByText('fight.txt · Editing')).toBeVisible()
  await file.getByRole('button', { name: 'Mark resolved', exact: true }).click()
  await expect(file).toHaveCount(0)
  await bar.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('✓ Finished')).toBeVisible()
  await expect(bar).toHaveCount(0)

  expect(run('branch', '--show-current')).toBe(branch)
  expect(run('status', '--porcelain', '--untracked-files=no')).toBe('')
  expect(run('rev-parse', 'HEAD')).not.toBe(mine)
  expect(run('rev-parse', 'HEAD^')).toBe(side)
  expect(readFileSync(filePath, 'utf8')).toBe('both')
})
