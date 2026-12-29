import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { expect } from 'vitest'
import { readCurrent, writeCurrent } from '../src/install/current.js'
import { runLauncher } from '../src/install/launcher.js'
import { installMac, uninstallMac } from '../src/install/mac.js'
import { nativeFiles } from './native-files.js'
import { PTY_DRIVER } from '../src/install/pty-files.js'
import { type Exec } from '../src/screen-module/launcher-mac.js'
import { cleanup, root as packageRoot, testDir } from './helpers.js'

type OnFinished = (fn: () => Promise<void> | void) => void
export const run = promisify(execFile)
export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
export const script = join(packageRoot, 'out/app/daemon.mjs')

export const DAEMON = 'dev.krill.daemon'
export const SCREEN = 'dev.krill.screen'
export const BUNDLE = 'krill Screen.app'
export const EXE = 'Contents/MacOS/krill-screen'
export const domain = () => `gui/${process.getuid!()}`
export const notFound = (label: string) => new Error(`launchctl print: Bad request.\nCould not find service "${label}"`)
export const printed = (state: string) => `${domain()}/x = {\n\tactive count = 1\n\tstate = ${state}\n\n\tpid = 1\n}\n`
export const infoPlist = (id = SCREEN) =>
  `<plist><dict><key>CFBundleIdentifier</key>\n  <string>${id}</string></dict></plist>`

/** A fake daemon that sends ready as soon as it starts. */
export const stub = (name: string) => `// ${name}
process.on('message', () => process.exit(0))
process.on('disconnect', () => process.exit(0))
process.send({ type: 'ready' })
`

/** Creates a folder like an unpacked bundle. */
function makePack(dir: string, files: Record<string, string> = {}): string {
  const all: Record<string, string | Buffer> = {
    ...nativeFiles('darwin-arm64', 'runtime/'),
    ['runtime/' + PTY_DRIVER]: 'driver',
    'daemon.mjs': stub('a'),
    'runtime/node': 'node',
    'runtime/launcher.mjs': 'launcher',
    'runtime/NOTICE.md': 'notice',
    [`${BUNDLE}/Contents/Info.plist`]: infoPlist(),
    [`${BUNDLE}/${EXE}`]: 'app 1',
    [`${BUNDLE}/Contents/_CodeSignature/CodeResources`]: 'signature',
    ...files,
  }
  for (const [name, data] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true })
    writeFileSync(join(dir, name), data)
  }
  for (const name of ['runtime/node', 'runtime/bin/prebuilds/darwin-arm64/spawn-helper', `${BUNDLE}/${EXE}`])
    chmodSync(join(dir, name), 0o755)
  const hashes = Object.fromEntries(Object.entries(all).map(([n, data]) => [n, sha256(data)]))
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ sha256: hashes }))
  return dir
}

