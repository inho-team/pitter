import { proof } from '../../../../packages/server/test/socket-ticket.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, mkdirSync, cpSync, copyFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { test } from './fixture.js'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
test('Studio previews the engine timeline and reviews a CLI proposal', async ({ page, app }, info) => {
  test.setTimeout(90000)
  test.skip(!existsSync(join(root, 'packages/video-engine/out/bin/vengine')), 'Build vengine first.')
  const episode = join(app.dir, 'episode.json')
  copyFileSync(join(root, 'packages/video-engine/examples/hello/episode.json'), episode)
  const original = readFileSync(episode, 'utf8')
  const cli = async (action: string, ...args: string[]) => {
    const result = await promisify(execFile)(
      process.execPath,
      ['--import', 'tsx', 'packages/cli/src/main.ts', 'video', 'studio', action, episode, ...args, '--json'],
      { cwd: root, env: { ...process.env, PITTER_USER_DATA: app.dir, PITTER_CONNECTION: '', KRILL_CONNECTION: '' } },
    )
    return JSON.parse(result.stdout)
  }
  await page.addInitScript(() => localStorage.setItem('pitter.advancedMode', 'true'))
  await page.goto(app.url)
  await page.getByRole('button', { name: 'Shared worktrees', expanded: false }).click()
  await page.locator('[data-kind="worktree"]').first().click()
  await page.locator('[data-new-tab]').click()
  await page.getByRole('menuitem', { name: 'Studio', exact: true }).click()
  await page.getByLabel('Episode path').fill(episode)
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  const img = page.getByAltText('Engine preview')
  await expect(img).toBeVisible({ timeout: 15000 })
  const { project } = await cli('open')
  const clips = page.locator('.st-scene-track button')
  await clips.first().dragTo(clips.nth(1))
  await expect.poll(() => JSON.parse(readFileSync(episode, 'utf8')).lines[0].id).toBe('n02')
  await page.locator('.st-top').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => readFileSync(episode, 'utf8')).toBe(original)
  await cli(
    'propose',
    '--revision',
    project.revision,
    '--actor',
    'Director',
    '--target',
    'scene',
    '--index',
    '0',
    '--field',
    'heading',
    '--value',
    'First cut',
  )
  await expect(page.locator('.st-inspect ins')).toHaveText('First cut')
  expect(readFileSync(episode, 'utf8')).toBe(original)
  await page.getByRole('button', { name: 'Expand', exact: true }).click()
  await page.screenshot({ path: info.outputPath('studio.png') })
  await page.getByRole('button', { name: 'Accept', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'heading', exact: true })).toHaveValue('First cut')
  await page.locator('.st-top').getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => readFileSync(episode, 'utf8')).toBe(original)
  await page.getByRole('textbox', { name: 'heading', exact: true }).fill('Manual edit')
  await page.locator('.st-field').getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => readFileSync(episode, 'utf8')).toContain('Manual edit')
  await page.getByRole('button', { name: 'Render preview' }).click()
  await expect(page.locator('.studio video')).toBeVisible({ timeout: 45000 })
  await expect
    .poll(() => page.locator('.studio video').evaluate((v: HTMLVideoElement) => v.readyState))
    .toBeGreaterThan(0)
  await page.locator('.st-toolbar').getByRole('button', { name: '3D', exact: true }).click()
  await expect(page.getByRole('heading', { name: '3D scenes' })).toBeVisible()
  await page.locator('.st-toolbar').getByRole('button', { name: 'Game', exact: true }).click()
  await expect(page.locator('.game-studio input[type=file]')).toHaveCount(3)
  await expect(page.getByRole('button', { name: 'Choose Unity project' })).toHaveCount(0)
  await page.locator('.st-toolbar').getByRole('button', { name: 'Video', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'heading', exact: true })).toHaveValue('Manual edit')
  await page.keyboard.press('Escape')
  await expect(page.locator('.studio')).toHaveAttribute('data-wide', 'false')
})

