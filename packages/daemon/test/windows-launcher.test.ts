import { EventEmitter, once } from 'node:events'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { expect, test, vi } from 'vitest'
import { screenEndpoint } from '../src/screen-module/hub.js'
import { windowsLauncher } from '../src/screen-module/launcher-windows.js'
import { ScreenSetting } from '../src/screen-module/setting.js'
import { encodeWire, WireReader } from '../src/screen-module/wire.js'
import { testDir } from './helpers.js'

// Only stand in for the desktop consent window. Exercise the actual local pipe and frame codec.
const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn,
}))

test('Windows bridge gates input on live consent, filters frames and closes on malformed data', async () => {
  const dir = testDir()
  mkdirSync(dir)
  writeFileSync(join(dir, 'screen-token'), 'fixture-token')
  const setting = new ScreenSetting(dir)
  setting.set(true)
  const helper = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() })
  const commands: string[] = []
  helper.stdin.setEncoding('utf8').on('data', (line: string) => commands.push(line.trim()))
  helper.stdin.once('finish', () => helper.emit('close'))
  spawn.mockReturnValueOnce(helper)
  const server = createServer()
  const launcher = windowsLauncher(dir)
  try {
    server.listen(screenEndpoint(dir))
    await once(server, 'listening')
    const connected = once(server, 'connection')
    await launcher.start()
    const socket: Socket = (await connected)[0]
    const reader = new WireReader()
    const messages: object[] = []
    const frames: Buffer[] = []
    socket.on('data', (chunk) => {
      for (const { kind, body } of reader.push(chunk)) {
        if (kind === 1) messages.push(JSON.parse(body.toString()))
        else frames.push(body)
      }
    })
    await vi.waitFor(() => expect(messages).toEqual([{ type: 'auth', token: 'fixture-token' }]))
    expect(JSON.stringify(spawn.mock.calls)).not.toContain('fixture-token')
    const send = (message: object) => socket.write(encodeWire(1, Buffer.from(JSON.stringify(message))))
    const key = { type: 'key', code: 'Numpad1' }
    helper.stdout.write('/9j/2Q==\nsize 640 480 0\n')
    await vi.waitFor(() => expect(messages[1]).toMatchObject({ type: 'hello', input: false, width: 640, height: 480 }))
    send(key)
    send({ type: 'start' })
    await vi.waitFor(() => expect(commands).toEqual(['{"type":"start"}']))
    helper.stdout.write('invalid\n/9j/2Q==\nsize 640 480 1\n')
    await vi.waitFor(() => expect(messages[2]).toMatchObject({ input: true }))
    expect(frames).toHaveLength(1)
    expect(frames[0]!.subarray(-4)).toEqual(Buffer.from([255, 216, 255, 217]))
    send({ type: 'key', code: 'Unknown' })
    send(key)
    await vi.waitFor(() => expect(commands.slice(1)).toEqual([JSON.stringify({ ...key, vk: 97 })]))
    helper.stdout.write('stop\n')
    await vi.waitFor(() => expect(setting.get()).toBe(false))
    send(key)
    send({ type: 'release' })
    await vi.waitFor(() => expect(commands.slice(2)).toEqual(['{"type":"release"}']))
    const closed = once(socket, 'close')
    socket.write(encodeWire(1, Buffer.from('{')))
    await closed
    expect(helper.stdin.writableEnded).toBe(true)
  } finally {
    await launcher.stop()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    rmSync(dir, { recursive: true, force: true })
  }
})
