import { lstatSync, openSync, readSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import * as z from 'zod'
import WebSocket from 'ws'
import * as G from '@pitter/protocol'
import { child, read } from './paths.js'
import { clean } from './log-parser.js'

const location = 'Library/Pitter/bridge.json'
const descriptor = z.strictObject({
  port: z.int().min(1).max(65535),
  token: z.string().regex(/^[a-f0-9]{64}$/),
  pid: z.int().positive(),
})
function endpoint(root: string) {
  const stat = lstatSync(child(root, location))
  if (process.getuid && (stat.uid !== process.getuid() || (stat.mode & 0o077) !== 0))
    throw new Error('Insecure Unity bridge file.')
  const result = descriptor.safeParse(JSON.parse(read(root, location, 2048)))
  if (!result.success) throw new Error('Invalid Unity bridge file.')
  return result.data
}
export function present(root: string) {
  return !!lstatSync(join(root, location), { throwIfNoEntry: false })
}
export async function request<T>(root: string, command: string, args: object, schema: z.ZodType<T>): Promise<T> {
  if (!present(root)) throw new Error('Start Pitter > Bridge > Start in Unity.')
  const { port, token } = endpoint(root)
  return new Promise<T>((resolve, reject) => {
    const socket = new WebSocket('ws://127.0.0.1:' + port + '/', {
      headers: { Authorization: 'Bearer ' + token },
      followRedirects: false,
      perMessageDeflate: false,
      maxPayload: 8388608,
      handshakeTimeout: 3000,
    })
    function fail() {
      reject(new Error('Unity bridge unavailable or rejected the request.'))
      socket.terminate()
    }
    const timer = setTimeout(fail, 15000)
    socket.once('error', fail)
    socket.once('close', () => {
      clearTimeout(timer)
      reject(new Error('Unity bridge disconnected.'))
    })
    socket.once('open', () => socket.send(JSON.stringify({ ...args, root, command })))
    socket.once('message', (data) => {
      try {
        const response = JSON.parse(data.toString())
        if (response.ok !== true) return fail()
        resolve(schema.parse(response))
        socket.terminate()
      } catch {
        fail()
      }
    })
  })
}
export const compileState = z.object({ compiling: z.boolean(), failed: z.boolean(), revision: z.string() })
export async function connected(root: string) {
  if (!present(root)) return false
  try {
    await request(root, 'compile.status', {}, compileState)
    return true
  } catch {
    return false
  }
}
export async function awaitCompile(root: string, revision: string) {
  const end = Date.now() + 180000
  while (Date.now() < end) {
    await delay(350)
    const status = await request(root, 'compile.status', {}, compileState).catch(() => null)
    if (status && !status.compiling && status.revision === revision) {
      if (status.failed) throw new Error('Unity compilation failed after patch.')
      return
    }
  }
  throw new Error('Unity did not confirm compilation.')
}
export async function play(root: string, mode: 'enter' | 'exit') {
  if (mode !== 'enter' && mode !== 'exit') throw new Error('Invalid play mode.')
  await request(root, 'playmode.' + mode, {}, z.object({ ok: z.literal(true) }))
  const end = Date.now() + 60000
  while (Date.now() < end) {
    await delay(250)
    const state = await request(
      root,
      'compile.status',
      {},
      z.object({ playing: z.boolean(), changing: z.boolean() }),
    ).catch(() => null)
    if (state && !state.changing && state.playing === (mode === 'enter')) return state.playing
  }
  throw new Error('Unity did not confirm play mode.')
}
export async function liveLog(root: string, since: number) {
  const { entries } = await request(
    root,
    'console.poll',
    {},
    z.object({ entries: G.GameConsoleEntry.array().max(500) }),
  )
  return entries
    .filter((e) => e.at >= since)
    .map((e) => ({ ...e, message: clean(e.message), file: e.file && clean(e.file) }))
}
const size = z.int().min(1).max(4096)
export async function shot(root: string, options: unknown) {
  const args = z
    .strictObject({ camera: z.string().max(256).optional(), width: size.default(1280), height: size.default(720) })
    .parse(options)
  const { image } = await request(root, 'screenshot.capture', args, z.object({ image: G.GameScreenshot }))
  if (
    !/^PitterArtifacts\/shot-[a-f0-9]{32}\.png$/.test(image.path) ||
    image.width !== args.width ||
    image.height !== args.height
  )
    throw new Error('Unexpected screenshot.')
  const path = child(root, image.path)
  const fd = openSync(path, 'r')
  try {
    const header = Buffer.alloc(24)
    if (
      readSync(fd, header) !== 24 ||
      header.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      header.readUInt32BE(16) !== image.width ||
      header.readUInt32BE(20) !== image.height
    )
      throw new Error('Invalid screenshot.')
  } finally {
    closeSync(fd)
  }
  return { ...image, path }
}