test('Milling Studio compares an MCP edit against the original and renders the 60 second cut', async ({
  page,
  app,
}, info) => {
  test.setTimeout(180000)
  const source = join(root, 'packages/video-engine/examples/milling-studio')
  test.skip(
    !existsSync(join(source, 'audio/n12.wav')) || !existsSync(join(root, 'packages/video-engine/out/bin/vengine')),
    'Prepare milling-studio and build vengine.',
  )
  const dir = join(app.dir, 'milling-studio')
  const episode = join(dir, 'episode.json')
  mkdirSync(dir)
  for (const part of ['episode.json', 'milling.glb', 'audio'])
    cpSync(join(source, part), join(dir, part), { recursive: true })
  const original = readFileSync(episode, 'utf8')
  await page.addInitScript(() => localStorage.setItem('pitter.advancedMode', 'true'))
  await page.goto(app.url.replace('lang=en', 'lang=ko'))
  await page.getByRole('button', { name: '공유 워크트리', expanded: false }).click()
  await page.locator('[data-kind="worktree"]').first().click()
  await page.locator('[data-new-tab]').click()
  await page.getByRole('menuitem', { name: '스튜디오', exact: true }).click()
  await page.getByText('고급: 파일 경로로 열기').click()
  await page.getByLabel('프로젝트 경로').fill(episode)
  await page.locator('.st-path button').click()
  await page.locator('.st-toolbar button').last().click()
  await expect(page.getByAltText('엔진 미리보기')).toBeVisible({ timeout: 15000 })
  await expect(page.locator('.st-tracks svg')).toHaveCount(12)
  await page.locator('.st-scenes button').nth(1).click()
  await expect(page.locator('.st-screen')).toHaveAttribute('aria-busy', 'false')
  const before = await page.locator('.st-screen img').getAttribute('src')
  const cli = async (name: string, args: object) => {
    const child = execFile(
      process.execPath,
      ['--import', 'tsx', 'packages/cli/src/main.ts', 'video', 'studio', 'mcp'],
      { cwd: root, env: { ...process.env, PITTER_USER_DATA: app.dir, PITTER_CONNECTION: '', KRILL_CONNECTION: '' } },
    )
    child.stdin!.end(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: { episode, ...args } },
      }) + '\n',
    )
    let response = ''
    for await (const chunk of child.stdout!) response += chunk
    const result = JSON.parse(response).result
    expect(result.isError).toBeFalsy()
    return JSON.parse(result.content[0].text)
  }
  const { project } = await cli('studio_open', {})
  expect(project.totalSecs).toBeCloseTo(60)
  await cli('studio_cursor', { actor: 'Camera', revision: project.revision, at: 44 })
  await expect(page.locator('.st-actors')).toContainText('Camera')
  const camera = JSON.parse(project.scenes[1].camera_path)
  camera.keys[0].fov_y = 46
  await cli('studio_cursor', {
    actor: 'Camera',
    revision: project.revision,
    at: 10,
    edit: { target: 'scene', index: 1, field: 'camera_path', value: JSON.stringify(camera) },
  })
  await expect(page.locator('.st-actors')).toContainText('46°')
  await page.locator('.st-actors button').click()
  await expect(page.locator('.st-watching')).toContainText('46°')
  await expect(page.locator('.st-screen')).toHaveAttribute('aria-busy', 'false', { timeout: 15000 })
  expect(await page.locator('.st-screen img').getAttribute('src')).not.toEqual(before)
  const draft = { target: 'line', index: 2, field: 'narration', value: '공구가 이동합니다.' }
  await cli('studio_cursor', { actor: 'Script', revision: project.revision, at: 11, edit: draft })
  await expect(page.locator('.st-live-pin')).toHaveCount(2)
  await expect(page.locator('.st-field-draft')).toHaveCount(2)
  await page.locator('.st-actors button').filter({ hasText: 'Script' }).click()
  await expect(page.locator('.st-watching')).toContainText(draft.value)
  await cli('studio_cursor', {
    actor: 'Script',
    revision: project.revision,
    at: 21,
    edit: { ...draft, index: 4, value: '다음 줄로 이동합니다.' },
  })
  await expect(page.locator('.st-transport output')).toHaveText('00:21.00')
  await expect(page.locator('.st-watching')).toContainText('다음 줄로 이동합니다.')
  await cli('studio_cursor', {
    actor: 'Editor',
    revision: project.revision,
    at: 0,
    edit: { target: 'scene', index: 0, field: 'order', value: '2' },
  })
  await expect(page.locator('.st-live-move')).toHaveText('1 → 3')
  await expect(page.locator('.st-inspect article')).toHaveCount(0)
  await page.screenshot({ path: info.outputPath('desktop-live.png') })
  await page.locator('.st-scenes button').nth(1).click()
  await expect(page.locator('.st-watching')).toHaveCount(0)
  await cli('studio_propose', {
    actor: 'Color',
    revision: project.revision,
    edit: { index: 1, target: 'scene', field: 'background', value: '#CCDAEA' },
  })
  await cli('studio_propose', {
    actor: 'Script',
    revision: project.revision,
    edit: { index: 4, target: 'line', field: 'narration', value: '공구가 다음 줄로 이동합니다.' },
  })
  await expect(page.locator('.st-inspect article')).toHaveCount(2)
  await page.locator('.st-inspect article').first().getByRole('button', { name: '미리보기' }).click()
  await expect(page.locator('.st-screen')).toHaveAttribute('aria-busy', 'false')
  expect((await page.locator('.st-screen img').getAttribute('src')) !== before).toBeTruthy()
  expect(readFileSync(episode, 'utf8')).toBe(original)
  await expect(page.locator('.st-scenes canvas[data-ready]')).toHaveCount(6, { timeout: 15000 })
  await page.screenshot({ path: info.outputPath('milling.png') })
  await page.locator('.st-inspect article').last().getByRole('button', { name: '거절' }).click()
  await page.locator('.st-inspect article').first().getByRole('button', { name: '승인' }).click()
  await expect(page.locator('.st-inspect article')).toHaveCount(0)
  const updated = JSON.parse(readFileSync(episode, 'utf8'))
  expect(updated.scenes[1].background).toBe('#CCDAEA')
  expect(updated.lines).toEqual(JSON.parse(original).lines)
  await page.locator('.st-camera select').selectOption('1')
  await page.getByLabel('eye Z').fill('82')
  await page.locator('.st-camera .st-primary').click()
  await expect.poll(() => JSON.parse(readFileSync(episode, 'utf8')).scenes[1].camera_path.keys[1].eye[2]).toBe(82)
  await page.locator('.st-top .st-primary').click()
  await expect(page.locator('.studio video')).toBeVisible({ timeout: 135000 })
  await expect
    .poll(() => page.locator('.studio video').evaluate((v: HTMLVideoElement) => v.duration))
    .toBeCloseTo(60, 1)
})

