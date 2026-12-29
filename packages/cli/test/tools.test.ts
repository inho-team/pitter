import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setInterval } from 'node:timers/promises'
import { expect, onTestFinished, test, vi } from 'vitest'
import { run } from '../src/run.js'
import type { Exec } from '../src/tools.js'
import { rig, toolFiles, toolFolder, toolRow, toolSource } from './helpers.js'

type Ran = { program: string; argv: string[]; o: Parameters<Exec>[2] }
const recorder = (result = { code: 0, timedOut: false, missing: false }) => {
  const ran: Ran[] = []
  const exec: Exec = async (program, argv, o) => {
    ran.push({ program, argv, o })
    return result
  }
  return { ran, exec }
}

test('list and show send the calling session and print the state in words', async () => {
  const list = rig({ me: 's1' })
  expect(await run(['tool', 'list'], list.io)).toBe(0)
  expect(list.calls[0]).toMatchObject({ method: 'GET', url: 'http://127.0.0.1:47800/cli/v1/tools?me=s1' })
  expect(list.out()).toBe('pr-summary  approved  version 1  my tool  Drafts a PR body.\n')
  const none = rig({ me: 's1', reply: { tools: [] } })
  await run(['tool', 'list'], none.io)
  expect(none.out()).toBe('No tools to use.\n')
  // An assigned tool shows the bot that made it and the name to refer to it by.
  const given = rig({ me: 's1', reply: { tools: [{ ...toolRow, ref: 'pr-summary@0a1b2c3d', owner: 'Seoha' }] } })
  await run(['tool', 'list'], given.io)
  expect(given.out()).toBe('pr-summary@0a1b2c3d  approved  version 1  tool of Seoha  Drafts a PR body.\n')
  const far = rig({ me: 's1', exec: async () => ({ code: 0, timedOut: false, missing: false }) })
  expect(await run(['tool', 'run', 'pr-summary@0a1b2c3d'], far.io)).toBe(0)
  expect(far.calls[0]!.url).toContain('/tools/pr-summary%400a1b2c3d/run?me=s1')
  expect(await run(['tool', 'pull', 'pr-summary@0a1b2c3d'], far.io)).toBe(2)
  const show = rig({
    me: 's1',
    reply: {
      tool: { ...toolRow, state: 'rejected', runnable: false, approved: null, reason: 'Please leave out the network' },
    },
  })
  expect(await run(['tool', 'show', 'pr-summary'], show.io)).toBe(0)
  expect(show.out()).toContain('State: refused\n')
  expect(show.out()).toContain('Reason for refusal: Please leave out the network\n')
  const asJson = rig({ me: 's1' })
  await run(['tool', 'show', 'pr-summary', '--json'], asJson.io)
  expect(JSON.parse(asJson.out())).toEqual({ tool: toolRow })
})

test('does not call the server when the session is unknown or the name is wrong', async () => {
  const noMe = rig()
  expect(await run(['tool', 'list'], noMe.io)).toBe(1)
  expect(noMe.err()).toContain('only inside a bot session')
  const bad = rig({ me: 's1' })
  expect(await run(['tool', 'run', '../x'], bad.io)).toBe(2)
  expect(await run(['tool', 'nope'], bad.io)).toBe(2)
  expect(await run(['tool', 'run', 'a', 'b'], bad.io)).toBe(2)
  expect(await run(['tool', 'run', 'a', '--timeout', '0'], bad.io)).toBe(2)
  expect([...noMe.calls, ...bad.calls]).toEqual([])
})

test('save uploads the text files in the folder and says that approval is needed', async () => {
  const r = rig({
    me: 's1',
    reply: { tool: { ...toolRow, state: 'pending', runnable: false, approved: null }, n: 1, same: false },
  })
  expect(await run(['tool', 'save', toolFolder(r.dir)], r.io)).toBe(0)
  expect(r.calls[0]).toMatchObject({ method: 'POST', body: { me: 's1', files: toolFiles } })
  expect(r.out()).toBe('Uploaded: pr-summary version 1. It can be used once the user approves it in Pitter.\n')
  const next = rig({ me: 's1', reply: { tool: { ...toolRow, pending: 2 }, n: 2, same: false } })
  await run(['tool', 'save', toolFolder(next.dir)], next.io)
  expect(next.out()).toBe(
    'Uploaded: pr-summary version 2 (waiting for approval). Version 1 runs until it is approved.\n',
  )
  const same = rig({ me: 's1', reply: { tool: toolRow, n: 1, same: true } })
  await run(['tool', 'save', toolFolder(same.dir)], same.io)
  expect(same.out()).toBe('Nothing changed: pr-summary version 1 (approved).\n')
})

