import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { macInstaller, REOPEN, replaceableBundle, requirement, type Run } from '../src/mac-install.js'

let root: string
let apps: string
let bundle: string
let file: string
const TEAM = 'ABCDE12345'

function makeApp(path: string, version: string) {
  mkdirSync(join(path, 'Contents', 'MacOS'), { recursive: true })
  writeFileSync(join(path, 'Contents', 'version'), version)
}
const versionAt = (path: string) => readFileSync(join(path, 'Contents', 'version'), 'utf8')

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pitter-mac-install-'))
  apps = join(root, 'Applications')
  bundle = join(apps, 'Pitter.app')
  file = join(root, 'update-install.json')
  makeApp(bundle, '1.0.0')
})
afterEach(() => {
  chmodSync(apps, 0o755)
  rmSync(root, { recursive: true, force: true })
})

/** Stands in for the macOS tools. The image holds an app of the given version. */
function setup({ inside = '1.1.0', team = TEAM, fail = '' } = {}) {
  const calls: string[][] = []
  const run = vi.fn<Run>(async (program, args) => {
    const name = program.split('/').at(-1)!
    calls.push([name, ...args])
    if (fail && [name, ...args].join(' ').includes(fail)) throw Error('failed: ' + fail)
    if (name === 'codesign') return args[0] === '-dv' ? `TeamIdentifier=${team}\n` : ''
    if (name === 'hdiutil' && args[0] === 'attach')
      makeApp(join(args[args.indexOf('-mountpoint') + 1]!, 'Pitter.app'), inside)
    if (name === 'hdiutil' && args[0] === 'detach') rmSync(join(args.at(-1)!, 'Pitter.app'), { recursive: true })
    if (name === 'ditto') cpSync(args[1]!, args[2]!, { recursive: true })
    if (name === 'plutil') return versionAt(dirname(dirname(args.at(-1)!))) + '\n'
    if (name === 'rm') rmSync(args.at(-1)!, { recursive: true, force: true })
    return ''
  })
  const open = vi.fn()
  const start = () => macInstaller({ file, execPath: join(bundle, 'Contents', 'MacOS', 'Pitter'), run, open })
  return { calls, open, start, installer: start() }
}
const staged = () => readdirSync(apps).filter((n) => n.startsWith('.pitter-update-'))

test('replaces the app only on quit and keeps the old one until the new one has started', async () => {
  const { installer, open, start, calls } = setup()
  expect(await installer.prepare('/image.dmg', '1.1.0')).toBe(true)
  expect(versionAt(bundle)).toBe('1.0.0')
  expect(open).not.toHaveBeenCalled()
  installer.swap()
  installer.swap()
  expect(versionAt(bundle)).toBe('1.1.0')
  const [dir] = staged()
  expect(versionAt(join(apps, dir!, 'old.app'))).toBe('1.0.0')
  expect(open).toHaveBeenCalledExactlyOnceWith(bundle, join(apps, dir!))
  await start().finish('1.1.0')
  expect(staged()).toEqual([])
  expect(existsSync(file)).toBe(false)
  expect(calls).toContainEqual([
    'codesign',
    '--verify',
    '--strict',
    '--deep',
    '-R=' + requirement(TEAM),
    expect.any(String),
  ])
})

test('quitting without an update changes nothing', () => {
  const { installer, open } = setup()
  installer.swap()
  expect(versionAt(bundle)).toBe('1.0.0')
  expect(open).not.toHaveBeenCalled()
})

test.each([
  ['a bad signature', { fail: 'codesign --verify' }],
  ['another version', { inside: '1.0.5' }],
])('rejects %s and leaves nothing behind', async (_, options) => {
  const { installer, open } = setup(options)
  await expect(installer.prepare('/image.dmg', '1.1.0')).rejects.toThrow()
  installer.swap()
  expect(versionAt(bundle)).toBe('1.0.0')
  expect(staged()).toEqual([])
  expect(open).not.toHaveBeenCalled()
})

