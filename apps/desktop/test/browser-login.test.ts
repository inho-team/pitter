import { _electron as electron, type ElectronApplication } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, onTestFinished, test } from 'vitest'
import { startSite } from './site.js'

// Copying and saving logins. Uses only fake logins of the test site and never calls the keychain.
const main = fileURLToPath(new URL('../out/main.mjs', import.meta.url))
// A failed restart must not leave the next case with a closed app or a different site's saved login.
async function browser() {
  const site = await startSite()
  const other = site.url.replace('127.0.0.1', 'localhost')
  const userData = mkdtempSync(join(tmpdir(), 'krill-browser-test-'))
  let app: ElectronApplication
  let finished = false
  onTestFinished(async () => {
    finished = true
    try {
      await app?.close()
    } finally {
      await site.close()
      rmSync(userData, { recursive: true, force: true, maxRetries: 5 })
    }
  })
  const launch = async (cipher = '1') => {
    if (finished) throw new Error('The test has finished.')
    app = await electron.launch({
      args: [main],
      env: { ...process.env, PITTER_USER_DATA: userData, PITTER_TEST_HIDDEN: '1', PITTER_TEST_CIPHER: cipher },
    })
    if (finished) return app.close()
    await (await app.firstWindow()).waitForSelector('.titlebar-left', { timeout: 30_000 })
  }
  await launch()

  /** Opens it in my tab, reads the title, and closes it. */
  async function mine(url: string) {
    const id = await app.evaluate((_e, u) => globalThis.pitterBrowser.openMine(u).id, url)
    const page = () => app.evaluate((_e, i) => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === i), id)
    await expect.poll(async () => (await page())?.loading).toBe(false)
    const title = (await page())!.title
    await app.evaluate((_e, i) => globalThis.pitterBrowser.closePage(i), id)
    return title
  }
  const create = () => app.evaluate(() => globalThis.pitterAgents.create({ name: 'Test' }).id)
  /** Opens an address in the space and reads the title. */
  const look = (id: string, url: string) =>
    app.evaluate(
      async (_e, a) => {
        const { pitterAgents: agents } = globalThis
        const run = agents.start(a.id)
        try {
          const { page } = await agents.act(run.id, { open: a.url })
          const r = await agents.act(run.id, { page: page!, action: { do: 'evaluate', code: 'document.title' } })
          await agents.act(run.id, { close: page! })
          return String(r.receipt.value)
        } finally {
          run.end()
        }
      },
      { id, url },
    )
  const approve = (id: string, target: string) =>
    app.evaluate(
      async (_e, a) => {
        const { pitterAgents: agents, pitterBrowser: browser } = globalThis
        agents.login(a.id, a.target)
        await agents.answer(a.id, browser.snapshot().spaces.find((s) => s.id === a.id)!.ask!.id, true)
        return (await agents.wait(a.id, 0, new AbortController().signal)).answer
      },
      { id, target },
    )
  const finish = (id: string) => app.evaluate((_e, i) => globalThis.pitterAgents.finish(i), id)

  /** Runs inside my tab while keeping it open. */
  const inMine = (url: string, code: string) =>
    app.evaluate(
      async ({ webContents }, a) => {
        const { id } = globalThis.pitterBrowser.openMine(a.url)
        const page = () => globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === id)!
        while (page().loading) await new Promise((r) => setTimeout(r, 20))
        // Change it after the save from opening has finished.
        await new Promise((r) => setTimeout(r, 2500))
        const wc = webContents.getAllWebContents().find((w) => w.getURL() === a.url)!
        void wc.executeJavaScript(a.code).catch(() => {})
        await new Promise((r) => setTimeout(r, 100))
        return id
      },
      { url, code },
    )
  const restart = async (cipher?: string) => {
    await app.close()
    await launch(cipher)
  }

  return { site, other, userData, current: () => app, mine, create, look, approve, finish, restart, inMine }
}

test('only logins of approved sites go in, and only into the approved space', async () => {
  const { site, other, mine, create, look, approve, finish } = await browser()
  await mine(`${site.url}/login?as=alice`)
  await mine(`${other}/login?as=bob`)
  const [a, b] = [await create(), await create()]
  expect(await look(a, `${site.url}/me`)).toBe('none none')
  const hits = site.hits.length
  expect(await approve(a, site.url)).toEqual({ kind: 'login', site: '127.0.0.1', empty: false })
  // Does not call the site while copying.
  expect(site.hits.length).toBe(hits)
  expect(await look(a, `${site.url}/me`)).toBe('alice alice')
  expect(await look(a, `${other}/me`)).toBe('none none')
  expect(await look(b, `${site.url}/me`)).toBe('none none')
  // A login changed in the space does not come back to my browser.
  await look(a, `${site.url}/login?as=mallory`)
  expect(await mine(`${site.url}/me`)).toBe('alice alice')
  expect(await approve(b, 'https://none.example')).toMatchObject({ empty: true })
  await finish(a)
  await finish(b)
})

