import { createHash } from 'node:crypto'
import type { At } from '../callers/cli-caller.js'
import {
  showTree,
  treeElements,
  type OrcaComputerState,
  type OrcaApp,
  type OrcaComputer,
  type OrcaConnection,
  type ComputerTarget,
} from '../orca/client.js'
import {
  type CliComputerView,
  flat,
  type ComputerAppRef,
  type ComputerAction,
  type CliComputerAct,
} from '@pitter/protocol'
import { LookupError } from '../shared/errors.js'
import { appToLaunch } from './computer-apps.js'
export type { OrcaConnection, OrcaComputer }
type Seen = { last?: number | null; seen: Map<number | null, Map<number, string>> }
type Known = { app: ComputerAppRef; launch?: string }
type Found = Known & { pids: number[] }
export const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
export const READ_AGAIN = 'The element number is old or was never read. Read again with pitter computer read.'
/** Settles on one app by name or ID. If several match, does not choose. */
export function find(
  apps: OrcaApp[],
  given: string,
  platform: string,
  granted: (app: string) => Known | undefined,
): Found {
  const known = apps.flatMap((a) => (a.id ? [{ ...refOf(a, platform), pid: a.pid }] : []))
  const pid = /^pid:(\d+)$/.exec(given)?.[1]
  const closed = appToLaunch(given, platform)
  const by = (f: (a: (typeof known)[number]) => boolean) => known.filter(f)
  const hits = pid
    ? by((a) => a.pid === Number(pid))
    : ([by((a) => same(a.id, closed?.id ?? given)), by((a) => same(a.name, given))].find((x) => x.length) ?? [])
  const ids = [...new Map(hits.map((a) => [a.id.toLowerCase(), a])).values()]
  if (ids.length > 1)
    throw new LookupError(400, `Several apps have the same name. Choose one by ID: ${ids.map((a) => a.id).join(', ')}`)
  const hit = ids[0]
  if (hit) {
    const launch = platform === 'win32' && closed ? { launch: given } : {}
    return { app: { id: hit.id, name: hit.name }, pids: [...new Set(hits.map((a) => a.pid))], ...launch }
  }
  const g = granted(given)
  if (g) return { app: g.app, pids: [], ...launchOf(g, platform) }
  if (closed) return { app: closed, pids: [], launch: given }
  throw new LookupError(
    404,
    `Not among the running apps: ${given}. For an app that is not running, ask with ${platform === 'win32' ? 'the full path of its executable' : 'its bundle ID'}.`,
  )
}

/** The target shown on the card, and a value to tell whether it is the same action. Element numbers change, so group by kind and name. */
export function describe(g: Seen, a: ComputerAction, window: number | undefined) {
  const at = window ?? g.last
  const label = (n: number) => {
    const found = at === undefined ? undefined : g.seen.get(at)?.get(n)
    if (found === undefined) throw new LookupError(400, READ_AGAIN)
    return found
  }
  const point = (p: { x: number; y: number }) => `(${p.x}, ${p.y})`
  const spot = (x: { element?: number | undefined; at?: { x: number; y: number } | undefined }) =>
    x.at ? point(x.at) : x.element === undefined ? undefined : label(x.element)
  const parts = ((): (string | number | undefined)[] => {
    switch (a.kind) {
      case 'click':
        return [spot(a), a.with, a.button, a.count && `×${a.count}`]
      case 'action':
        return [label(a.element), a.name]
      case 'set':
      case 'type':
        return [spot(a)]
      case 'paste':
        return []
      case 'key':
        return [a.key]
      case 'scroll':
        return [spot(a), a.to, a.pages]
      case 'drag':
        return a.fromAt && a.toAt ? [`${point(a.fromAt)} → ${point(a.toAt)}`] : [`${label(a.from!)} → ${label(a.to!)}`]
    }
  })()
  const numbered = ('element' in a && a.element !== undefined) || ('from' in a && a.from !== undefined)
  const print = createHash('sha256')
    .update(JSON.stringify([at, a.kind, parts, 'text' in a ? a.text : null]))
    .digest('hex')
  const on = flat(parts.filter((x) => x !== undefined).join(' · ')).slice(0, 200)
  // Press the number in the window where it was found.
  return { print, on, window: numbered && typeof at === 'number' ? at : window }
}