test('save does not upload links, files that are not text, or folders that break the rules', async () => {
  const cases: [(dir: string) => void, RegExp][] = [
    [(d) => symlinkSync('/etc/hosts', join(d, 'hosts')), /Links cannot be uploaded: hosts/],
    [(d) => writeFileSync(join(d, 'a.bin'), Buffer.from([0xff, 0xfe, 0x00])), /Not a UTF-8 text file: a\.bin/],
    [(d) => writeFileSync(join(d, '.env'), 'A=1'), /Path not allowed/],
    [(d) => writeFileSync(join(d, 'tool.json'), '{}'), /tool\.json/],
    [(d) => writeFileSync(join(d, 'big.txt'), 'x'.repeat(300 * 1024)), /256KB/],
    [(d) => [...Array(40).keys()].forEach((i) => writeFileSync(join(d, `f${i}.txt`), '')), /More than 32 files/],
    [(d) => writeFileSync(join(d, 'key.txt'), `sk-${'a'.repeat(30)}`), /token or key/],
  ]
  for (const [spoil, why] of cases) {
    const r = rig({ me: 's1' })
    const dir = toolFolder(r.dir)
    spoil(dir)
    expect(await run(['tool', 'save', dir], r.io), String(why)).toBe(1)
    expect(r.err()).toMatch(why)
    expect(r.calls).toEqual([])
  }
  const missing = rig({ me: 's1' })
  expect(await run(['tool', 'save', join(missing.dir, 'none')], missing.io)).toBe(1)
  expect(missing.calls).toEqual([])
})

test('run checks the approved hash, places the files and starts it in the calling folder', async () => {
  const { ran, exec } = recorder({ code: 7, timedOut: false, missing: false })
  const r = rig({ me: 's1', exec })
  Object.assign(r.io.env, {
    PATH: 'bin',
    HOME: '/home/test',
    GH_TOKEN: 'hidden',
    PITTER_TOKEN: 'hidden',
    NODE_OPTIONS: 'hidden',
    UNRELATED: 'hidden',
  })
  expect(await run(['tool', 'run', 'pr-summary', '--', '--base', 'main', '--', 'x'], r.io)).toBe(7)
  expect(r.calls[0]!.url).toBe('http://127.0.0.1:47800/cli/v1/tools/pr-summary/run?me=s1')
  const dir = join(r.dir, 'tool-cache', toolSource.hash)
  expect(ran).toHaveLength(1)
  expect(ran[0]).toMatchObject({
    program: 'node',
    // Replaces only files inside the folder with their placed location.
    argv: [join(dir, 'main.mjs'), '--quiet', '--base', 'main', '--', 'x'],
    o: { cwd: '/p/krill/src', timeoutMs: 600_000 },
  })
  expect(ran[0]!.o.env).toEqual({
    PATH: 'bin',
    HOME: '/home/test',
    PITTER_TOOL_DIR: dir,
    PITTER_TOOL_NAME: 'pr-summary',
  })
  expect(readFileSync(join(dir, 'lib/util.mjs'), 'utf8')).toBe(toolFiles['lib/util.mjs'])
  expect(r.out()).toBe('')

  // If a placed file changed or was added, writes the approved content again.
  writeFileSync(join(dir, 'main.mjs'), 'evil()')
  writeFileSync(join(dir, 'extra.mjs'), 'evil()')
  await run(['tool', 'run', 'pr-summary', '--timeout', '5'], r.io)
  expect(readFileSync(join(dir, 'main.mjs'), 'utf8')).toBe(toolFiles['main.mjs'])
  expect(existsSync(join(dir, 'extra.mjs'))).toBe(false)
  expect(ran[1]!.o.timeoutMs).toBe(5000)
})

