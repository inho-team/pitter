import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { isAbsolute, join } from 'node:path'
import { ComputerAction } from '@pitter/protocol'
import * as z from 'zod'
import { SendOutcomeUnknown } from '@pitter/core-runtime/errors'
import type { CliComputerLook } from '@pitter/protocol'
import { LookupError } from '../shared/errors.js'
import { FrameStale } from './computer-errors.js'

const App = z.object({ id: z.string(), name: z.string(), pid: z.int().positive() })
const Window = z.object({
  id: z.int(),
  title: z.string(),
  width: z.number(),
  height: z.number(),
  main: z.boolean(),
  minimized: z.boolean(),
})
const State = z.object({
  app: App,
  window: Window,
  treeText: z.string(),
  partial: z.boolean(),
  disabled: z.array(z.int()),
  shot: z.object({ jpeg: z.string(), width: z.number(), height: z.number(), scale: z.number() }).nullable(),
  shotFailed: z.string().optional(),
  layout: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
})
const Info = z.object({
  platform: z.enum(['darwin', 'win32']),
  locked: z.boolean(),
  missing: z.array(z.enum(['accessibility', 'screenshots'])),
})
const Reply = z.object({ state: State, verified: z.boolean(), front: z.boolean() })
const Launch = z.object({ app: App, launched: z.boolean(), front: z.boolean() })
const unavailable = () =>
  new Error('App control is unavailable. Check the installation and permissions on this computer.')

function invoke(request: object, ready?: () => void): Promise<unknown> {
  const resources = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath
  const windows = process.platform === 'win32'
  const packaged = resources && !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp
  const file = packaged
    ? join(resources, windows ? 'node/pitter-control.exe' : 'pitter-control')
    : windows && process.versions.electron
      ? fileURLToPath(new URL('./native/windows/pitter-control.exe', import.meta.url))
      : process.env.PITTER_CONTROL_HELPER
  if ((!windows && process.platform !== 'darwin') || !file || !isAbsolute(file)) throw unavailable()
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      [],
      { windowsHide: true, timeout: 15000, maxBuffer: 12 * 1024 * 1024, encoding: 'utf8' },
      (error, out) => {
        if (error) return reject(unavailable())
        try {
          resolve(JSON.parse(out.replace(/^(?:ready\n)+/, '')))
        } catch {
          reject(unavailable())
        }
      },
    )
    child.stdin?.on('error', () => reject(unavailable()))
    const line = JSON.stringify(request) + '\n'
    if (!ready) return child.stdin?.end(line)
    // The AX scan can take seconds. Check the grant again after the scan, just before the write.
    let prefix = ''
    const confirm = (chunk: string) => {
      prefix += chunk
      if (!prefix.includes('\n') && prefix.length < 6) return

      try {
        if (prefix !== 'ready\n') {
          child.stdout?.off('data', confirm)
          return child.stdin?.end()
        }
        prefix = ''
        ready()
        child.stdin?.write('go\n')
      } catch (error) {
        child.stdout?.off('data', confirm)
        child.stdin?.end()
        reject(error)
      }
    }
    child.stdout?.on('data', confirm)
    child.stdin?.write(line)
  })
}

export type RunningApp = z.infer<typeof App>
export type WindowState = z.infer<typeof State>
export type WindowTarget = { app: string; window?: number; front?: boolean }
export type NativeControl = ReturnType<typeof localComputer>
type Approval = {
  bundle: string
  expected?: string | undefined
  expectedEnd?: string | undefined
  expectedLayout?: string | undefined
}

export function localComputer(run = invoke) {
  async function call<T>(op: string, schema: z.ZodType<T>, payload: object = {}, ready?: () => void): Promise<T> {
    try {
      const value = await run({ op, ...payload }, ready)
      if (value && typeof value === 'object' && 'refused' in value && value.refused === true) {
        if ('layoutStale' in value && value.layoutStale === true) throw new FrameStale()
        throw new LookupError(403, 'Check app permissions and read the window again before continuing.')
      }
      return schema.parse(value)
    } catch (e) {
      if (e instanceof LookupError) throw e
      if (ready) throw new SendOutcomeUnknown(op, unavailable())
      throw unavailable()
    }
  }
  return {
    info: () => call('info', Info),
    apps: () => call('apps', z.array(App)),
    windows: (bundle: string, app: string) =>
      call('windows', z.object({ app: App, windows: z.array(Window) }), { app, bundle }),
    read: (bundle: string, t: WindowTarget, q: Pick<CliComputerLook, 'element' | 'shot'>) =>
      call('read', State, { ...t, ...q, bundle }),
    launch: (bundle: string, app: string, ready: () => void) => {
      if (!ready) throw new LookupError(403, 'Approval required.')
      ready()
      return call('launch', Launch, { app, bundle }, ready)
    },
    act: (c: Approval, t: WindowTarget, action: ComputerAction, ready: () => void) => {
      const checked = ComputerAction.safeParse(action)
      if (!checked.success || t.window === undefined)
        throw new LookupError(400, 'Read the window again before continuing.')
      if (!t.front && needsFront(checked.data))
        throw new LookupError(400, 'To bring this window to the front, add --front --reason <reason>.')
      if ('element' in action && action.element !== undefined && typeof c.expected !== 'string')
        throw new LookupError(400, 'Read the element again before continuing.')
      if (
        action.kind === 'drag' &&
        action.from !== undefined &&
        (typeof c.expected !== 'string' || typeof c.expectedEnd !== 'string')
      )
        throw new LookupError(400, 'Read both elements again before dragging.')
      if (!ready) throw new LookupError(403, 'Approval required.')
      ready()
      return call(
        'act',
        Reply.refine(({ state }) => state.window.id === t.window && `pid:${state.app.pid}` === t.app),
        { ...t, ...c, action: checked.data },
        ready,
      )
    },
  }
}

function needsFront(action: ComputerAction) {
  switch (action.kind) {
    case 'set':
    case 'action':
      return false
    case 'click':
      return !!(action.at || action.button || action.count || action.with)
    case 'type':
      return action.element === undefined
    case 'key':
    case 'paste':
    case 'scroll':
    case 'drag':
      return true
  }
}