/** On Windows the name field holds the window title. Use only the process name. */
export const refOf = (a: OrcaApp, platform: string): ComputerAppRef => ({
  id: a.id!,
  name: platform === 'win32' ? a.id! : a.name,
})

export const launchOf = (g: Known, platform: string) => {
  const launch = g.launch ?? (platform === 'win32' ? undefined : g.app.id)
  return launch ? { launch } : {}
}

/** orca's guidance has sentences telling the reader to use orca commands. Drop them, since that would bypass the permission. */
export const plain = (message: string) =>
  message
    .split(/(?<=[.;])\s+/)
    .filter((s) => !/restore-window|orca computer/i.test(s))
    .join(' ') || 'It failed.'

export const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer)
      reject(signal.reason as Error)
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop)
      resolve()
    }, ms)
    signal.addEventListener('abort', stop, { once: true })
  })

/** An absent app or window can still appear while waiting. */
export class NotYet extends LookupError {}
export function pid(w: { found: Found }): string {
  const { pids, app } = w.found
  if (!pids.length) throw new NotYet(404, `${app.name} is not running. Start it with pitter computer open.`)
  if (pids.length > 1)
    throw new LookupError(
      400,
      `Several copies of the same app are running. Values for --app: ${pids.map((p) => `pid:${p}`).join(', ')}`,
    )
  return `pid:${pids[0]}`
}

/** orca keeps element numbers separately for each session. */
export function target(
  w: { found: Found; chat: { hostId: string; sessionId: string } },
  window: number | undefined,
): ComputerTarget {
  const session = createHash('sha256')
    .update(w.chat.hostId + '\0' + w.chat.sessionId)
    .digest('hex')
    .slice(0, 16)
  return { app: pid(w), session: `krill-${session}`, ...(window === undefined ? {} : { window }) }
}

/** Orca sends matching down/up events within a single RPC. Never split a pair or repeat unverified input. */
export async function sendAction(
  q: CliComputerAct,
  id: string,
  ready: () => void,
  send: (action: ComputerAction) => ReturnType<OrcaComputer['act']>,
) {
  const a = q.action
  ready()
  if (a.kind !== 'type') return send(a)
  let result
  for (const { segment, index } of new Intl.Segmenter().segment(a.text)) {
    ready()
    result = await send({ ...a, text: segment })
    if (!result.state.app.id || !same(result.state.app.id, id)) break
    if ((!result.verified || (result.front && !q.front)) && index + segment.length < a.text.length)
      return { ...result, verified: false, why: 'Typing stopped early. Read the current value before continuing.' }
  }
  if (!result) throw new LookupError(400, 'Empty text.')
  return result
}

/** Screen text returned at a time. */
const TREE_MAX = 20_000
const WINDOWS_MAX = 8
export function elements(native: boolean, text: string) {
  if (!native) return treeElements(text)
  return text.split('\n').flatMap((line) => {
    const match = /^(\t*)(\d+) (.*)$/.exec(line)
    return match ? [{ index: Number(match[2]), depth: match[1]!.length, label: match[3]!, text: line }] : []
  })
}

export function view(
  w: { at: At; native: boolean },
  g: Known & Seen,
  s: OrcaComputerState,
  find?: string,
  includeShot = false,
): CliComputerView {
  const els = elements(w.native, s.treeText)
  g.seen.delete(s.window.id)
  g.seen.set(s.window.id, new Map(els.map((e) => [e.index, e.label])))
  if (g.seen.size > WINDOWS_MAX) g.seen.delete(g.seen.keys().next().value!)
  g.last = s.window.id
  const { text, shown, cut } = showTree(els, { find, max: TREE_MAX })
  return {
    ...w.at,
    app: g.app,
    window: s.window,
    tree: text,
    total: els.length,
    shown,
    cut,
    partial: s.partial,
    // Never forward unsolicited images or image errors from act, wait or a text-only read.
    shot: includeShot ? s.shot : null,
    ...(includeShot && s.shotFailed ? { shotFailed: s.shotFailed } : {}),
  }
}
