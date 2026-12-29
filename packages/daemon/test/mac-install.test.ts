import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { readCurrent, writeCurrent } from '../src/install/current.js'
import { refuseSelf } from '../src/install/install.js'
import { askLauncher } from '../src/install/launcher-status.js'
import { agentPlists } from '../src/install/mac.js'
import { cleanup, testDir, waitFor } from './helpers.js'
import {
  run,
  sha256,
  DAEMON,
  SCREEN,
  BUNDLE,
  EXE,
  domain,
  infoPlist,
  stub,
  plist,
  world,
} from './mac-install-fixture.js'

describe.skipIf(process.platform !== 'darwin')('Mac installation', () => {
  installationTests()
  recoveryTests()
})

function installationTests() {
  test('creates two agents and passes the plutil check', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    expect(await w.install(w.pack('p'))).toEqual({ appChanged: true })
    const { runtime, app } = readCurrent(w.root)!
    expect(app).toBe(sha256(stub('a')).slice(0, 12))
    expect(await askLauncher(w.root)).toEqual({ runtime, app, ready: true })
    const files = [DAEMON, SCREEN].map((l) => join(w.agents, `${l}.plist`))
    await run('/usr/bin/plutil', ['-lint', ...files])
    const at = join(w.root, 'runtime', runtime)
    expect(await plist(files[0]!)).toEqual({
      Label: DAEMON,
      ProgramArguments: [join(at, 'node'), join(at, 'launcher.mjs'), w.root],
      RunAtLoad: true,
      KeepAlive: { SuccessfulExit: false },
      LimitLoadToSessionType: 'Aqua',
      Umask: 0o77,
    })
    // Without RunAtLoad and KeepAlive, it starts only when the daemon calls for it.
    expect(await plist(files[1]!)).toEqual({
      Label: SCREEN,
      ProgramArguments: [join(w.app, EXE), '--dir', w.dataDir],
      ProcessType: 'Interactive',
      StandardErrorPath: join(w.root, 'screen.log'),
      ThrottleInterval: 1,
    })
    for (const file of files) expect(statSync(file).mode & 0o777).toBe(0o644)
    expect(statSync(join(w.root, 'current.json')).mode & 0o777).toBe(0o600)
    for (const dir of [w.root, w.dataDir]) expect(statSync(dir).mode & 0o777).toBe(0o700)
    for (const file of [join(at, 'node'), join(w.app, EXE)]) expect(statSync(file).mode & 0o777).toBe(0o755)
    expect(readFileSync(join(w.app, 'Contents/_CodeSignature/CodeResources'), 'utf8')).toBe('signature')
    expect([...w.loaded.keys()].sort()).toEqual([DAEMON, SCREEN])
    expect(w.verbs()).not.toContain('kickstart')
  })

  test('the plist is correct even with Korean characters, spaces and & in the home path', async ({
    onTestFinished,
  }) => {
    const dir = testDir()
    onTestFinished(() => cleanup(dir))
    mkdirSync(dir)
    const home = `/Users/김 <a> & "b" 'c'`
    const { daemon, screen } = agentPlists({ home, runtime: 'r1' })
    writeFileSync(join(dir, 'd.plist'), daemon)
    writeFileSync(join(dir, 's.plist'), screen)
    const root = `${home}/Library/Application Support/krill/daemon`
    expect((await plist(join(dir, 'd.plist'))).ProgramArguments).toEqual([
      `${root}/runtime/r1/node`,
      `${root}/runtime/r1/launcher.mjs`,
      root,
    ])
    expect((await plist(join(dir, 's.plist'))).ProgramArguments).toEqual([
      `${home}/Applications/${BUNDLE}/${EXE}`,
      '--dir',
      `${root}-data`,
    ])
  })

  test('does not replace the app if it is the same, and gives appChanged if it differs', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    const again = /allowed again/
    expect(w.logs.join('\n')).not.toMatch(again)
    const before = statSync(w.app).ino
    w.calls.length = 0
    expect(await w.install(w.pack('q', { 'daemon.mjs': stub('b') }))).toEqual({ appChanged: false })
    // If only the daemon file changed, launchd is left alone and the running launcher takes over.
    expect(w.verbs()).toEqual([])
    expect(await askLauncher(w.root)).toMatchObject({ app: sha256(stub('b')).slice(0, 12), ready: true })
    expect(statSync(w.app).ino).toBe(before)

    // If the app is running, it is replaced after it ends.
    w.loaded.get(SCREEN)!.running = true
    expect(await w.install(w.pack('r', { [`${BUNDLE}/${EXE}`]: 'app 2' }))).toEqual({ appChanged: true })
    expect(w.calls).toContainEqual(['launchctl', 'kill', 'SIGTERM', `${domain()}/${SCREEN}`])
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')
    expect(statSync(join(w.app, EXE)).mode & 0o777).toBe(0o755)
    expect(readdirSync(dirname(w.app))).toEqual([BUNDLE])
    expect(w.logs.join('\n')).toMatch(again)
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test("clears that app's permission records only when the app changes, and finishes installing and removing even if that fails", async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    // Without the bundle ID, the permissions of every app are cleared. Clear while the app exists and is not running.
    const both = (app: string) =>
      ['ScreenCapture', 'Accessibility'].map((service) => ({
        args: ['reset', service, SCREEN],
        app,
        loaded: 0,
      }))
    await w.install(w.pack('p'))
    expect(w.resets.splice(0)).toEqual(both('app 1'))
    await w.install(w.pack('q', { 'daemon.mjs': stub('b'), 'runtime/launcher.mjs': 'launcher 2' }))
    expect(w.resets).toEqual([])
    await w.install(w.pack('r', { [`${BUNDLE}/${EXE}`]: 'app 2' }))
    expect(w.resets.splice(0)).toEqual(both('app 1')) // done before replacing, so that the next install clears again even if the replacement is interrupted
    expect(w.logs.join('\n')).not.toContain('tccutil')
    await w.uninstall()
    expect(w.resets.splice(0)).toEqual(both('app 2'))

    w.odd.tccutilFails = true
    const byHand = `  tccutil reset ScreenCapture ${SCREEN}\n  tccutil reset Accessibility ${SCREEN}`
    expect(await w.install(w.pack('s'))).toEqual({ appChanged: true })
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
    expect(w.calls.filter(([file]) => file === 'tccutil').slice(-2)).toEqual(
      both('').map(({ args }) => ['tccutil', ...args]),
    )
    expect(w.logs.join('\n')).toContain(byHand)
    w.logs.length = 0
    await w.uninstall()
    expect(existsSync(w.app)).toBe(false)
    expect(w.logs.join('\n')).toContain(byHand)
  })

  test('registrations and the on/off state remain after reinstalling', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    writeFileSync(join(w.dataDir, 'clients.json'), '[1]')
    writeFileSync(join(w.dataDir, 'screen.json'), '{"enabled":true}')
    const before = readCurrent(w.root)!
    const pack = w.pack('q', { 'runtime/launcher.mjs': 'launcher 2' })
    w.calls.length = 0
    w.busy.left = 2
    await w.install(pack)
    // If the launcher or node changed, unloads from launchd and loads again with the new plist.
    const after = readCurrent(w.root)!
    expect(after.runtime).not.toBe(before.runtime)
    expect(after.stopped).toBeUndefined()
    expect(w.verbs()).toEqual(['bootout', 'bootout', ...Array<string>(4).fill('bootstrap')])
    const { ProgramArguments } = await plist(join(w.agents, `${DAEMON}.plist`))
    expect((ProgramArguments as string[])[0]).toContain(after.runtime)
    expect(await askLauncher(w.root)).toEqual({ runtime: after.runtime, app: after.app, ready: true })
    // Installing the identical bundle again stops nothing.
    w.calls.length = 0
    expect(await w.install(pack)).toEqual({ appChanged: false })
    expect(w.verbs()).toEqual([])
    expect(readFileSync(join(w.dataDir, 'clients.json'), 'utf8')).toBe('[1]')
    expect(readFileSync(join(w.dataDir, 'screen.json'), 'utf8')).toBe('{"enabled":true}')
  })

  test('can be installed again after removal or while the launcher is off', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const pack = w.pack('p')
    await w.install(pack)
    // Leaves only stopped, like a removal interrupted partway. The launcher ends on its own.
    writeCurrent(w.root, { ...readCurrent(w.root)!, stopped: true })
    await waitFor(() => expect(w.loaded.get(DAEMON)!.running).toBe(false))
    await w.install(pack)
    expect(readCurrent(w.root)!.stopped).toBeUndefined()
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
    await w.uninstall()
    expect(await w.install(pack)).toEqual({ appChanged: true })
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test('removal deletes only Pitter files and keeps the data folder and serve entries that are not ours', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    writeFileSync(join(w.dataDir, 'clients.json'), '[]')
    const others = [
      join(w.agents, 'com.other.plist'),
      join(w.home, 'Applications/Other.app'),
      join(dirname(w.root), 'krill.db'),
    ]
    for (const file of others) writeFileSync(file, 'not ours')
    writeFileSync(join(w.root, 'screen.log'), 'why it ended')
    w.serve({ TCP: { 47810: { TCPForward: '127.0.0.1:5432' }, 443: { HTTPS: true } } })
    w.logs.length = 0
    let before: string[] = []
    w.odd.onBootout = () => {
      if (before.length === 0) before = [...w.logs]
    }
    await w.uninstall()
    // Unloads only after reporting everything that will be unloaded and deleted.
    expect(w.verbs().slice(-2)).toEqual(['bootout', 'bootout'])
    expect(before).toEqual(
      expect.arrayContaining([DAEMON, SCREEN].map((l) => expect.stringContaining(`Unloading: ${l}`))),
    )
    const removed = [w.app, join(w.agents, `${DAEMON}.plist`), join(w.agents, `${SCREEN}.plist`), w.root]
    for (const path of removed) {
      expect(existsSync(path)).toBe(false)
      expect(before.join('\n')).toContain(path)
    }
    for (const path of [...others, join(w.dataDir, 'clients.json')]) expect(existsSync(path)).toBe(true)
    expect(w.loaded.size).toBe(0)
    expect(await askLauncher(w.root)).toBeUndefined()
    expect(w.calls.filter(([file]) => file === 'tailscale')).toEqual([['tailscale', 'serve', 'status', '--json']])

    // If the entry is ours, only that one is turned off. Calling it again after it is deleted is fine.
    w.serve({ TCP: { 47810: { TCPForward: '127.0.0.1:47810' }, 443: { HTTPS: true } } })
    await w.uninstall()
    expect(w.calls.at(-1)).toEqual(['tailscale', 'serve', '--tcp=47810', 'off'])
    expect(w.logs.join('\n')).toContain('47810')
  })
}

