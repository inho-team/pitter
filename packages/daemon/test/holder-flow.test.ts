import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { Screen } from '../src/screen.js'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { expect, test } from 'vitest'
import { HostClient, HostRefused } from '../src/host/client.js'
import { encodeData, encodeWrite } from '../src/host/frame.js'
import { runHolder } from '../src/host/holder.js'
import { hostAddress } from '../src/host/process.js'
import { conptyDllPath, ENTER, hostBinary, printLine, testDir, testShell, waitFor, win } from './helpers.js'

test.each(['drain', 'close'])('driver flow control preserves input while waiting for controller %s', async (event) => {
  const stdout = new PassThrough()
  const stdin = new PassThrough()
  const controller = new PassThrough()
  const driver = HostClient.stdio(stdout, stdin)
  try {
    const received: string[] = []
    driver.on('data', (_, chunk) => received.push(String(chunk)))
    stdout.write(encodeData(1, Buffer.from('before')))
    await waitFor(() => expect(received).toEqual(['before']))
    driver.waitForDrain(controller)
    driver.waitForDrain(controller)
    expect(controller.listenerCount('drain')).toBe(1)
    stdout.write(encodeData(1, Buffer.from('after')))
    const interrupt = Buffer.from([3])
    const ready = once(stdin, 'readable')
    driver.write(1, interrupt)
    await ready
    expect(stdin.read()).toEqual(encodeWrite(1, interrupt))
    expect(received).toEqual(['before'])
    controller.emit(event)
    await waitFor(() => expect(received).toEqual(['before', 'after']))
    expect(controller.listenerCount('drain')).toBe(0)
    expect(controller.listenerCount('close')).toBe(0)
  } finally {
    driver.destroy()
    controller.destroy()
  }
})

test('the holder switches buffered sessions to live output, rejects a competing controller and drains after exit', async ({
  onTestFinished,
}) => {
  const dir = testDir()
  mkdirSync(dir, { mode: 0o700 })
  const address = hostAddress(dir)
  writeFileSync(address.tokenPath, randomBytes(32).toString('hex'), { mode: 0o600 })
  await runHolder(dir, hostBinary, 15000)
  const connect = () => HostClient.connect({ ...address, startBuffered: true })
  let client = await connect()
  onTestFinished(async () => {
    if (!client.idle) await client.call({ op: 'shutdown' }).catch(() => undefined)
    client.destroy()
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  })
  await expect(connect()).rejects.toBeInstanceOf(HostRefused)
  const ptyId = client.hello.nextPtyId
  const shell = testShell()
  // Keep the command on one row and avoid PSReadLine redraws after the resize.
  if (win) {
    shell.args[shell.args.length - 1] +=
      "; Remove-Module PSReadLine -ErrorAction SilentlyContinue; function global:prompt { 'PS> ' }"
  }
  const options = {
    op: 'spawn',
    ptyId,
    ...shell,
    env: Object.entries({
      HOME: dir,
      USERPROFILE: dir,
      TERM: 'xterm-256color',
      ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}),
    }),
    cwd: dir,
    cols: 80,
    rows: 24,
    conptyDllPath,
  }
  await client.call(options)
  await expect(client.call(options)).rejects.toThrow('cannot accept')
  await client.call({ op: 'resize', ptyId, cols: 77, rows: 20 })
  await client.call({ op: 'detach' })
  client = await waitFor(connect)
  expect(client.hello.sessions).toMatchObject([{ ptyId, cols: 77, rows: 20 }])
  // ConPTY can query the cursor before the new controller attaches.
  const screen = new Screen(77, 20)
  screen.answer((data) => client.write(ptyId, Buffer.from(data)))
  let output = ''
  client.on('data', (_, data) => {
    output += data.toString()
    screen.write(data)
  })
  await client.call({ op: 'resumeStream' })
  const replay = await client.call<{ dataBase64: string }>({ op: 'getReplayBuffer', ptyId, from: 0 }, (frame) =>
    screen.write(Buffer.from(frame.dataBase64, 'base64')),
  )
  // Replay switches the stream before ConPTY has necessarily received its terminal replies.
  // Observe the PowerShell prompt across replay and live frames before sending the first command.
  if (win) await waitFor(async () => expect((await screen.history(1)).lines.at(-1)).toMatch(/^PS>\s*$/))
  client.write(ptyId, Buffer.from(printLine('live', '-ok')))
  await waitFor(() => expect(output).toContain('live-ok'))
  const tail = await client.call<{ dataBase64: string }>({
    op: 'getReplayBuffer',
    ptyId,
    from: Buffer.from(replay.dataBase64, 'base64').length,
  })
  expect(Buffer.from(tail.dataBase64, 'base64').toString()).toContain('live-ok')
  await client.call({ op: 'drain', enabled: true })
  await expect(client.call({ ...options, ptyId: ptyId + 1 })).rejects.toThrow('cannot accept')
  const exits: number[] = []
  client.on('exit', (_, code) => exits.push(code))
  client.write(ptyId, Buffer.from('exit 7' + ENTER))
  await waitFor(() => expect(client.idle).toBe(true))
  expect(exits).toEqual([7])
})