test('on return, saves only the chosen sites to my browser', async () => {
  const { site, other, current, mine, create, finish } = await browser()
  await mine(`${site.url}/login?as=alice`)
  await mine(`${other}/login?as=bob`)
  const id = await create()
  await current().evaluate(
    async (_e, a) => {
      const { pitterAgents: agents } = globalThis
      const run = agents.start(a.id)
      await agents.act(run.id, { open: `${a.other}/login?as=carol` })
      await agents.act(run.id, { open: `${a.url}/login?as=dave` })
      run.end()
      await agents.take(a.id)
      await agents.giveBack(a.id, 'localhost')
    },
    { id, other, url: site.url },
  )
  expect(await mine(`${other}/me`)).toBe('carol carol')
  expect(await mine(`${site.url}/me`)).toBe('alice alice')
  await finish(id)
})

test('my logins survive a restart, and their values are not readable in the file', async () => {
  const { site, other, userData, mine, create, approve, look, finish, restart } = await browser()
  await mine(`${site.url}/login?as=alice`)
  await mine(`${other}/login?as=carol`)
  await restart()
  const file = join(userData, 'browser-login')
  expect(statSync(file).mode & 0o777).toBe(0o600)
  expect(readFileSync(file).toString('latin1')).not.toMatch(/alice|carol|localhost/)
  expect(await mine(`${site.url}/me`)).toBe('alice alice')
  expect(await mine(`${other}/me`)).toBe('carol carol')
  // Sites not opened since the restart can be shared too.
  await restart()
  const id = await create()
  await approve(id, other)
  expect(await look(id, `${other}/me`)).toBe('carol carol')
  await finish(id)
}, 60_000)

test('logins saved without opening my tab survive a restart too', async () => {
  const { other, current, restart, create, mine } = await browser()
  await mine(`${other}/login?as=carol`)
  await restart()
  const id = await create()
  await current().evaluate(
    async (_e, a) => {
      const { pitterAgents: agents } = globalThis
      const run = agents.start(a.id)
      await agents.act(run.id, { open: `${a.other}/login?as=erin` })
      run.end()
      await agents.take(a.id)
      await agents.giveBack(a.id, 'localhost')
    },
    { id, other },
  )
  await restart()
  expect(await mine(`${other}/me`)).toBe('erin erin')
}, 60_000)

test('localStorage changed without navigating is saved on quit too', async () => {
  const { site, mine, inMine, restart } = await browser()
  await mine(`${site.url}/login?as=alice`)
  await inMine(`${site.url}/me`, "localStorage.token = 'frank'")
  await restart()
  expect(await mine(`${site.url}/me`)).toBe('alice frank')
}, 60_000)

test('saves the other logins even with a frozen tab', async () => {
  const { site, other, current, userData, inMine, mine } = await browser()
  const stuck = await inMine(`${site.url}/?t=stuck`, 'for (;;);')
  await mine(`${other}/login?as=grace`)
  const file = join(userData, 'browser-login')
  const text = () => Buffer.from(readFileSync(file).map((b) => b ^ 0x5a)).toString()
  await expect.poll(text, { timeout: 8000 }).toContain('grace')
  await current().evaluate(({ webContents }, i) => {
    for (const w of webContents.getAllWebContents()) if (w.getURL().includes('t=stuck')) w.forcefullyCrashRenderer()
    globalThis.pitterBrowser.closePage(i)
  }, stuck)
}, 60_000)

test('sites used while the key opens late do not lose their saved values', async () => {
  const { other, current, restart, mine } = await browser()
  await mine(`${other}/login?as=grace`)
  await restart('4000')
  // After 1.5 seconds it opens without logins first.
  await current().evaluate(async ({ webContents }, url) => {
    const { id } = globalThis.pitterBrowser.openMine(url)
    while (globalThis.pitterBrowser.snapshot().pages.find((p) => p.id === id)!.loading)
      await new Promise((r) => setTimeout(r, 20))
    const wc = webContents.getAllWebContents().find((w) => w.getURL() === url)!
    await wc.executeJavaScript("if (localStorage.token) throw new Error('Already open'); localStorage.theme = 'dark'")
    globalThis.pitterBrowser.closePage(id)
  }, `${other}/me`)
  await new Promise((r) => setTimeout(r, 4000))
  await restart()
  expect(await mine(`${other}/me`)).toBe('grace grace')
}, 60_000)