function recoveryTests() {
  test('even if the launcher is stuck and does not answer, unloads it through launchd and installs again or removes', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    const pack = w.pack('p')
    await w.install(pack)
    await w.hangLauncher()
    await w.install(pack)
    expect(w.logs.join('\n')).toContain('does not answer')
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })

    await w.hangLauncher()
    await w.uninstall()
    expect(w.loaded.size).toBe(0)
    for (const path of [w.root, w.app]) expect(existsSync(path)).toBe(false)
  })

  test('even if the screen app does not end, unloads it through launchd and installs again or removes', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    w.odd.appIgnoresKill = true
    w.loaded.get(SCREEN)!.running = true
    expect(await w.install(w.pack('q', { [`${BUNDLE}/${EXE}`]: 'app 2' }))).toEqual({ appChanged: true })
    expect(w.logs.join('\n')).toContain('The screen app does not end')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')

    w.loaded.get(SCREEN)!.running = true
    await w.uninstall()
    expect(w.loaded.size).toBe(0)
    for (const path of [w.root, w.app]) expect(existsSync(path)).toBe(false)
  })

  test('if bootout reports failure but the item was unloaded, continues; if it is still there, deletes nothing', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    w.odd.bootoutFails = true
    await w.install(w.pack('q', { 'runtime/launcher.mjs': 'launcher 2' }))
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })

    w.odd.stays = DAEMON
    await expect(w.uninstall(300)).rejects.toThrow('Boot-out failed')
    for (const path of [join(w.root, 'runtime'), w.app, join(w.agents, `${DAEMON}.plist`)])
      expect(existsSync(path)).toBe(true)
    delete w.odd.stays
    await w.uninstall()
    expect(existsSync(w.root)).toBe(false)
  })

  test('installs and removes even if a partly written staging folder remains', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const left = ['screen.new', 'screen.old'].map((name) => join(w.root, name))
    // A leftover without Info.plist is inside our folder, so it is ours too.
    const leave = () => {
      for (const dir of left) {
        mkdirSync(join(dir, 'Contents/MacOS'), { recursive: true })
        writeFileSync(join(dir, EXE), 'partly written')
      }
    }
    leave()
    const pack = w.pack('p')
    await w.install(pack)
    for (const dir of left) expect(existsSync(dir)).toBe(false)
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 1')
    expect(readdirSync(dirname(w.app))).toEqual([BUNDLE])
    // Cleans up even if the app is unchanged.
    leave()
    expect(await w.install(pack)).toEqual({ appChanged: false })
    for (const dir of left) expect(existsSync(dir)).toBe(false)
    leave()
    await w.uninstall()
    expect(existsSync(w.root)).toBe(false)
  })

  test('if the new app cannot be put in place, restores the previous one; if it fails after that, leaves the permission notice', async ({
    onTestFinished,
  }) => {
    const w = world(onTestFinished)
    await w.install(w.pack('p'))
    const pack = w.pack('q', { [`${BUNDLE}/${EXE}`]: 'app 2' })
    w.odd.onBootout = (label) => {
      if (label === SCREEN) renameSync(join(w.root, 'screen.new'), join(w.root, 'moved away'))
    }
    await expect(w.install(pack)).rejects.toThrow('install again')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 1')
    expect(w.logs.join('\n')).not.toContain('allowed again')

    // It was already unloaded above, so load it again.
    w.loaded.set(SCREEN, { running: false })
    const blocked = join(w.agents, `${SCREEN}.plist.tmp`)
    w.odd.onBootout = () => mkdirSync(blocked, { recursive: true })
    await expect(w.install(pack)).rejects.toThrow('install again')
    expect(readFileSync(join(w.app, EXE), 'utf8')).toBe('app 2')
    expect(w.logs.join('\n')).toContain('allowed again')
    rmdirSync(blocked)
    delete w.odd.onBootout
    await w.install(pack)
    expect(await askLauncher(w.root)).toMatchObject({ ready: true })
  })

  test("neither replaces nor deletes someone else's app or agents with the same name", async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const info = join(w.app, 'Contents/Info.plist')
    mkdirSync(dirname(info), { recursive: true })
    writeFileSync(info, infoPlist('com.other'))
    await expect(w.install(w.pack('p'))).rejects.toThrow(BUNDLE)
    expect(existsSync(w.root)).toBe(false)
    renameSync(w.app, `${w.app}.bak`)

    const agent = join(w.agents, `${DAEMON}.plist`)
    const foreign = '<plist><dict><key>Label</key><string>com.other</string></dict></plist>'
    mkdirSync(w.agents, { recursive: true })
    writeFileSync(agent, foreign)
    await expect(w.install(w.pack('q'))).rejects.toThrow(`${DAEMON}.plist`)
    expect(existsSync(w.root)).toBe(false)
    expect(w.verbs()).toEqual([])

    renameSync(`${w.app}.bak`, w.app)
    w.loaded.set(DAEMON, { running: false })
    await w.uninstall()
    expect(readFileSync(agent, 'utf8')).toBe(foreign)
    expect(existsSync(info)).toBe(true)
    expect(w.loaded.has(DAEMON)).toBe(true)
    expect(w.resets).toEqual([])
    for (const path of [agent, w.app]) expect(w.logs.join('\n')).toContain(path)
  })

  test('changes nothing if the bundle is corrupt or has invalid names', async ({ onTestFinished }) => {
    const w = world(onTestFinished)
    const native = w.pack('altered', { 'runtime/bin/prebuilds/darwin-arm64/pty.node': 'changed' })
    await expect(w.install(native)).rejects.toThrow('Unverified terminal file')
    const broken = w.pack('p')
    writeFileSync(join(broken, BUNDLE, EXE), 'changed')
    await expect(w.install(broken)).rejects.toThrow('krill-screen')
    const missing = w.pack('q')
    unlinkSync(join(missing, 'runtime/node'))
    await expect(w.install(missing)).rejects.toThrow('runtime/node')
    for (const name of [`${BUNDLE}/../../x`, 'a b/x', `x/${BUNDLE}/y`])
      await expect(w.install(w.pack('r', { [name]: 'x' }))).rejects.toThrow('Invalid file name')
    expect(existsSync(join(w.home, 'Library'))).toBe(false)
    expect(w.calls).toEqual([])
  })

  test('the installed node cannot remove itself', () => {
    expect(() => refuseSelf('/h/krill/daemon', '/h/krill/daemon/runtime/r/node')).toThrow('cannot remove themselves')
    expect(() => refuseSelf('/h/krill/daemon', '/h/krill/daemon-data/node')).not.toThrow()
  })
}