test.describe('Paired Studio', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } })
  test('phone opens a desktop project and moves two recorded lines with one touch drag', async ({
    page,
    app,
  }, info) => {
    test.setTimeout(60000)
    const source = join(root, 'packages/video-engine/examples/milling-studio')
    test.skip(
      !existsSync(join(source, 'audio/n12.wav')) || !existsSync(join(root, 'packages/video-engine/out/bin/vengine')),
      'Prepare milling-studio and build vengine.',
    )
    const dir = join(app.dir, 'milling-studio')
    mkdirSync(dir)
    for (const part of ['episode.json', 'milling.glb', 'audio'])
      cpSync(join(source, part), join(dir, part), { recursive: true })
    const episode = join(dir, 'episode.json')
    const original = readFileSync(episode, 'utf8')
    const { project } = await app.local('video/studio', { action: 'open', episode })
    const { port } = await app.local('remote', { enabled: true }, 'PATCH')
    const { code } = await app.local('remote/code')
    await page.goto('http://127.0.0.1:' + port + '/pair?code=' + code + '&lang=en')
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.getByLabel('Name of this phone').fill('Studio phone')
    await button('Add this phone').tap()
    await button('Spaces').tap()
    await button('Studio').tap()
    await page.locator('.st-recent').filter({ hasText: 'milling-studio' }).first().tap()
    await expect(page.getByAltText('Engine preview')).toBeVisible({ timeout: 15000 })
    await app.local('video/studio', { action: 'cursor', episode, revision: project.revision, actor: 'Camera', at: 15 })
    await page.locator('.st-actors button').tap()
    await expect(page.locator('.st-screen')).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('.st-transport output')).toHaveText('00:15.00')
    await page.screenshot({ path: info.outputPath('phone.png') })
    expect(await page.locator('.studio').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
    const scenes = page.locator('.st-scene-track button')
    await scenes.first().scrollIntoViewIfNeeded()
    const a = (await scenes.first().boundingBox())!
    const b = (await scenes.nth(1).boundingBox())!
    const touch = await page.context().newCDPSession(page)
    const x = a.x + a.width / 2,
      y = a.y + a.height / 2
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: b.x + b.width / 2, y }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect
      .poll(() =>
        JSON.parse(readFileSync(episode, 'utf8'))
          .lines.slice(0, 4)
          .map((l: { id: string }) => l.id),
      )
      .toEqual(['n03', 'n04', 'n01', 'n02'])
    await page.locator('.st-top').getByRole('button', { name: 'Undo' }).tap()
    await expect.poll(() => readFileSync(episode, 'utf8'), { timeout: 20000 }).toBe(original)
  })
})

test('embedded Studio opens with a scoped ticket and keeps the editor when viewing renders', async ({ page, app }) => {
  test.setTimeout(90000)
  const { port } = await app.local('remote', { enabled: true }, 'PATCH')
  const { code } = await app.local('remote/code')
  const base = 'http://127.0.0.1:' + port
  const { token } = await (
    await page.request.post(base + '/api/v1/pair', {
      headers: { dpop: proof(base + '/api/v1/pair') },
      data: { code, name: 'Embedded Studio', client: 'app' },
    })
  ).json()
  const { ticket } = await (
    await page.request.post(base + '/api/v1/video/studio-ticket', {
      headers: { authorization: 'Bearer ' + token, dpop: proof(base + '/api/v1/video/studio-ticket') },
    })
  ).json()
  await page.route('**/studio?lang=en', (route) =>
    route.continue({ headers: { ...route.request().headers(), 'X-Pitter-Studio': ticket } }),
  )
  const sockets: string[] = []
  page.on('websocket', (ws) => sockets.push(ws.url()))
  await page.setViewportSize({ width: 390, height: 780 })
  await page.goto(base + '/studio?lang=en')
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('Game').click()
  await expect(page.locator('.game-studio input[type=file]')).toHaveCount(3)
  await button('3D').click()
  await expect(page.locator('.scene-note')).toBeVisible()
  await button('Renders').click()
  await button('← Studio').click()
  await expect(button('3D')).toHaveAttribute('aria-pressed', 'true')
  expect(sockets).toEqual([])
})
