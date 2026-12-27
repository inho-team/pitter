import { rm } from 'node:fs/promises'
import { decodeDeviceFrame, type ScreenInput, type ScreenStatus } from '@pitter/protocol'
import { afterAll } from 'vitest'
import { ScreenHub, type ScreenHubOptions } from '../src/screen-module/hub.js'
import { FakeLauncher } from './fake-helper.js'
import { testDir, waitFor } from './helpers.js'

/** Times that keep things from happening by themselves in tests. */
export const NEVER = 600_000
export const CLICK: ScreenInput = { type: 'pointer', x: 0.5, y: 0.5, buttons: 1, clicks: 1 }
export const LIVE: ScreenStatus = { type: 'status', state: 'live', width: 1920, height: 1080, canControl: true }
export const STARTING: ScreenStatus = { type: 'status', state: 'starting' }
export const FAILED: ScreenStatus = { type: 'status', state: 'error', code: 'helper_failed' }
export const NO_SCREEN: ScreenStatus = { type: 'status', state: 'error', code: 'no_screen_permission' }

export const until = (check: () => boolean) => waitFor(() => check() || Promise.reject(new Error(`waiting: ${check}`)))

/** Tests run concurrently, so cleanup is collected and done at the end. */
export const cleanups: (() => Promise<void>)[] = []
afterAll(async () => {
  for (const clean of cleanups) await clean()
})

type Extra = Partial<ScreenHubOptions> & { run?: (launcher: FakeLauncher) => Promise<void> }

export async function setup({ run, ...opts }: Extra = {}) {
  const dir = testDir()
  const launcher: FakeLauncher = new FakeLauncher(dir, run && (() => run(launcher)))
  const logs: string[] = []
  const hub = new ScreenHub({
    dir,
    launcher,
    log: (line) => logs.push(line),
    idleMs: NEVER,
    restartMs: 10,
    keyframeMs: 0,
    holdMs: NEVER,
    ...opts,
  })
  cleanups.push(async () => {
    await hub.close()
    for (const h of launcher.helpers) h.quit()
    await rm(dir, { recursive: true, force: true })
  })
  await hub.listen()
  return { dir, launcher, logs, hub, watch: () => watch(hub) }
}

/** A screen that collects what it receives. */
function watch(hub: ScreenHub) {
  const got = {
    statuses: [] as ScreenStatus[],
    kinds: [] as number[],
    /** In the order received. The name for states, the kind for frames. */
    order: [] as (string | number)[],
    closed: [] as number[],
  }
  const handle = hub.add({
    send: (data) => {
      if (data instanceof Uint8Array) {
        const { kind } = decodeDeviceFrame(new Uint8Array(data).buffer)
        got.kinds.push(kind)
        got.order.push(kind)
      } else {
        got.statuses.push(data)
        got.order.push(data.state)
      }
    },
    close: (code) => got.closed.push(code),
  })
  return {
    ...got,
    ...handle,
    ack: (frames: number) => handle.input({ type: 'ack', frames }),
    last: () => got.statuses.at(-1),
    live: () => until(() => got.statuses.at(-1)?.state === 'live'),
    shown: () => got.kinds.filter((k) => k !== 2).length,
  }
}
export const deltas = (n: number) => Array<4>(n).fill(4)
