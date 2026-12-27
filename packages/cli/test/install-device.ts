import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { CliBundle } from '@pitter/protocol'
import { expect } from 'vitest'
import { installPaths } from '../src/install.js'
import { run, type Io } from '../src/run.js'
import { REQUEST } from './helpers.js'

const URL_ = 'https://mac.tail1.ts.net:47844'
const V1 = '1'.repeat(16)
const V2 = '2'.repeat(16)
const WINDOWS = process.platform === 'win32'
/** A command that prints the arguments and environment it received. */
const ECHO = `import { text } from 'node:stream/consumers'
console.log(JSON.stringify({
  args: process.argv.slice(2), connection: process.env.PITTER_CONNECTION ?? process.env.KRILL_CONNECTION, node: process.env.ELECTRON_RUN_AS_NODE,
  options: process.env.NODE_OPTIONS ?? null, stdin: process.argv.includes('-') ? await text(process.stdin) : null,
}))
if (process.env.PITTER_TEST_SWAP) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(process.env.PITTER_TEST_SWAP, '@echo off\\r\\n' + 'exit /b 9\\r\\n'.repeat(400))
}
if (process.argv.includes('fail')) {
  console.error('오류 글')
  process.exitCode = 3
}
`
/** The Electron used by the desktop app tests. */
const electron = () =>
  createRequire(new URL('../../../apps/desktop/package.json', import.meta.url))('electron') as string
const files = {
  'krill.mjs': ECHO,
  'skills/pitter-tickets.md': '# Body',
  'stubs/pitter-tickets/SKILL.md': '---\nname: pitter-tickets\n---\n\nGuide\n',
}

type Reply = () => Response | Promise<Response>
const reply = (body: unknown, status = 200, version = V1) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'x-pitter-cli': version } })

function device(platform: 'darwin' | 'win32' = 'darwin', over: Record<string, Reply> = {}, runtime = process.execPath) {
  const home = mkdtempSync(join(tmpdir(), '한글 홈 '))
  const env: NodeJS.ProcessEnv = { LOCALAPPDATA: join(home, 'AppData/Local'), PATH: '/usr/bin' }
  const paths = installPaths(platform, env, home)
  const calls: string[] = []
  const bodies: unknown[] = []
  const replies: Record<string, Reply> = {
    '/bundle': () => reply({ version: V1, files } satisfies CliBundle),
    '/claim': () => reply({ token: 'device-token', hostId: 'h2' }),
    ...over,
  }
  const go = async (...argv: string[]) => {
    let out = ''
    let err = ''
    const io: Io = {
      out: (s) => void (out += s),
      err: (s) => void (err += s),
      env,
      home,
      platform,
      runtime,
      cwd: home,
      uuid: () => REQUEST,
      now: Date.now,
      stdin: async () => 'text',
      fetch: async (input, init) => {
        const { origin, pathname } = new URL(String(input))
        expect(origin).toBe(URL_)
        calls.push(`${init?.method ?? 'GET'} ${pathname}`)
        bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined)
        return (replies[pathname] ?? (() => reply({ tickets: [] })))()
      },
    }
    return { code: await run(argv, io), out, err }
  }
  const install = () => go('install', '--url', URL_, '--code', 'ABCD2345')
  /** All files under the home folder and their contents. */
  const tree = () => {
    const found: Record<string, string> = {}
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, e.name)
        if (e.isDirectory()) walk(path)
        else
          found[relative(home, path).replaceAll('\\', '/')] = e.isSymbolicLink() ? '(link)' : readFileSync(path, 'utf8')
      }
    }
    walk(home)
    return found
  }
  /** Passes the connection info like an installed command does. */
  const installed = async () => {
    expect((await install()).code).toBe(0)
    env.PITTER_CONNECTION = paths.connection
    calls.length = 0
  }
  return { home, env, paths, calls, bodies, replies, go, install, installed, tree }
}

export { URL_, V1, V2, WINDOWS, electron, files, type Reply, reply, device }