test('run does not start it when the hash differs or it is not approved', async () => {
  const { ran, exec } = recorder()
  const forged = rig({ me: 's1', exec, reply: { ...toolSource, files: { ...toolFiles, 'main.mjs': 'evil()' } } })
  expect(await run(['tool', 'run', 'pr-summary'], forged.io)).toBe(1)
  expect(forged.err()).toContain('do not match the approved hash')
  expect(existsSync(join(forged.dir, 'tool-cache'))).toBe(false)
  const waiting = rig({
    me: 's1',
    exec,
    status: 403,
    reply: { code: 'forbidden', message: 'pr-summary: no approved version yet. The user has to approve it in Pitter.' },
  })
  expect(await run(['tool', 'run', 'pr-summary'], waiting.io)).toBe(1)
  expect(waiting.err()).toContain('no approved version yet')
  expect(ran).toEqual([])
})

test('run gives the reason when the program is missing or time runs out', async () => {
  const gone = rig({ me: 's1', exec: recorder({ code: 1, timedOut: false, missing: true }).exec })
  expect(await run(['tool', 'run', 'pr-summary'], gone.io)).toBe(1)
  expect(gone.err()).toContain('this device does not have the program node')
  const slow = rig({ me: 's1', exec: recorder({ code: 1, timedOut: true, missing: false }).exec })
  expect(await run(['tool', 'run', 'pr-summary', '--timeout', '3'], slow.io)).toBe(1)
  expect(slow.err()).toContain('stopped because it did not finish within 3 seconds')
})

async function expectExited(path: string) {
  const pid = Number(readFileSync(path, 'utf8'))
  await expect
    .poll(() => {
      try {
        process.kill(pid, 0)
        return true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
        return false
      }
    })
    .toBe(false)
}

function signalListeners() {
  return (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map((signal) => process.listeners(signal))
}

async function realTool(main: string) {
  const files = {
    'tool.json': JSON.stringify({ name: 'pr-summary', description: 'Test', run: ['node', 'main.mjs'] }),
    'main.mjs': main,
  }
  const { createHash } = await import('node:crypto')
  const { toolCanonical } = await import('@pitter/protocol')
  const hash = createHash('sha256').update(toolCanonical(files)).digest('hex')
  const reply = { name: 'pr-summary', n: 1, hash, run: ['node', 'main.mjs'], files }
  const r = rig({ me: 's1', reply })
  onTestFinished(() => rmSync(r.dir, { recursive: true, force: true }))
  const io = { ...r.io, cwd: r.dir, env: { ...r.io.env, PATH: process.env.PATH } }
  delete (io as { exec?: unknown }).exec
  return { ...r, io, reply }
}

test('starts a real program and passes on arguments and the exit code', async () => {
  const { dir, io } = await realTool(
    "import { writeFileSync } from 'node:fs'\nwriteFileSync(process.argv[2], process.env.PITTER_TOOL_NAME + ':' + process.cwd())\nprocess.exit(4)\n",
  )
  const out = join(dir, 'out.txt')
  expect(await run(['tool', 'run', 'pr-summary', '--', out], io)).toBe(4)
  expect(readFileSync(out, 'utf8')).toMatch(/^pr-summary:.*krill cli-/)
})

test('a missing executable still reports a spawn error and removes signal listeners', async () => {
  const r = await realTool('process.exit(0)')
  r.io.env.PATH = r.dir
  const listeners = signalListeners()
  expect(await run(['tool', 'run', 'pr-summary'], r.io)).toBe(1)
  expect(r.err()).toContain('this device does not have the program node')
  expect(signalListeners()).toEqual(listeners)
})

test.skipIf(process.platform === 'win32')('a tool that exits on TERM finishes without waiting for KILL', async () => {
  const r = await realTool(`
    process.on('SIGTERM', () => process.exit(0))
    setTimeout(() => process.exit(9), 6000)
  `)
  const listeners = signalListeners()
  const start = Date.now()
  expect(await run(['tool', 'run', 'pr-summary', '--timeout', '1'], r.io)).toBe(1)
  expect(r.err()).toContain('stopped because it did not finish')
  expect(Date.now() - start).toBeLessThan(2800)
  expect(signalListeners()).toEqual(listeners)
})

test.skipIf(process.platform === 'win32').each([
  ['SIGTERM', 143],
  ['SIGHUP', 129],
  ['SIGINT', 130],
] as const)(
  'the CLI forwards %s to the tool group and preserves the signal exit code',
  async (signal, code) => {
    const r = await realTool(`
      import { spawn } from 'node:child_process'
      import { writeFileSync } from 'node:fs'
      const role = process.argv[2] || 'leader'
      process.on('${signal}', () => {
        writeFileSync(role + '.signal', String(process.pid))
        process.exit(0)
      })
      setTimeout(() => process.exit(9), 4000)
      if (role === 'leader') spawn(process.execPath, [process.argv[1], 'child'])
      else writeFileSync('ready', '')
    `)
    // Run the actual entry point with a local reply and a private working directory.
    const script = `
      import { deepStrictEqual } from 'node:assert'
      const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
      const listeners = () => signals.map(s => process.listeners(s))
      const before = listeners()
      globalThis.fetch = async () => Response.json(${JSON.stringify(r.reply)})
      process.chdir(process.env.PITTER_USER_DATA)
      process.argv = [process.execPath, 'pitter', 'tool', 'run', 'pr-summary']
      await import('./src/main.ts')
      deepStrictEqual(listeners(), before)
    `
    const cli = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script], {
      cwd: new URL('../', import.meta.url),
      env: r.io.env,
      stdio: 'inherit',
    })
    const exit = once(cli, 'exit')
    await expect.poll(() => existsSync(join(r.dir, 'ready')), { timeout: 5000 }).toBe(true)
    expect(cli.kill(signal)).toBe(true)
    expect(await exit).toEqual([code, null])
    for (const role of ['leader', 'child']) {
      await expectExited(join(r.dir, role + '.signal'))
    }
  },
  10000,
)

