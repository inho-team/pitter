import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { HostClient, HostRefused } from '../src/host/client.js'
import { hostAddress, startHost } from '../src/host/process.js'
import { cleanup, conptyDllPath, hostBinary, isAlive, printLine, testDir, testShell, waitFor, win } from './helpers.js'

type OnFinished = (fn: () => Promise<void> | void) => void

async function start(onFinished: OnFinished, dir = testDir()) {
  onFinished(() => cleanup(dir))
  return { dir, ...(await startHost({ binary: hostBinary, dir, idleTimeoutMs: 2000 })) }
}

async function echo(host: { endpoint: string; tokenPath: string }, cwd: string, onFinished: OnFinished) {
  const client = await HostClient.connect({ ...host, startBuffered: false })
  onFinished(() => client.destroy())
  let out = Buffer.alloc(0)
  client.on('data', (ptyId, data) => {
    if (ptyId !== 1) return
    out = Buffer.concat([out, data])
    if (data.includes('\x1b[c')) client.write(1, Buffer.from('\x1b[?61;4c'))
  })
  const env = Object.entries(process.env)
  const size = { cols: 80, rows: 24 }
  await client.call({ op: 'spawn', ptyId: 1, ...testShell(), cwd, env, ...size, ...(win ? { conptyDllPath } : {}) })
  client.write(1, Buffer.from(printLine('한글', '-42')))
  await waitFor(() => expect(out.toString('utf8')).toContain('한글-42'))
  return client
}

test('starts a shell and handles input and output. The host PID is a real process', async ({ onTestFinished }) => {
  const host = await start(onTestFinished)
  const client = await echo(host, host.dir, onTestFinished)
  expect(isAlive(client.hello.pid)).toBe(true)
})

test('the host starts even in a folder with spaces and Korean characters', async ({ onTestFinished }) => {
  const parent = testDir()
  const dir = join(parent, '한글 폴더')
  mkdirSync(dir, { recursive: true })
  onTestFinished(() => cleanup(parent))
  const host = await start(onTestFinished, dir)
  await echo(host, dir, onTestFinished)
})

test('a wrong token is refused', async ({ onTestFinished }) => {
  const { dir, endpoint } = await start(onTestFinished)
  const wrong = join(dir, 'wrong.token')
  writeFileSync(wrong, '0'.repeat(64))
  // On Windows the host writes the reason and drops the pipe right away, so the reason may be lost before it is read.
  await expect(HostClient.connect({ endpoint, tokenPath: wrong, startBuffered: false })).rejects.toThrow(
    win ? /unauthorized|The host did not accept the connection/ : 'unauthorized',
  )
})

test('if the host drops without a reply, the error explains why', async ({ onTestFinished }) => {
  // On Windows, when a daemon is already attached, the pipe closes before the refusal arrives.
  const dir = testDir()
  mkdirSync(dir)
  onTestFinished(() => cleanup(dir))
  const { endpoint, tokenPath } = hostAddress(dir)
  writeFileSync(tokenPath, 'x')
  const server = createServer((s) => s.once('data', () => s.destroy())).listen(endpoint)
  onTestFinished(() => new Promise((r) => server.close(() => r())))
  await expect(HostClient.connect({ endpoint, tokenPath, startBuffered: true })).rejects.toBeInstanceOf(HostRefused)
})

test.skipIf(win)('reports right away that the socket path is too long', async () => {
  const dir = join(testDir(), 'x'.repeat(100))
  await expect(startHost({ binary: hostBinary, dir, idleTimeoutMs: 2000 })).rejects.toThrow('Host socket path too long')
})

