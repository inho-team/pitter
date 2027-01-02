import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { basename, dirname, join, resolve } from 'node:path'
import { discardHolderScope } from '../session-scope.js'
import { HostClient, type HostHello, type HostSession } from './client.js'
import { encodeData, encodeReply, FrameDecoder } from './frame.js'
import { hostAddress } from './process.js'
import { RawTail } from './tail.js'

type Command = { id: number; op: string; ptyId: number; token?: string; startBuffered?: boolean } & Record<
  string,
  unknown
>
type Terminal = { session: HostSession; tail: RawTail; exitCode?: number; scopeDir?: string }

function sessionFolder(dir: string, path: unknown) {
  if (typeof path !== 'string') return
  const folder = resolve(path)
  const root = resolve(dir)
  const parent = dirname(folder)
  if (parent === join(root, 'sessions')) return folder
  if (/^h-[a-f0-9]{12}$/.test(basename(root)) && parent === join(dirname(root), 'sessions')) return folder
  throw new Error('Unexpected terminal folder')
}

function forgetScope(terminal?: Terminal) {
  if (terminal?.scopeDir) discardHolderScope(terminal.scopeDir, process.pid, terminal.session.ptyId)
}

function applyReply(terminals: Map<number, Terminal>, cmd: Command, pid: number, scopeDir?: string) {
  const { op, ptyId } = cmd
  if (op === 'spawn') {
    const { cols, rows, meta } = cmd
    if (typeof cols !== 'number' || typeof rows !== 'number') throw new Error('Invalid terminal size')
    terminals.set(ptyId, {
      session: { ptyId, pid, cols, rows, meta: typeof meta === 'string' ? meta : undefined, isAlive: true },
      tail: new RawTail(),
      scopeDir,
    })
  }
  if (op === 'resize') {
    const t = terminals.get(ptyId)
    if (t) Object.assign(t.session, { cols: cmd.cols, rows: cmd.rows })
  }
  if (op === 'dispose') terminals.delete(ptyId)
}

function startDriver(binary: string) {
  const child = spawn(process.execPath, [binary], {
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  })
  const driver = HostClient.stdio(child.stdout, child.stdin)
  child.once('error', () => driver.destroy())
  child.stdout.once('end', () => driver.destroy())
  return driver
}

