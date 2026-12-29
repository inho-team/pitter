import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { spawn, type IPty } from 'node-pty'
import { encodeData, encodeReply, FrameDecoder } from './frame.js'

type Command = { id: number; ptyId: number } & (
  | { op: 'ping' | 'dispose' }
  | { op: 'terminateJob'; shellPid: number }
  | { op: 'resize'; cols: number; rows: number }
  | { op: 'spawn'; file: string; args: string[]; cwd: string; env: [string, string][]; cols: number; rows: number }
)

const terminals = new Map<number, IPty>()
const decoder = new FrameDecoder(true)
const windows = process.platform === 'win32'
let job: { close(): void } | undefined
let paused = false
let stopping = false

function send(frame: Buffer) {
  if (stopping || process.stdout.write(frame) || paused) return
  paused = true
  for (const pty of terminals.values()) pty.pause()
  process.stdout.once('drain', () => {
    paused = false
    for (const pty of terminals.values()) pty.resume()
  })
}

function start(cmd: Extract<Command, { op: 'spawn' }>) {
  const { id, ptyId, file, args, cwd, cols, rows } = cmd
  if (terminals.has(ptyId)) throw new Error('Terminal already exists')
  // macOS can return the helper PID even when chdir or exec will fail.
  if (!statSync(cwd).isDirectory()) throw new Error('Invalid working directory')
  accessSync(cwd, constants.X_OK)
  if (isAbsolute(file)) {
    if (!statSync(file).isFile()) throw new Error('Invalid shell')
    accessSync(file, constants.X_OK)
  }
  if (windows) {
    // This process owns one non-inheritable job handle. Assign before ConPTY starts any descendants.
    if (job) throw new Error('Terminal already exists')
    const { Job } = require(join(__dirname, '../prebuilds', `win32-${process.arch}`, 'win-job.node'))
    const owner = new Job({ killOnClose: true, allowBreakaway: false })
    job = owner
    owner.assign(process.pid)
  }
  const pty = spawn(file, args, {
    cwd,
    cols,
    rows,
    env: Object.fromEntries(cmd.env),
    ...(windows ? { useConptyDll: true } : { encoding: null }),
  })
  terminals.set(ptyId, pty)
  // ConPTY connects asynchronously. The holder must learn the real shell PID before its first byte or exit.
  let announced = false
  let timer: NodeJS.Timeout | undefined
  const deadline = Date.now() + 10000
  const announce = () => {
    if (announced || terminals.get(ptyId) !== pty || !(pty.pid > 0)) return
    clearInterval(timer)
    announced = true
    send(encodeReply({ id, ok: true, payload: { pid: pty.pid } }))
  }
  pty.onData((data) => {
    if (terminals.get(ptyId) !== pty) return
    announce()
    send(encodeData(ptyId, Buffer.from(data)))
  })
  pty.onExit(({ exitCode, signal }) => {
    clearInterval(timer)
    if (terminals.get(ptyId) !== pty) return
    announce()
    terminals.delete(ptyId)
    if (announced) send(encodeReply({ event: 'exit', ptyId, exitCode: signal ? 128 + signal : exitCode }))
    else send(encodeReply({ id, ok: false, error: 'Unable to start shell' }))
  })
  announce()
  if (!announced)
    timer = setInterval(() => {
      announce()
      if (announced || Date.now() < deadline) return
      clearInterval(timer)
      terminals.delete(ptyId)
      if (!windows) pty.kill('SIGKILL')
      send(encodeReply({ id, ok: false, error: 'Timed out starting the shell' }))
    }, 10)
  if (paused) pty.pause()
}

function command(cmd: Command) {
  const { id, op, ptyId } = cmd
  try {
    if (op === 'spawn') return start(cmd)
    const pty = terminals.get(ptyId)
    if (op === 'resize') {
      if (!pty) throw new Error('Unknown terminal')
      pty.resize(cmd.cols, cmd.rows)
    } else if (op === 'terminateJob') {
      if (pty && pty.pid !== cmd.shellPid) throw new Error('Shell PID changed')
    } else if (op === 'dispose') {
      if (!windows) pty?.kill('SIGKILL')
    } else if (op !== 'ping') throw new Error('Unknown driver command')
    send(encodeReply({ id, ok: true, payload: op === 'ping' ? { pong: true, pid: process.pid } : {} }))
  } catch (error) {
    send(encodeReply({ id, ok: false, error: (error as Error).message }))
  }
}

function shutdown() {
  if (stopping) return
  // Closing the worker closes its job handle, including for silent or not-yet-connected shells.
  if (windows) {
    job?.close()
    process.exit(0)
  }
  stopping = true
  process.stdin.destroy()
  for (const pty of terminals.values()) {
    pty.resume()
    pty.kill('SIGKILL')
  }
  setTimeout(() => process.exit(0), 2000).unref()
}

process.stdin.on('data', (chunk: Buffer) => {
  try {
    for (const frame of decoder.push(chunk)) {
      if (frame.kind === 'data') terminals.get(frame.ptyId)?.write(frame.data)
      else command(frame.value as Command)
    }
  } catch {
    shutdown()
  }
})
process.stdin.once('end', shutdown)
process.stdin.once('error', shutdown)
process.stdout.once('error', shutdown)
