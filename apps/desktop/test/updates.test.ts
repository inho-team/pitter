import { build } from 'esbuild'
import electron from 'electron'
import { spawn } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, onTestFinished, test } from 'vitest'

// The server is in the app's main process. Checks in real Electron that it answers while an update dialog is open.
type State = {
  asked: number
  completed: number
  external: number
  answers: number[]
  told: string[]
  opened: number
  received: number
  news: unknown
  raised: number
  visible: boolean
}
let dir: string
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pitter-updates-'))
  writeFileSync(join(dir, 'package.json'), '{"name":"updates-test","version":"0.0.1","main":"main.cjs"}')
  await build({
    entryPoints: [fileURLToPath(new URL('./updates-app.ts', import.meta.url))],
    outfile: join(dir, 'main.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
  })
})
afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))

async function start() {
  const data = mkdtempSync(join(tmpdir(), 'pitter-updates-data-'))
  const app = spawn(electron as unknown as string, [dir], {
    env: { ...process.env, PITTER_USER_DATA: data },
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  const exited = new Promise<void>((r) => app.once('exit', () => r()))
  onTestFinished(async () => {
    app.kill('SIGKILL')
    await exited
    rmSync(data, { recursive: true, force: true, maxRetries: 5 })
  })
  const port = await new Promise<string>((ok, fail) => {
    createInterface(app.stdout).on('line', (l) => l.startsWith('port=') && ok(l.slice(5)))
    app.once('exit', () => fail(new Error('The test app ended first')))
  })
  const get = async (path = '/') =>
    (await (await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(5000) })).json()) as State
  return { get, exited, finalState: () => JSON.parse(readFileSync(join(data, 'exit.json'), 'utf8')) as State }
}

/** Waits until the dialog appears, then checks that the server keeps answering while it is open. */
async function answersWhileAsking(get: (path?: string) => Promise<State>) {
  await expect.poll(async () => (await get()).asked).toBe(1)
  // The dialog attaches to the screen after asking. Watch until after it attaches.
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 250))
    expect(await get()).toMatchObject({ asked: 1, answers: [], visible: true })
  }
}

test.for([
  ['with no window'],
  ['with the window visible', '/open'],
  ['with the window hidden', '/open', '/hide'],
  ['with the window minimized', '/open', '/minimize'],
])('%s, the error dialog of a manual check does not stop the server', async ([, ...before]) => {
  const { get } = await start()
  for (const path of before) await get(path)
  await get('/fail')
  await get('/manual')
  await answersWhileAsking(get)
  // Closing the window ends it as if Close was chosen.
  await get('/close')
  // Windows can destroy the parent without resolving Electron's native dialog promise.
  await expect.poll(() => get()).toMatchObject({ visible: false, completed: 1, external: 0 })
  if (process.platform !== 'win32') await expect.poll(async () => (await get()).answers).toEqual([1])
  await get('/recover')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ completed: 2, asked: 1, news: { phase: 'available' } })
})

test('an automatic check shows no dialog and notifies once; clicking the notification shows the banner', async () => {
  const { get } = await start()
  await get('/auto')
  await expect.poll(async () => (await get()).told).toEqual(['새 버전이 있습니다.'])
  await get('/auto')
  await new Promise((r) => setTimeout(r, 300))
  expect(await get()).toMatchObject({ asked: 0, raised: 0, told: ['새 버전이 있습니다.'], visible: false })
  await get('/click')
  await expect.poll(() => get()).toMatchObject({ asked: 0, visible: true, news: { phase: 'available' } })
})

test('the app can quit while the update dialog is open', async () => {
  const { get, exited } = await start()
  await get('/fail')
  await get('/manual')
  await answersWhileAsking(get)
  await get('/quit')
  await exited
})

test('if the window disappears while asking, it ends as cancelled and can check again', async () => {
  const { get } = await start()
  await get('/fail')
  await get('/manual')
  await answersWhileAsking(get)
  await get('/destroy')
  await expect.poll(async () => (await get()).visible).toBe(false)
  await get('/manual')
  await expect.poll(async () => (await get()).asked).toBe(2)
  await get('/destroy')
  await get('/recover')
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ asked: 2, news: { phase: 'available' } })
})

test('a hidden window only opens when the download notification is clicked', async () => {
  const { get } = await start()
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ visible: true, news: { phase: 'available' } })
  await get('/hide')
  await expect.poll(async () => (await get()).visible).toBe(false)
  await get('/download')
  await expect
    .poll(() => get())
    .toMatchObject({ asked: 0, raised: 1, visible: false, news: { phase: 'verified' }, told: [expect.any(String)] })
  await get('/click')
  await expect.poll(() => get()).toMatchObject({ asked: 0, raised: 2, visible: true })
})

test('a visible manual download leaves the window in place without a dialog or OS notification', async () => {
  const { get } = await start()
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ news: { phase: 'available' } })
  await get('/download')
  await expect
    .poll(() => get())
    .toMatchObject({ asked: 0, raised: 1, told: [], visible: true, news: { phase: 'verified' } })
})

test('a visible automatic download only updates the banner', async () => {
  const { get } = await start()
  await get('/open')
  await get('/mode-auto')
  await get('/auto')
  await expect
    .poll(() => get())
    .toMatchObject({ asked: 0, raised: 1, told: [], opened: 0, news: { phase: 'verified' } })
})

test('a verified installer is reused and opened only after explicit consent', async () => {
  const { get, exited, finalState } = await start()
  await get('/mode-auto')
  await get('/auto')
  await expect
    .poll(() => get())
    .toMatchObject({ news: { version: '99.0.0', phase: 'verified' }, received: 1, opened: 0 })
  await get('/manual')
  await expect.poll(() => get()).toMatchObject({ visible: true, received: 1, opened: 0 })
  await get('/install')
  if (process.platform === 'win32') {
    await exited
    expect(finalState()).toMatchObject({ asked: 0, opened: 1, received: 1 })
  } else {
    await expect.poll(() => get()).toMatchObject({ asked: 1, opened: 1, received: 1 })
  }
})

test('a changed download returns to available and reports the failure without blocking the server', async () => {
  const { get } = await start()
  await get('/mode-auto')
  await get('/auto')
  await expect.poll(() => get()).toMatchObject({ news: { phase: 'verified' } })
  await get('/spoil')
  await get('/install')
  await answersWhileAsking(get)
  expect(await get()).toMatchObject({ news: { phase: 'available' }, opened: 0, received: 1 })
})
