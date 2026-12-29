import { expect, test } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { connection, remote } from '../src/client.js'
import { installPaths } from '../src/install.js'
import { run, USAGE } from '../src/run.js'
import { rig, TOKEN } from './helpers.js'
import { reply, URL_, V1, V2 } from './install-device.js'

test.each(['darwin', 'win32', 'linux', 'xdg'] as const)(
  'finds the desktop server and preserves installation paths on %s',
  (kind) => {
    const { dir, io } = rig({ noFile: true })
    const platform = kind === 'xdg' ? 'linux' : kind
    const env = {
      APPDATA: join(dir, 'roaming'),
      LOCALAPPDATA: join(dir, 'local'),
      XDG_CONFIG_HOME: kind === 'linux' ? '' : join(dir, 'xdg'),
    }
    const support =
      kind === 'win32'
        ? env.APPDATA
        : kind === 'darwin'
          ? join(dir, 'Library', 'Application Support')
          : env.XDG_CONFIG_HOME || join(dir, '.config')
    const target = join(support, 'Pitter')
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'cli.json'), JSON.stringify({ v: 1, url: 'http://127.0.0.1:47800', token: TOKEN }))
    expect(connection({ ...io, platform, env, home: dir }).token).toBe(TOKEN)
    expect(installPaths(platform, env, dir).dir).toBe(
      kind === 'win32'
        ? join(env.LOCALAPPDATA, 'krill', 'cli')
        : join(support, kind === 'darwin' ? 'krill-cli' : 'pitter-cli'),
    )
  },
)

test('keeps an old Linux installation usable and prefers an existing new installation', () => {
  const { dir } = rig({ noFile: true })
  for (const target of [join(dir, 'Library', 'Application Support', 'krill-cli'), join(dir, '.config', 'pitter-cli')]) {
    mkdirSync(target, { recursive: true })
    writeFileSync(join(target, 'connection.json'), '{}')
    expect(installPaths('linux', {}, dir).dir).toBe(target)
  }
})

test.each([['--error', 'json'], ['--error=json'], []])(
  'missing command returns a structured usage error with %s',
  async (...args) => {
    const r = rig()
    if (!args.length) r.io.env.PITTER_ERROR_JSON = '1'
    expect(await run(args, r.io)).toBe(2)
    expect(r.err()).toBe('')
    expect(JSON.parse(r.out()).error).toMatchObject({
      code: 'usage',
      message: 'A command is required.',
      command: 'pitter',
    })
  },
)

test.each([['--error', 'text'], ['--error=jsn'], ['--error']])(
  'rejects an invalid format before dispatch: %s',
  async (...args) => {
    const r = rig()
    expect(await run(['ticket', 'list', ...args], r.io)).toBe(2)
    expect(r.err()).toContain('Invalid value for --error')
    expect(r.calls).toHaveLength(0)
  },
)

test('preserves plain help and reports bad formats in JSON when requested', async () => {
  const plain = rig()
  expect(await run([], plain.io)).toBe(2)
  expect(plain.err()).toBe(USAGE)
  const r = rig()
  r.io.env.PITTER_ERROR_JSON = '1'
  expect(await run(['--error=bad'], r.io)).toBe(2)
  expect(JSON.parse(r.out()).error).toMatchObject({ field: '--error', expected: ['json'] })
  expect(r.err()).toBe('')
})

test.each([undefined, '', V1 + '\n', V2])(
  'only warns about a known version mismatch with current %s',
  async (version) => {
    const r = rig({ noFile: true })
    const file = join(r.dir, 'connection.json')
    writeFileSync(file, JSON.stringify({ v: 1, url: URL_, token: 'sample-token' }))
    if (version !== undefined) writeFileSync(join(r.dir, 'current'), version)
    r.io.env = { PITTER_CONNECTION: file }
    r.io.fetch = async () => reply({ tickets: [] }, 200, V1)
    expect(remote(r.io)?.version).toBe(version?.trim() || undefined)
    expect(await run(['ticket', 'list', '--json'], r.io)).toBe(0)
    expect(r.err().includes('pitter update')).toBe(version === V2)
  },
)