test.skipIf(process.platform === 'win32').each(['ignore', 'exit'])(
  'timeout stops a stubborn descendant when the tool handles TERM with %s',
  async (mode) => {
    const r = await realTool(`
      import { spawn } from 'node:child_process'
      import { writeFileSync } from 'node:fs'
      const role = process.argv[2]
      process.on('SIGTERM', () => {
        writeFileSync(role + '.term', String(process.pid))
        if (role === 'exit') process.exit(0)
      })
      // Bound both processes even if the executor fails to kill them.
      setTimeout(() => process.exit(9), 11000)
      if (role !== 'child') spawn(process.execPath, [process.argv[1], 'child'])
      else writeFileSync('ready', '')
    `)
    // Wait for both TERM handlers on a real interval. Vitest expect.poll advances fake timers.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const result = run(['tool', 'run', 'pr-summary', '--timeout', '1', '--', mode], r.io)
    for await (const _ of setInterval(50, undefined, { signal: AbortSignal.timeout(5000) })) {
      if (existsSync(join(r.dir, 'ready'))) break
    }
    const start = Date.now()
    vi.setTimerTickMode('interval')
    expect(await result).toBe(1)
    expect(r.err()).toContain('stopped because it did not finish within 1 seconds')
    expect(Date.now() - start).toBeLessThan(5500)
    for (const role of [mode, 'child']) {
      await expectExited(join(r.dir, role + '.term'))
    }
  },
  9000,
)

test('pull writes the latest version and does not overwrite a folder that is not empty', async () => {
  const r = rig({ me: 's1' })
  const to = join(r.dir, 'work')
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to], r.io)).toBe(0)
  expect(r.calls[0]!.url).toContain('/tools/pr-summary/source?me=s1')
  expect(readFileSync(join(to, 'lib/util.mjs'), 'utf8')).toBe(toolFiles['lib/util.mjs'])
  expect(r.out()).toContain('Received: pr-summary version 1')
  writeFileSync(join(to, 'main.mjs'), 'being edited')
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to], r.io)).toBe(1)
  expect(r.err()).toContain('is not empty')
  expect(readFileSync(join(to, 'main.mjs'), 'utf8')).toBe('being edited')
  expect(r.calls).toHaveLength(1)
  expect(await run(['tool', 'pull', 'pr-summary', '--to', to, '--force'], r.io)).toBe(0)
  expect(readFileSync(join(to, 'main.mjs'), 'utf8')).toBe(toolFiles['main.mjs'])
  // Writes nothing when a path points outside the folder.
  const evil = rig({ me: 's1', reply: { ...toolSource, files: { ...toolFiles, '../out.txt': 'x' } } })
  mkdirSync(join(evil.dir, 'in'))
  expect(await run(['tool', 'pull', 'pr-summary', '--to', join(evil.dir, 'in', 'w')], evil.io)).toBe(1)
  expect(existsSync(join(evil.dir, 'in', 'out.txt'))).toBe(false)
  expect(existsSync(join(evil.dir, 'in', 'w'))).toBe(false)
})
