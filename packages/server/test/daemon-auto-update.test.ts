import { tokenBox } from './token-box.js'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test, vi } from 'vitest'
import { autoUpdateDaemons } from '../src/hosts/daemon-auto-update.js'
import { DaemonLinks } from '../src/hosts/daemon-links.js'
import { openStore } from '../src/storage/store.js'
import { fakeDaemon } from './fake-daemon.js'

const until = (f: () => void) => vi.waitFor(f, { timeout: 8000, interval: 10 })

async function setup(builds: { ours?: number; theirs?: number }, { signed = true } = {}) {
  const daemonFile = join(mkdtempSync(join(tmpdir(), 'krill-app-')), 'daemon.mjs')
  writeFileSync(daemonFile, `// krill-daemon${builds.ours === undefined ? '' : ` build=${builds.ours}`}\n// new`)
  writeFileSync(daemonFile + '.sig', Buffer.alloc(64, 1).toString('base64'))
  const daemon = await fakeDaemon()
  Object.assign(daemon.state, { signedUpdates: signed, app: '000000000000', build: builds.theirs })
  const store = openStore(mkdtempSync(join(tmpdir(), 'krill-links-')))
  const open = () => new DaemonLinks(store, () => undefined, daemonFile, 300, tokenBox)
  const links = open()
  onTestFinished(async () => {
    links.stop()
    await daemon.stop()
  })
  await links.link('h1', daemon.codeText())
  await until(() => expect(links.get('h1')?.state).toBe('connected'))
  return { daemon, links, open }
}

test.each([
  ['newer', { ours: 200, theirs: 100 }, ['h1']],
  ['the same', { ours: 200, theirs: 200 }, []],
  ['older', { ours: 100, theirs: 200 }, []],
  ['without a number', { theirs: 100 }, []],
  ['compared to a daemon without a number', { ours: 200 }, []],
])('the daemon in the app is %s', async (_, builds, expected) => {
  expect((await setup(builds)).links.outdated()).toEqual(expected)
})

test('leaves alone a daemon without signed updates and one whose screen is open', async () => {
  expect((await setup({ ours: 200, theirs: 100 }, { signed: false })).links.outdated()).toEqual([])
  const { links } = await setup({ ours: 200, theirs: 100 })
  const screen = links.openScreen('h1')!
  screen.on('error', () => undefined)
  expect(links.outdated()).toEqual([])
  screen.terminate()
  await until(() => expect(links.outdated()).toEqual(['h1']))
})

test('a skipped version stays skipped after a restart', async () => {
  const { links, open } = await setup({ ours: 200, theirs: 100 })
  links.skip('h1')
  expect(links.outdated()).toEqual([])
  links.stop()
  const again = open()
  onTestFinished(() => again.stop())
  await again.start()
  await until(() => expect(again.get('h1')?.state).toBe('connected'))
  expect(again.updateState('h1')).toBe('available')
  expect(again.outdated()).toEqual([])
})

function fakeLinks(ids: string[], update: (id: string) => Promise<void>) {
  const left = new Set(ids)
  return {
    outdated: () => [...left],
    update: vi.fn(async (id: string) => {
      await update(id)
      left.delete(id)
    }),
    skip: vi.fn((id: string) => void left.delete(id)),
  }
}
function run(links: ReturnType<typeof fakeLinks>, over: Partial<Parameters<typeof autoUpdateDaemons>[0]> = {}) {
  const stop = autoUpdateDaemons({ links, enabled: () => true, busy: () => false, log: () => {}, everyMs: 5, ...over })
  onTestFinished(stop)
  return stop
}
const later = () => new Promise((r) => setTimeout(r, 60))

test('does nothing while the setting is off', async () => {
  const links = fakeLinks(['a'], async () => {})
  let on = false
  run(links, { enabled: () => on })
  await later()
  expect(links.update).not.toHaveBeenCalled()
  on = true
  await until(() => expect(links.update).toHaveBeenCalledExactlyOnceWith('a'))
})

test('waits for a busy device without holding up the others', async () => {
  const links = fakeLinks(['a', 'b'], async () => {})
  let busy = true
  run(links, { busy: (id) => id === 'a' && busy })
  await until(() => expect(links.update).toHaveBeenCalledExactlyOnceWith('b'))
  await later()
  expect(links.update).toHaveBeenCalledOnce()
  busy = false
  await until(() => expect(links.update).toHaveBeenLastCalledWith('a'))
})

test('tries a failed update once and goes on to the next device', async () => {
  const links = fakeLinks(['a', 'b'], async (id) => {
    if (id === 'a') throw new Error('refused')
  })
  const log = vi.fn()
  run(links, { log })
  await until(() => expect(links.update).toHaveBeenCalledWith('b'))
  await later()
  expect(links.update).toHaveBeenCalledTimes(2)
  expect(links.skip).toHaveBeenCalledExactlyOnceWith('a')
  expect(log).toHaveBeenCalledOnce()
})

test('updates one device at a time and stops with the server', async () => {
  let release = () => {}
  const links = fakeLinks(['a', 'b'], () => new Promise((done) => (release = done)))
  const stop = run(links)
  await until(() => expect(links.update).toHaveBeenCalledOnce())
  await later()
  expect(links.update).toHaveBeenCalledOnce()
  stop()
  release()
  await later()
  expect(links.update).toHaveBeenCalledOnce()
})