export async function plist(path: string): Promise<Record<string, unknown>> {
  return JSON.parse((await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', path])).stdout) as Record<
    string,
    unknown
  >
}

/** Runs the launcher in this process instead of launchd. The real launchctl, tailscale and tccutil are not called. */
export function world(onFinished: OnFinished) {
  const base = testDir()
  const home = join(base, '김 a&b')
  const support = join(home, 'Library/Application Support/krill')
  const root = join(support, 'daemon')
  const dataDir = join(support, 'daemon-data')
  const agents = join(home, 'Library/LaunchAgents')
  const app = join(home, 'Applications', BUNDLE)
  const loaded = new Map<string, { running: boolean }>()
  const calls: string[][] = []
  const logs: string[] = []
  const running: Promise<void>[] = []
  /** Permission records that were cleared, with the app present at that time and the number of items loaded in launchd */
  const resets: { args: string[]; app: string | false; loaded: number }[] = []
  /** How many times bootstrap fails right after bootout */
  const busy = { left: 0 }
  /** Makes launchctl misbehave on purpose. */
  const odd: {
    onBootout?: (label: string) => void
    bootoutFails?: boolean
    stays?: string
    appIgnoresKill?: boolean
    tccutilFails?: boolean
  } = {}
  let serving: object = {}
  mkdirSync(home, { recursive: true })
  const stopDaemon = () => {
    const current = readCurrent(root)
    if (current) writeCurrent(root, { ...current, stopped: true })
  }
  onFinished(async () => {
    stopDaemon()
    await Promise.all(running)
    await cleanup(base)
  })

  const bootstrap = async (args: string[]) => {
    expect(args[1]).toBe(domain())
    if (busy.left-- > 0) throw new Error('launchctl bootstrap: Bootstrap failed: 5: Input/output error')
    const { Label, ProgramArguments: argv } = (await plist(args[2]!)) as { Label: string; ProgramArguments: string[] }
    if (loaded.has(Label)) throw new Error('launchctl bootstrap: Bootstrap failed: 5: Input/output error')
    const service = { running: Label === DAEMON }
    loaded.set(Label, service)
    if (Label === DAEMON) {
      for (const path of argv.slice(0, 2)) expect(existsSync(path)).toBe(true)
      const ran = runLauncher({ root: argv[2]!, dataDir, pollMs: 20, backoffMs: [20], args: argv.slice(3) })
      running.push(ran.then(() => void (service.running = false)))
    }
    return ''
  }

  const exec: Exec = async (file, args) => {
    calls.push([file, ...args])
    if (file === 'tailscale') return args[1] === 'status' ? JSON.stringify(serving) : ''
    if (file === 'tccutil') {
      if (odd.tccutilFails) throw new Error('tccutil reset: failed')
      resets.push({ args, app: existsSync(app) && readFileSync(join(app, EXE), 'utf8'), loaded: loaded.size })
      return ''
    }
    expect(file).toBe('launchctl')
    if (args[0] === 'bootstrap') return bootstrap(args)
    const label = args.at(-1)!.slice(domain().length + 1)
    const service = loaded.get(label)
    if (!service) throw notFound(label)
    if (args[0] === 'print') return printed(service.running ? 'running' : 'not running')
    if (args[0] === 'bootout') {
      if (label === DAEMON && service.running) stopDaemon()
      odd.onBootout?.(label)
      // Unloading goes on for a moment after the command ends.
      if (odd.stays !== label) setTimeout(() => loaded.delete(label), 30)
      if (odd.bootoutFails) throw new Error('launchctl bootout: Boot-out failed: 36: Operation now in progress')
    }
    if (args[0] === 'kill' && !odd.appIgnoresKill) service.running = false
    return ''
  }
  const verbs = () => calls.filter(([file, verb]) => file === 'launchctl' && verb !== 'print').map((c) => c[1])
  const log = (line: string) => logs.push(line)
  /** Makes it accept on the socket but not answer, like a stuck launcher. It ends only when launchd unloads it. */
  const hangLauncher = async () => {
    const current = readCurrent(root)!
    stopDaemon()
    await Promise.all(running)
    writeCurrent(root, current)
    const sockets: Socket[] = []
    const server = createServer((socket) => void sockets.push(socket.on('error', () => undefined)))
    await new Promise<void>((r) => server.listen(join(root, 'l.sock'), r))
    const end = () => {
      server.close()
      for (const socket of sockets) socket.destroy()
    }
    onFinished(end)
    loaded.get(DAEMON)!.running = true
    odd.onBootout = (label) => {
      if (label === DAEMON) end()
    }
  }
  return {
    home,
    root,
    dataDir,
    agents,
    app,
    loaded,
    calls,
    logs,
    busy,
    odd,
    resets,
    verbs,
    hangLauncher,
    serve: (status: object) => (serving = status),
    pack: (name: string, files?: Record<string, string>) => makePack(join(base, name), files),
    install: (from: string) => installMac({ from, home, exec, log }),
    uninstall: (unloadMs?: number) => uninstallMac({ home, exec, log, ...(unloadMs ? { unloadMs } : {}) }),
  }
}
