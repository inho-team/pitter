import { windowsExecutable } from './windows-executable.js'
import { execFile } from 'node:child_process'
import { existsSync } from '../diagnostics/sync-fs.js'
import * as z from 'zod'

/** The https port only for Pitter. Other serve entries (such as 443) are left alone. */
export const TAILSCALE_HTTPS_PORT = 47843
/** The https port used by the pitter command on other devices. Turned on and off separately from phone access. */
export const CLI_HTTPS_PORT = 47844

export type TailscaleExec = (args: string[]) => Promise<string>
/** stopped: the address is known, but it is off or signed out and cannot be reached now. With serve set up, it attaches when turned on. */
export type TailscaleStatus =
  { ok: true; url: string; stopped?: true } | { ok: false; reason: 'missing' | 'error'; error?: string }
export type Tailscale = {
  status(): Promise<TailscaleStatus>
  serve(localPort: number): Promise<void>
  unserve(): Promise<void>
}

const STOPPED = ['Stopped', 'NeedsLogin', 'NeedsMachineAuth', 'InUseOtherUser']

const CANDIDATES = [
  '/usr/local/bin/tailscale',
  '/opt/homebrew/bin/tailscale',
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
]

/** Runs this computer's tailscale CLI. null if missing. */
export function systemTailscaleExec(): TailscaleExec | null {
  const bin = process.platform === 'win32' ? windowsExecutable('tailscale') : CANDIDATES.find((p) => existsSync(p))
  if (!bin) return null
  return (args) =>
    new Promise((resolve, reject) =>
      execFile(bin, args, { windowsHide: true, timeout: 15_000 }, (err, stdout, stderr) =>
        err ? reject(new Error(`tailscale ${args[0]}: ${String(stderr || err.message).trim()}`)) : resolve(stdout),
      ),
    )
}

export function createTailscale(exec: TailscaleExec | null, httpsPort = TAILSCALE_HTTPS_PORT): Tailscale {
  const need = () => {
    if (!exec) throw new Error('Could not find the tailscale CLI. Install the Tailscale app and sign in.')
    return exec
  }
  return {
    status: async () => {
      if (!exec) return { ok: false, reason: 'missing' }
      try {
        const s = JSON.parse(await exec(['status', '--json'])) as {
          BackendState?: string
          Self?: { DNSName?: string }
        }
        const dns = s.Self?.DNSName?.replace(/\.$/, '')
        if (!dns)
          return { ok: false, reason: 'error', error: 'tailscale status has no DNSName (check that you are signed in)' }
        const stopped = STOPPED.includes(s.BackendState ?? '')
        return {
          ok: true,
          url: `https://${dns}${httpsPort === 443 ? '' : `:${httpsPort}`}`,
          ...(stopped ? { stopped } : {}),
        }
      } catch (e) {
        return { ok: false, reason: 'error', error: (e as Error).message }
      }
    },
    serve: async (localPort) => {
      await need()(['serve', '--bg', `--https=${httpsPort}`, `http://127.0.0.1:${localPort}`])
    },
    unserve: async () => {
      await need()(['serve', `--https=${httpsPort}`, 'off'])
    },
  }
}

/** Funnel publishes only on 443, 8443 and 10000. Pickle can reach nothing but 443. */
export const FUNNEL_HTTPS_PORT = 443
/** Where Pitter published up to 0.6.8. */
export const OLD_FUNNEL_HTTPS_PORT = 10000

const ServeConfig = z.object({
  TCP: z.record(z.string(), z.object({ HTTPS: z.boolean().optional() })).nullish(),
  Web: z.record(z.string(), z.object({ Handlers: z.record(z.string(), z.record(z.string(), z.unknown())) })).nullish(),
  AllowFunnel: z.record(z.string(), z.boolean()).nullish(),
})
type ServeConfig = z.infer<typeof ServeConfig>
const ServeStatus = ServeConfig.extend({ Foreground: z.record(z.string(), ServeConfig).nullish() })

/** `other` is anything but one plain proxy at the root, so nobody mistakes it for an entry Pitter made. */
export type FunnelEntry = { target: string; public: boolean } | 'other'
export type Funnel = {
  /** What holds the port now. undefined when it is free. Only reads. */
  entry(): Promise<FunnelEntry | undefined>
  open(localPort: number): Promise<void>
  close(): Promise<void>
}

export const funnelTarget = (localPort: number) => `http://127.0.0.1:${localPort}`

export function createFunnel(exec: TailscaleExec | null, port = FUNNEL_HTTPS_PORT): Funnel {
  const run = async (args: string[]) => {
    if (!exec) throw new Error('Could not find the tailscale CLI. Install the Tailscale app and sign in.')
    return exec(args)
  }
  const mine = (key: string) => key.endsWith(`:${port}`)
  const holds = (c: ServeConfig) =>
    c.TCP?.[port] !== undefined || Object.keys({ ...c.Web, ...c.AllowFunnel }).some(mine)
  return {
    entry: async () => {
      // `serve status` lists serve and funnel entries together. An answer in another shape is an error, never "free".
      const status = ServeStatus.parse(JSON.parse(await run(['serve', 'status', '--json'])) ?? {})
      if (Object.values(status.Foreground ?? {}).some(holds)) return 'other'
      if (!holds(status)) return undefined
      const sites = Object.entries(status.Web ?? {}).filter(([key]) => mine(key))
      const [host, handlers] = [sites[0]?.[0], Object.entries(sites[0]?.[1].Handlers ?? {})]
      const [path, handler] = handlers[0] ?? []
      const target = handler?.Proxy
      if (sites.length !== 1 || handlers.length !== 1 || path !== '/' || typeof target !== 'string') return 'other'
      return { target, public: status.AllowFunnel?.[host!] === true }
    },
    open: async (localPort) => {
      await run(['funnel', '--bg', `--https=${port}`, funnelTarget(localPort)])
    },
    close: async () => {
      await run(['funnel', `--https=${port}`, 'off'])
    },
  }
}
