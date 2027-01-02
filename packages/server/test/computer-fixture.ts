import type { WindowTarget, RunningApp, WindowState, NativeControl } from '../src/computer/local-computer.js'
import type { ComputerAction } from '@pitter/protocol'
import { vi } from 'vitest'
import type { CliCaller } from '../src/callers/cli-caller.js'
import type { ReviewAction } from '../src/computer/computer-approval.js'
import type { ComputerGuard } from '../src/computer/computer-permissions.js'
import { ComputerControl } from '../src/computer/computer-control.js'
import { ComputerLinks } from '../src/computer/computer-links.js'
import { cleanup, rig } from './cli-fixture.js'

export const app = (id: string, pid: number, name = id.split('.').at(-1)!): RunningApp => ({ id, pid, name })
export const TREE = '0 window Table\n\t1 button Save\n\t2 text area secret text'

/** Two Macs and fake apps that can be controlled. Chats s1 and s2 are on mac, s3 is on mini. */
export async function control(
  over: {
    dataDir?: string
    platform?: 'win32' | 'darwin'
    guard?: ComputerGuard
    approveAction?: boolean
    approvals?: ReviewAction
    confirm?: (action: 'stop' | 'resume') => Promise<boolean>
  } = {},
) {
  const world = {
    guard: 'armed' as 'armed' | 'unarmed' | 'secure',
    stop: () => {},
    apps: [app('com.apple.Numbers', 10), app('com.apple.mail', 11), app('com.apple.Terminal', 12)],
    /** The app that appears in the response. Without it, it is looked up by pid. */
    answers: undefined as RunningApp | undefined,
    tree: TREE,
    disabled: [] as number[],
    layout: 'a'.repeat(64) as string | undefined,
    /** The layout that each action was told to find. */
    layouts: [] as (string | undefined)[],
    window: 1,
    sent: [] as { host: string; target: WindowTarget; action: ComputerAction }[],
    reads: [] as WindowTarget[],
    launched: [] as string[],
    launch: undefined as RunningApp | undefined,
    /** What happens just before sending. */
    before: undefined as (() => Promise<void>) | undefined,
    act: undefined as (() => Promise<object | void>) | undefined,
    read: undefined as (() => Promise<void>) | undefined,
    chats: new Set(['mac/s1', 'mac/s2', 'mini/s3']),
    told: [] as { to: string; text: string }[],
  }
  const byPid = (t: string) => world.answers ?? world.apps.find((a) => `pid:${a.pid}` === t)!
  const state = (t: string): WindowState => ({
    app: byPid(t),
    window: { id: world.window, title: 'secret title', width: 800, height: 600, main: true, minimized: false },
    treeText: world.tree,
    disabled: world.disabled,
    partial: false,
    shot: null,
    layout: world.layout,
  })
  const t = await rig([{ name: 'mac', local: true }, { name: 'mini' }])
  const computer: NativeControl = {
    info: async () => ({ platform: over.platform ?? 'darwin', missing: [], locked: false }),
    apps: async () => world.apps,
    windows: async (_c: unknown, a: string) => ({
      app: byPid(a),
      windows: [{ id: 1, title: 'secret title', width: 800, height: 600, main: true, minimized: false }],
    }),
    read: async (_c: unknown, target: WindowTarget) => {
      world.reads.push(target)
      await world.read?.()
      return state(target.app)
    },
    act: async (c: { expectedLayout?: string | undefined }, target: WindowTarget, action: ComputerAction, ready) => {
      await world.before?.()
      ready()
      world.sent.push({ host: 'mac', target, action })
      world.layouts.push(c.expectedLayout)
      const more = await world.act?.()
      return { state: state(target.app), verified: true, front: target.front === true, ...more }
    },
    launch: async (_c: unknown, a: string) => {
      world.launched.push(a)
      const made = world.launch ?? app(a, 50)
      world.apps = [...world.apps, made]
      return { app: made, launched: true, front: false }
    },
  }
  const [mac, mini] = t.ids as [string, string]
  const hostName = (id: string) => (id === mac ? 'mac' : 'mini')
  const links = new ComputerLinks(t.store, t.hosts, (l) => t.logs.push(l), computer)
  await links.enable(mac)
  const make = () => {
    const c = new ComputerControl({
      ...(over.dataDir ? { dataDir: over.dataDir } : {}),
      approvals: over.approvals ?? { wait: async () => (over.approveAction === false ? 'denied' : 'approved') },
      links,
      guard: over.guard ?? {
        ...(over.confirm ? { confirm: over.confirm } : {}),
        state: () => world.guard,
        watch(stop) {
          world.stop = stop
          return () => {}
        },
      },
      lookup: t.lookup,
      computer,
      root: async (_h, me) => {
        if (me === 'nobody') throw new Error('Chat closed')
        return me.replace(/-cleared$/, '')
      },
      chats: {
        has: (h, s) => world.chats.has(`${hostName(h)}/${s}`),
        ready: () => true,
      },
      tell: async (chat, text) => void world.told.push({ to: `${hostName(chat.hostId)}/${chat.sessionId}`, text }),
      log: (l) => t.logs.push(l),
      pollMs: 5,
    })
    cleanup.push(() => c.close())
    return c
  }
  const me = t.lookup.local()
  const signal = new AbortController().signal
  const c = make()
  const on = (appName: string, who = 's1') => ({ me: who, app: appName })
  const use = (appName = 'Numbers', who = 's1', by: CliCaller = me) =>
    c.use({ ...on(appName, who), access: 'computer:exec', reason: 'tidy the table', timeoutMs: 30_000 }, by, signal)
  /** Until a card to answer appears on the screen. */
  const card = () =>
    vi.waitFor(() => {
      const a = c.snapshot().asks.at(-1)
      if (!a) throw new Error('no card')
      return a
    })
  const allowed = async (appName = 'Numbers', who = 's1', by: CliCaller = me) => {
    const going = use(appName, who, by)
    going.catch(() => undefined)
    c.answer((await card()).id, true)
    return await going
  }
  return { ...t, world, links, c, make, me, mac, mini, signal, on, use, card, allowed }
}