/** The native PTY driver runs on private stdio. EOF disposes its shells even after a holder crash. */
export async function runHolder(dir: string, binary: string, idleMs: number): Promise<void> {
  const { endpoint, tokenPath } = hostAddress(dir)
  const token = readFileSync(tokenPath, 'utf8').trim()
  if (!token) throw new Error('Missing holder token')
  const workers = new Map<number, HostClient>()
  const terminals = new Map<number, Terminal>()
  let nextPtyId = 1
  let controller: Socket | undefined
  let buffered = new Set<number>()
  let idle: NodeJS.Timeout | undefined
  let draining = false
  let pending = 0
  const server = createServer(accept)
  let stopping = false
  const stop = () => {
    if (stopping) return
    stopping = true
    clearTimeout(idle)
    server.close()
    controller?.end()
    shared?.destroy()
    for (const worker of workers.values()) worker.destroy()
  }
  const shared = process.platform === 'win32' ? undefined : openDriver()
  await flushDrivers()
  server.listen(endpoint)
  server.on('error', stop)

  // No live PTY and no outstanding commands for 15 s, even with a controller. DRAIN skips the grace period.
  function reconsider() {
    clearTimeout(idle)
    if (stopping || pending || [...terminals.values()].some((t) => t.exitCode === undefined)) return
    idle = setTimeout(
      () => {
        controller?.write(encodeReply({ event: 'idle' }))
        stop()
      },
      draining ? 0 : idleMs,
    )
  }
  reconsider()

  function flushDrivers() {
    if (shared) return shared.call({ op: 'ping' })
    return Promise.all(
      Array.from(workers, async ([ptyId, worker]) => {
        try {
          await worker.call({ op: 'ping' })
        } catch (error) {
          // A terminal can exit while its final input is being flushed.
          if (workers.get(ptyId) === worker) throw error
        }
      }),
    )
  }

  function openDriver(owner?: number) {
    const driver = startDriver(binary)
    if (owner !== undefined) workers.set(owner, driver)
    driver.once('close', () => {
      if (owner === undefined) return stop()
      if (workers.get(owner) === driver) exited(owner, 1)
    })
    driver.on('data', (ptyId, bytes) => {
      const t = terminals.get(ptyId)
      if (!t) return
      t.tail.push(bytes)
      if (!buffered.has(ptyId) && controller) {
        if (!controller.write(encodeData(ptyId, bytes))) driver.waitForDrain(controller)
      }
    })
    driver.on('exit', exited)
    return driver
  }

  function release(ptyId: number) {
    const worker = workers.get(ptyId)
    workers.delete(ptyId)
    worker?.destroy()
  }

  function exited(ptyId: number, exitCode: number) {
    release(ptyId)
    const t = terminals.get(ptyId)
    if (!t) return
    // The daemon may be away until after this holder has retired.
    forgetScope(t)
    t.exitCode = exitCode
    if (!buffered.has(ptyId)) controller?.write(encodeReply({ event: 'exit', ptyId, exitCode }))
    reconsider()
  }

  function accept(socket: Socket) {
    const decoder = new FrameDecoder(true)
    socket.setTimeout(5000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      if (socket === controller) controller = undefined
    })
    socket.on('data', (chunk) => {
      try {
        for (const frame of decoder.push(chunk)) {
          if (frame.kind === 'data') {
            if (socket !== controller) return void socket.destroy()
            const driver = shared ?? workers.get(frame.ptyId)
            driver?.write(frame.ptyId, frame.data)
          } else {
            const cmd = frame.value as Command
            if (socket !== controller) {
              if (cmd.op !== 'hello' || cmd.token !== token || controller || pending) {
                socket.end(
                  encodeReply({
                    id: cmd.id,
                    ok: false,
                    error: cmd.token !== token ? 'unauthorized' : 'controller_already_connected',
                  }),
                )
                return
              }
              controller = socket
              socket.setTimeout(0)
              buffered = new Set(
                cmd.startBuffered ? [...terminals].filter(([, t]) => t.exitCode === undefined).map(([key]) => key) : [],
              )
            }
            pending++
            void handle(socket, cmd).finally(() => {
              pending--
              reconsider()
            })
          }
        }
      } catch {
        socket.destroy()
      }
    })
  }

  async function forward(cmd: Command, reply: (payload: unknown) => void) {
    const { id: _id, op, ptyId, scopeDir, ...args } = cmd
    const path = sessionFolder(dir, scopeDir)
    if (op === 'spawn') {
      if (draining || !Number.isInteger(ptyId) || terminals.has(ptyId) || workers.has(ptyId))
        throw new Error('Holder cannot accept this terminal')
      nextPtyId = Math.max(nextPtyId, ptyId + 1)
    }
    if (op === 'dispose') forgetScope(terminals.get(ptyId))
    const driver = shared ?? (op === 'spawn' ? openDriver(ptyId) : workers.get(ptyId))
    if (!driver) {
      if (op === 'dispose') terminals.delete(ptyId)
      else if (op !== 'terminateJob') throw new Error('Unknown terminal')
      return reply({})
    }
    await driver
      .call<{ pid: number }>({ op, ptyId, ...args }, (payload) => {
        applyReply(terminals, cmd, payload.pid, path)
        if (op === 'dispose') release(ptyId)
        reply(payload)
      })
      .catch((error) => {
        if (op === 'spawn' && workers.get(ptyId) === driver) release(ptyId)
        throw error
      })
  }

  async function handle(socket: Socket, cmd: Command) {
    const { id, op, ptyId, ...args } = cmd
    const reply = (payload: unknown) => socket.write(encodeReply({ id, ok: true, payload }))
    try {
      if (op === 'hello') {
        reply(hello(terminals, draining, nextPtyId))
      } else if (op === 'getReplayBuffer') {
        const t = terminals.get(ptyId)
        if (!t) throw new Error('Unknown terminal')
        // Snapshot and switch to streaming in the same turn. No retry race under continuous output.
        reply(t.tail.replay(typeof args.from === 'number' ? args.from : 0))
        if (buffered.delete(ptyId) && t.exitCode !== undefined)
          socket.write(encodeReply({ event: 'exit', ptyId, exitCode: t.exitCode }))
      } else if (op === 'resumeStream') {
        reply({})
      } else if (op === 'drain') {
        draining = args.enabled !== false
        reply({})
      } else if (op === 'ping') {
        await flushDrivers()
        reply({ pong: true, pid: process.pid })
      } else if (op === 'detach' || op === 'shutdown') {
        await flushDrivers()
        if (op === 'shutdown') for (const terminal of terminals.values()) forgetScope(terminal)
        reply({})
        socket.end()
        if (op === 'shutdown') stop()
      } else if (op === 'ackExit') {
        if (terminals.get(ptyId)?.exitCode !== undefined) terminals.delete(ptyId)
        reply({})
      } else {
        await forward(cmd, reply)
      }
    } catch (e) {
      socket.write(encodeReply({ id, ok: false, error: (e as Error).message }))
    }
  }
}

function hello(terminals: Map<number, Terminal>, draining: boolean, nextPtyId: number): HostHello {
  const sessions = []
  const exitedSessions = []
  for (const [key, t] of terminals) {
    if (t.exitCode === undefined) sessions.push(t.session)
    else exitedSessions.push({ ptyId: key, exitCode: t.exitCode })
  }
  return { pid: process.pid, holder: true, scopeCleanup: true, draining, nextPtyId, sessions, exitedSessions }
}