test.each([
  ['the running app has no team', { team: 'not set' }],
  ['the image does not mount', { fail: 'hdiutil attach' }],
  ['the copy fails', { fail: 'ditto' }],
])('leaves installation to the user if %s', async (_, options) => {
  const { installer } = setup(options)
  expect(await installer.prepare('/image.dmg', '1.1.0')).toBe(false)
  expect(staged()).toEqual([])
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'cannot replace an app in a folder it cannot write to',
  () => {
    chmodSync(apps, 0o555)
    expect(replaceableBundle(join(bundle, 'Contents', 'MacOS', 'Pitter'))).toBeUndefined()
  },
)
test('cannot replace a translocated app or a bare executable', () => {
  const moved = join(root, 'AppTranslocation', 'x', 'd', 'Pitter.app')
  makeApp(moved, '1.0.0')
  expect(replaceableBundle(join(moved, 'Contents', 'MacOS', 'Pitter').replaceAll('\\', '/'))).toBeUndefined()
  expect(replaceableBundle('/usr/local/bin/node')).toBeUndefined()
})

test('puts the old app back if the new one cannot be moved, and does not try that version again', async () => {
  const { installer, open, start } = setup()
  await installer.prepare('/image.dmg', '1.1.0')
  rmSync(join(apps, staged()[0]!, 'Pitter.app'), { recursive: true })
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  installer.swap()
  log.mockRestore()
  expect(versionAt(bundle)).toBe('1.0.0')
  expect(open).toHaveBeenCalledOnce()
  const next = start()
  await next.finish('1.0.0')
  expect(staged()).toEqual([])
  expect(await next.prepare('/image.dmg', '1.1.0')).toBe(false)
  expect(await setup({ inside: '1.2.0' }).installer.prepare('/image.dmg', '1.2.0')).toBe(true)
})

test('an update abandoned before quitting is cleaned up and can be tried again', async () => {
  const { installer, start, open } = setup()
  await installer.prepare('/image.dmg', '1.1.0')
  installer.forget()
  installer.swap()
  expect(open).not.toHaveBeenCalled()
  const next = start()
  await next.finish('1.0.0')
  expect(staged()).toEqual([])
  expect(await next.prepare('/image.dmg', '1.1.0')).toBe(true)
})

test('never deletes a folder outside the staging area, whatever the record says', async () => {
  const other = join(apps, 'Other.app')
  makeApp(other, '1')
  for (const dir of [
    other,
    root,
    join(root, '.pitter-update-abcdef'),
    join(apps, '.pitter-update-abcdef', '..', 'Other.app'),
  ]) {
    writeFileSync(file, JSON.stringify({ version: '1.1.0', dir }), { mode: 0o600 })
    const { start, calls } = setup()
    await start().finish('1.1.0')
    expect(calls).toEqual([])
  }
  expect(existsSync(other)).toBe(true)
})

test('going back from quitting drops the copy, so a later quit does not install it', async () => {
  const { installer, open } = setup()
  const back = vi.fn()
  await installer.prepare('/image.dmg', '1.1.0')
  installer.onStay(back)
  installer.stay()
  installer.stay()
  installer.swap()
  expect(back).toHaveBeenCalledOnce()
  expect(open).not.toHaveBeenCalled()
  expect(versionAt(bundle)).toBe('1.0.0')
  expect(await installer.prepare('/image.dmg', '1.1.0')).toBe(true)
  expect(staged()).toHaveLength(1)
})

/** Runs the real script with a stand-in for open that succeeds only for the given version. */
function reopen(opens: string) {
  const dir = join(apps, '.pitter-update-abcdef')
  const log = join(root, 'opened')
  const stub = join(root, 'open')
  writeFileSync(stub, `#!/bin/sh\nv=$(cat "$1/Contents/version")\necho "$v" >> "${log}"\n[ "$v" = "${opens}" ]\n`, {
    mode: 0o755,
  })
  makeApp(join(dir, 'old.app'), '1.0.0')
  rmSync(bundle, { recursive: true })
  makeApp(bundle, '1.1.0')
  const gone = execFileSync('/bin/sh', ['-c', 'echo $$'], { encoding: 'utf8' }).trim()
  execFileSync('/bin/sh', ['-c', REOPEN.replaceAll('/usr/bin/open', stub), 'x', gone, bundle, dir], { cwd: root })
  expect(existsSync(join(root, 'ran'))).toBe(false)
  return readFileSync(log, 'utf8').trim().split('\n')
}
test.skipIf(process.platform === 'win32')('opens the new app after Pitter exits', () => {
  expect(reopen('1.1.0')).toEqual(['1.1.0'])
  expect(versionAt(bundle)).toBe('1.1.0')
})
test.skipIf(process.platform === 'win32')('goes back to the old app if the new one does not open', () => {
  expect(reopen('1.0.0')).toEqual(['1.1.0', '1.0.0'])
  expect(versionAt(bundle)).toBe('1.0.0')
})
test.skipIf(process.platform === 'win32')('the shell does not run anything written in the path', () => {
  apps = join(root, `a "$(touch ran)" \`touch ran\`; touch ran; 'b'`)
  mkdirSync(apps)
  bundle = join(apps, 'Pitter.app')
  makeApp(bundle, '1.0.0')
  expect(reopen('1.0.0')).toEqual(['1.1.0', '1.0.0'])
  expect(versionAt(bundle)).toBe('1.0.0')
})