test('the driver owns the shell, rejects a stale PID and reaps the shell on holder shutdown', async ({
  onTestFinished,
}) => {
  const host = await start(onTestFinished)
  const client = await echo(host, host.dir, onTestFinished)
  await client.call({ op: 'detach' })
  const attached = await waitFor(() => HostClient.connect({ ...host, startBuffered: false }))
  onTestFinished(() => attached.destroy())
  const { pid, ptyId } = attached.hello.sessions[0]!
  expect(pid).toBeGreaterThan(0)
  expect(pid).not.toBe(attached.hello.pid)
  await expect(attached.call({ op: 'terminateJob', ptyId, shellPid: process.pid })).rejects.toThrow('Shell PID changed')
  expect(isAlive(pid)).toBe(true)
  await attached.call({ op: 'shutdown' }).catch(() => undefined)
  await waitFor(() => expect(isAlive(pid)).toBe(false))
})

test.runIf(win)(
  'closing a terminal ends its shell and detached child but leaves other terminals usable',
  async ({ onTestFinished }) => {
    const host = await start(onTestFinished)
    const client = await echo(host, host.dir, onTestFinished)
    const script = join(host.dir, 'detached.cjs')
    const ready = join(host.dir, 'child.ready')
    writeFileSync(
      script,
      `
      setTimeout(() => process.exit(0), 45000)
      if (process.argv[2]) {
        require('node:fs').writeFileSync(process.argv[2], JSON.stringify({ pid: process.pid, parent: process.ppid }))
      } else {
        require('node:child_process').spawn(process.execPath, [__filename, ${JSON.stringify(ready)}], {
          cwd: require('node:os').tmpdir(), detached: true, stdio: 'ignore',
        }).unref()
      }
    `,
    )
    const started = performance.now()
    const { pid: shellPid } = await client.call<{ pid: number }>({
      op: 'spawn',
      ptyId: 2,
      file: process.execPath,
      args: [script],
      cwd: host.dir,
      env: Object.entries(process.env),
      cols: 80,
      rows: 24,
      conptyDllPath,
    })
    const child = await waitFor<{ pid: number; parent: number }>(() => JSON.parse(readFileSync(ready, 'utf8')), 10_000)
    expect(child.parent).toBe(shellPid)
    expect(child.pid).toBeGreaterThan(0)
    expect(isAlive(shellPid)).toBe(true)
    expect(isAlive(child.pid)).toBe(true)

    await client.call({ op: 'terminateJob', ptyId: 2, shellPid })
    await client.call({ op: 'dispose', ptyId: 2 })
    await waitFor(() => {
      expect(isAlive(shellPid), 'shell still running').toBe(false)
      expect(isAlive(child.pid), 'detached child still running').toBe(false)
    }, 5000)
    expect(performance.now() - started).toBeLessThan(30_000)

    let output = ''
    client.on('data', (ptyId, data) => {
      if (ptyId === 1) output += data.toString()
    })
    client.write(1, Buffer.from(printLine('still', '-running')))
    await waitFor(() => expect(output).toContain('still-running'))
  },
)

test.skipIf(win)('split UTF-8, resize and ordered output survive a detach during input', async ({ onTestFinished }) => {
  const host = await start(onTestFinished)
  const client = await echo(host, host.dir, onTestFinished)
  await client.call({ op: 'resize', ptyId: 1, cols: 93, rows: 33 })
  const input = Buffer.from("stty size; printf '%s%s\\n' '한글' '-once'; exit 6\n")
  const cut = input.indexOf('한') + 1
  client.write(1, input.subarray(0, cut))
  await client.call({ op: 'detach' })
  const next = await waitFor(() => HostClient.connect({ ...host, startBuffered: false }))
  onTestFinished(() => next.destroy())
  const output: Buffer[] = []
  next.on('data', (_, data) => output.push(data))
  let code: number | undefined
  next.on('exit', (_, exitCode) => (code = exitCode))
  next.write(1, input.subarray(cut))
  await waitFor(() => expect(code).toBe(6))
  const text = Buffer.concat(output).toString()
  expect(text).toMatch(/33 93\r?\n한글-once/)
  expect(text.match(/한글-once/g)).toHaveLength(1)
})
