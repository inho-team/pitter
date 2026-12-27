import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import WebSocket from 'ws'
import { Clients } from '../src/clients.js'
import { tailscaleCli } from '../src/main.js'
import { macLauncher, type Exec } from '../src/screen-module/launcher-mac.js'
import { cleanup, testDir, waitFor } from './helpers.js'
import { run, script, SCREEN, domain, notFound, printed } from './mac-install-fixture.js'

describe.skipIf(process.platform !== 'darwin')('launcher of the screen app on a Mac', () => {
  /** states uses one entry per print call and keeps using the last one. undefined means not loaded. */
  function fake(states: (string | undefined)[], failing: string[] = [], graceMs = 150) {
    const calls: string[][] = []
    const exec: Exec = (file, args) => {
      expect(file).toBe('launchctl')
      expect(args.at(-1)).toBe(`${domain()}/${SCREEN}`)
      if (args[0] !== 'print') calls.push(args.slice(0, -1))
      if (failing.includes(args[0]!)) return Promise.reject(new Error('launchctl failed'))
      if (args[0] !== 'print') return Promise.resolve('')
      const state = states.length > 1 ? states.shift() : states[0]
      return state ? Promise.resolve(printed(state)) : Promise.reject(notFound(SCREEN))
    }
    return { launcher: macLauncher(exec, graceMs), calls }
  }

  test('launcher.stop does not call kill if the app has already ended', async () => {
    for (const states of [['not running'], [undefined], ['running', 'running', 'not running']]) {
      // Allow plenty of time so the wait does not end before three checks on slow CI. It returns as soon as it sees the app has ended.
      const { launcher, calls } = fake(states, [], 10_000)
      await launcher.stop()
      expect(calls).toEqual([])
    }
  })

  test('launcher.stop ends a remaining app by label and waits until it is gone', async () => {
    const calls: string[] = []
    let dying = 3
    const exec: Exec = (_, args) => {
      calls.push(args[0]!)
      if (args[0] === 'kill') expect(args).toEqual(['kill', 'SIGTERM', `${domain()}/${SCREEN}`])
      const killed = calls.includes('kill')
      return Promise.resolve(printed(killed && dying-- <= 0 ? 'not running' : 'running'))
    }
    // Leave enough time for four checks even on slow CI.
    await macLauncher(exec, 1000).stop()
    expect(calls.filter((c) => c === 'kill')).toHaveLength(1)
    expect(dying).toBeLessThan(0)
  })

  test('launcher.stop does not hang when it cannot end the app, but ends with failure', async () => {
    await expect(fake(['running']).launcher.stop()).rejects.toMatchObject({
      code: 'stop_timeout',
      message: 'The screen app does not end',
    })
    const broken = fake(['running'], ['print', 'kill'])
    await expect(broken.launcher.stop()).rejects.toThrow()
    expect(broken.calls).toEqual([['kill', 'SIGTERM']])
  })

  test('launcher.start ends the previous app if it remains and starts a new one', async () => {
    for (const [state, args] of [
      ['not running', ['kickstart']],
      ['running', ['kickstart', '-k']],
    ] as const) {
      const { launcher, calls } = fake([state])
      await launcher.start()
      expect(calls).toEqual([args])
    }
    await expect(fake(['not running'], ['kickstart']).launcher.start()).rejects.toThrow('launchctl failed')
  })
})

describe.skipIf(process.platform !== 'darwin')('commands on a Mac', () => {
  test('serve --no-terminals handles the screen, and with screen on starts the app through launchd', async ({
    onTestFinished,
  }) => {
    const base = testDir()
    onTestFinished(() => cleanup(base))
    const bin = join(base, 'bin')
    const dir = join(base, 'data')
    const calls = join(base, 'calls')
    mkdirSync(bin, { recursive: true })
    // Puts only this folder in PATH so the real launchctl is not reached.
    const fakeCtl = `#!/bin/sh\necho "$@" >> '${calls}'\n[ "$1" = print ] || exit 0\necho 'Could not find service "x"' >&2\nexit 113\n`
    writeFileSync(join(bin, 'launchctl'), fakeCtl, { mode: 0o755 })
    const serve = [script, 'serve', '--no-terminals', '--dir', dir, '--port', '0', '--no-tailscale']
    const daemon = spawn(process.execPath, serve, {
      env: { PATH: bin, HOME: base },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const exited = new Promise((r) => daemon.once('close', r))
    onTestFinished(async () => {
      daemon.kill()
      await exited
    })
    let log = ''
    daemon.stdout.on('data', (d) => (log += d))
    const port = await waitFor(() => Number(/127\.0\.0\.1:(\d+)/.exec(log)![1]))
    const clients = new Clients(dir)
    const { token } = clients.claim(clients.createCode())!
    const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/screen`, { headers: { authorization: `Bearer ${token}` } })
    const refused = await new Promise((r) => ws.once('error', (e) => r(e.message)))
    // A daemon that does not handle the screen gives 404.
    expect(refused).toContain('403')
    expect(existsSync(calls)).toBe(false)

    const { stdout } = await run(process.execPath, [script, 'screen', 'on', '--dir', dir])
    expect(stdout).toContain('as if sitting in front of it')
    await waitFor(() => expect(readFileSync(calls, 'utf8')).toContain(`kickstart ${domain()}/${SCREEN}\n`))
  })

  test('the default data folder of the commands is Application Support', async ({ onTestFinished }) => {
    const home = testDir()
    onTestFinished(() => cleanup(home))
    const command = async (...args: string[]) =>
      (await run(process.execPath, [script, ...args], { env: { HOME: home, PATH: '' } })).stdout
    expect(await command('status')).toContain('Not installed')
    expect(existsSync(home)).toBe(false)
    await command('screen', 'on')
    const dataDir = join(home, 'Library/Application Support/krill/daemon-data')
    expect(readFileSync(join(dataDir, 'screen.json'), 'utf8')).toContain('true')
    expect(statSync(dataDir).mode & 0o777).toBe(0o700)
    await command('pair', '--address', '100.64.0.9')
    expect(existsSync(join(dataDir, 'code.json'))).toBe(true)
    await expect(command('uninstall', '--data')).rejects.toThrow('--data')
  })

  test('tailscale uses the one inside the app first', () => {
    const bundled = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
    expect(tailscaleCli('darwin', (path) => path === bundled)).toBe(bundled)
    expect(tailscaleCli('darwin', () => false)).toBe('tailscale')
    expect(tailscaleCli('linux', () => true)).toBe('tailscale')
  })
})
