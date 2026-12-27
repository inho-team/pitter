import { existsSync, mkdirSync, cpSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { test } from './fixture.js'
const root = fileURLToPath(new URL('../../../../', import.meta.url))
test.skip(process.env.PITTER_WEBKIT !== '1', 'Opt in with PITTER_WEBKIT=1 and Playwright WebKit installed.')

test.use({
  browserName: 'webkit',
  permissions: [],
  launchOptions: { args: [] },
  hasTouch: true,
  isMobile: true,
  viewport: { width: 390, height: 844 },
})
test('Korean phone can switch Studio modes and review proposals', async ({ app, page }, info) => {
  test.setTimeout(60000)
  const source = join(root, 'packages/video-engine/examples/milling-studio')
  test.skip(
    !existsSync(join(source, 'audio/n12.wav')) || !existsSync(join(root, 'packages/video-engine/out/bin/vengine')),
    'Prepare milling-studio and build vengine.',
  )
  const dir = join(app.dir, '밀링 실습')
  mkdirSync(dir)
  for (const part of ['episode.json', 'milling.glb', 'audio'])
    cpSync(join(source, part), join(dir, part), { recursive: true })
  const episode = join(dir, 'episode.json')
  const { project } = await app.local('video/studio', { action: 'open', episode })
  const { port } = await app.local('remote', { enabled: true }, 'PATCH')
  const { code } = await app.local('remote/code')
  await page.goto('http://127.0.0.1:' + port + '/pair?code=' + code + '&lang=ko')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.getByLabel('이 폰 이름').fill('Studio WebKit')
  await button('이 폰 등록').tap()
  await button('스페이스').tap()
  await button('스튜디오').tap()
  await page.locator('.st-recent').first().tap()
  await expect(page.getByAltText('엔진 미리보기')).toBeVisible({ timeout: 15000 })
  await page.locator('.st-switch').tap()
  await expect(page.getByLabel('프로젝트 경로')).toBeVisible()
  await page.locator('.st-switch').tap()
  await button('게임').tap()
  await expect(page.locator('.game-studio input[type=file]')).toHaveCount(3)
  await button('3D').tap()
  await expect(page.locator('.st-toolbar button[aria-pressed=true]')).toHaveText('3D')
  await button('영상').tap()
  await app.local('video/studio', {
    action: 'propose',
    actor: '편집',
    episode,
    revision: project.revision,
    edit: { target: 'scene', index: 1, field: 'background', value: '#CCDAEA' },
  })
  await page.locator('.st-actors button').tap()
  await expect(page.locator('.st-screen')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 })
  await expect(page.locator('.st-scenes canvas[data-ready]').nth(2)).toBeVisible({ timeout: 15000 })
  await page.screenshot({ path: info.outputPath('webkit-ko.png') })
  await page.setViewportSize({ width: 320, height: 640 })
  expect(await page.locator('.studio').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.locator('.st-inspect article').getByRole('button', { name: '거절' }).tap()
  await expect(page.locator('.st-inspect article')).toHaveCount(0)
})
