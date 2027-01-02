import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, test, vi } from 'vitest'
import { run } from '../src/run.js'
import { acted, netError, rig, view } from './helpers.js'

let temp: string
let shots: string
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'krill-shot-test-'))
  shots = join(temp, 'krill-shots')
  vi.stubEnv('TMPDIR', temp)
  if (process.platform === 'win32') vi.stubEnv('TEMP', temp)
  return () => vi.unstubAllEnvs()
})

type Opts = Parameters<typeof rig>[0]
const go = async (line: string, opts: Opts = {}) => {
  const r = rig({ me: 's1', ...opts })
  const argv = [...line.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!)
  const code = await run(['computer', ...argv], r.io)
  return { ...r, code }
}
const on = { me: 's1', app: 'Numbers' }
const A = '--app Numbers'

test.each<[string, string, object]>([
  ['apps --host mini', 'apps', { me: 's1', host: 'mini' }],
  [
    `use ${A} --reason "Tidy the table"`,
    'use',
    { ...on, access: 'computer:read', reason: 'Tidy the table', timeoutMs: 50_000 },
  ],
  [`open ${A}`, 'open', on],
  [`windows ${A}`, 'windows', on],
  [`read ${A}`, 'read', { ...on, shot: false }],
  [
    `read ${A} --find Save --element 0 --window 7 --shot`,
    'read',
    { ...on, find: 'Save', element: 0, window: 7, shot: true },
  ],
  [`wait ${A} --text Save --timeout 5`, 'wait', { ...on, until: { kind: 'text', value: 'Save' }, timeoutMs: 5000 }],
  [`wait ${A} --title Table`, 'wait', { ...on, until: { kind: 'title', value: 'Table' }, timeoutMs: 30_000 }],
  [`wait ${A} --enabled Save`, 'wait', { ...on, until: { kind: 'enabled', value: 'Save' }, timeoutMs: 30_000 }],
])('%s', async (line, path, body) => {
  const r = await go(line, { now: () => 0 })
  expect(r.code, r.err()).toBe(0)
  expect(r.calls).toMatchObject([
    { method: 'POST', url: expect.stringMatching(new RegExp(`/cli/v1/computer/${path}$`)) },
  ])
  expect(r.calls[0]!.body).toEqual(body)
})

test.each<[string, object]>([
  ['click --element 3', { kind: 'click', element: 3 }],
  ['click --at 10,20.5 --button right', { kind: 'click', at: { x: 10, y: 20.5 }, button: 'right' }],
  ['click --element 0 --count 2 --with Shift', { kind: 'click', element: 0, count: 2, with: 'Shift' }],
  ['action --element 3 --name AXShowMenu', { kind: 'action', element: 3, name: 'AXShowMenu' }],
  ['set --element 3', { kind: 'set', element: 3, text: 'text\n' }],
  ['type', { kind: 'type', text: 'text\n' }],
  ['type --element 2', { kind: 'type', element: 2, text: 'text\n' }],
  ['paste', { kind: 'paste', text: 'text\n' }],
  ['key --key CmdOrCtrl+A', { kind: 'key', key: 'CmdOrCtrl+A' }],
  ['scroll --element 4 --to down', { kind: 'scroll', element: 4, to: 'down' }],
  ['scroll --at 1,2 --to up --pages 0.5', { kind: 'scroll', at: { x: 1, y: 2 }, to: 'up', pages: 0.5 }],
  ['drag --from 1 --to 2', { kind: 'drag', from: 1, to: 2 }],
  ['drag --from-at 1,2 --to-at 3,4', { kind: 'drag', fromAt: { x: 1, y: 2 }, toAt: { x: 3, y: 4 } }],
])('action: %s', async (line, action) => {
  // Removes only the one trailing line break that the command added.
  const r = await go(`${line} ${A} --window 7`, { stdin: 'text\n\n' })
  expect(r.code, r.err()).toBe(0)
  expect(r.calls.map((c) => c.body)).toEqual([{ ...on, window: 7, action }])
  expect(r.out()).toContain('Confirmed')
  expect(r.out()).toContain('1 button Save')
})

test('coordinates can name the read that they come from', async () => {
  const r = await go(`click --at 10,20 --frame f1 ${A}`)
  expect(r.calls.map((c) => c.body)).toEqual([{ ...on, frame: 'f1', action: { kind: 'click', at: { x: 10, y: 20 } } }])
  const wrong = await go(`click --element 1 --frame f1 ${A}`)
  expect(wrong.code).toBe(2)
  expect(wrong.calls).toEqual([])
})

test('a capture shows its frame, and a changed window tells the agent to read again', async () => {
  const layout = { id: 'frame-1', at: 0, digest: 'a'.repeat(64), ttlMs: 60_000 }
  const r = await go(`read ${A} --shot`, { reply: { ...view, layout, shot } })
  expect(r.out()).toContain('Frame: frame-1. Coordinates from this capture work for one action within 60 seconds.')
  expect(r.out()).not.toContain(layout.digest)
  const json = await go(`read ${A} --json`, { reply: { ...view, layout } })
  expect(JSON.parse(json.out())).toMatchObject({ layout })

  const reply = { code: 'frame_stale', message: 'Nothing was sent.' }
  const stale = await go(`click --at 1,2 ${A} --json`, { status: 409, reply })
  expect(stale.code).toBe(1)
  expect(JSON.parse(stale.out()).error).toMatchObject({
    code: 'frame_stale',
    nextSteps: [expect.stringContaining('read --shot')],
  })
})

test.each([
  'nope',
  'use --app Numbers',
  'use --reason x',
  'read',
  `wait ${A}`,
  `wait ${A} --text a --title b`,
  `wait ${A} --text a --timeout 999`,
  `click ${A}`,
  `click ${A} --element 1 --at 1,2`,
  `click ${A} --element -1`,
  `click ${A} --at 10`,
  `click ${A} --at 10,`,
  `click ${A} --element 1 --button left`,
  `click ${A} --element 1 --count 1`,
  `action ${A} --element 1`,
  `set ${A}`,
  `key ${A}`,
  `scroll ${A} --element 1`,
  `scroll ${A} --element 1 --to sideways`,
  `scroll ${A} --element 1 --to down --pages 0`,
  `drag ${A} --from 1 --to-at 1,2`,
  `drag ${A} --from 1`,
  `click ${A} --element 1 --front`,
  `click ${A} --element 1 --reason x`,
  `type ${A} text`,
])('a usage error is not sent: %s', async (line) => {
  const r = await go(line, { stdin: 'text' })
  expect(r.code, r.out()).toBe(2)
  expect(r.calls).toEqual([])
})

test('does not send when the session is unknown or the text is empty', async () => {
  const r = await go('apps', { me: undefined as never })
  expect(r.code).toBe(1)
  expect(r.err()).toContain('chat')
  for (const stdin of ['', '\n']) {
    const e = await go(`type ${A}`, { stdin })
    expect(e.code).toBe(1)
    expect(e.calls).toEqual([])
  }
  // A space is text.
  expect((await go(`type ${A}`, { stdin: ' ' })).code).toBe(0)
})

const at = { hostId: 'h1', host: 'mac', app: { id: 'com.apple.Numbers', name: 'Numbers' } }
test('keeps waiting for approval up to 100 seconds, and exits with 3 without an answer', async () => {
  let now = 0
  const waiting = () => {
    now += 50_000
    return { ...at, running: true, state: 'waiting' }
  }
  const r = await go(`use ${A} --reason Table`, { now: () => now, replies: [waiting, waiting, waiting] })
  expect(r.code).toBe(3)
  expect(r.calls.map((c) => (c.body as { timeoutMs: number }).timeoutMs)).toEqual([50_000, 50_000])
  expect(r.err()).toContain('the same command')

  now = 0
  const ok = await go(`use ${A} --exec --reason Table`, {
    now: () => now,
    replies: [waiting, () => ({ ...at, running: false, state: 'allowed' })],
  })
  expect(ok.code).toBe(0)
  expect(ok.out()).toContain('pitter computer open')
})

test('--front sends the reason, and keeps asking for the same action while waiting for the answer', async () => {
  let now = 0
  const waiting = () => ((now += 50_000), { state: 'waiting', ...at })
  const r = await go(`click ${A} --element 1 --front --reason "Open the menu"`, {
    now: () => now,
    replies: [waiting, () => ({ ...acted, front: true })],
  })
  expect(r.code).toBe(0)
  const body = { ...on, action: { kind: 'click', element: 1 }, front: { reason: 'Open the menu', timeoutMs: 50_000 } }
  expect(r.calls.map((c) => c.body)).toEqual([body, body])
  now = 0
  const late = await go(`click ${A} --element 1 --front --reason x`, { now: () => now, replies: [waiting, waiting] })
  expect(late.code).toBe(3)
})

test('tells the three results apart and does not report an unconfirmed one as success', async () => {
  const unsure = await go(`click ${A} --element 1`, { reply: { ...acted, verified: false, why: 'no_value' } })
  expect(unsure.code).toBe(0)
  expect(unsure.out()).toContain('Sent, but could not confirm that it worked')
  expect(unsure.out()).toContain('no_value')
  expect(unsure.out()).not.toContain('Confirmed')

  const front = await go(`click ${A} --element 1`, { reply: { ...acted, front: true } })
  expect(front.out()).toContain('came to the front')

  const no = await go(`click ${A} --element 1`, {
    reply: { code: 'forbidden', message: 'The user refused.' },
    status: 403,
  })
  expect(no.code).toBe(1)
  expect(no.err()).toBe('The user refused.\n')
  expect(no.out()).toBe('')

  const lost = await go(`click ${A} --element 1`, { fail: netError('ECONNRESET') })
  expect(lost.code).toBe(1)
  expect(lost.err()).toContain('Do not send it again. Check with pitter computer read')
})

test('1 when what it waited for does not appear, 0 when it appears while asking in slices', async () => {
  let now = 0
  const none = () => ((now += 50_000), { found: false })
  const r = await go(`wait ${A} --text Save --timeout 60`, { now: () => now, replies: [none, none] })
  expect(r.code).toBe(1)
  expect(r.calls.map((c) => (c.body as { timeoutMs: number }).timeoutMs)).toEqual([50_000, 10_000])
  expect(r.err()).toContain('did not appear')
})

test('lists and screen text: blocked apps, windows, cut-off text', async () => {
  expect((await go('apps')).out()).toBe(
    'Numbers  com.apple.Numbers  pid:10\nTerminal  com.apple.Terminal  pid:12  (cannot be controlled)\n',
  )
  expect((await go(`windows ${A}`)).out()).toBe('7  December table  800x600  (main window)\n')
  const long = await go(`read ${A}`, {
    reply: {
      ...view,
      tree: '1 button \u001b[31mred',
      total: 90,
      shown: 1,
      cut: true,
      partial: true,
      shotFailed: 'blank',
    },
  })
  expect(long.out()).toContain('window 7 "December table" 800x600')
  expect(long.out()).not.toContain('\u001b')
  expect(long.out()).toContain('--find')
  expect(long.out()).toContain('could not read all elements')
  expect(long.out()).toContain('Could not take a capture')
})

const shot = { jpeg: Buffer.from('image').toString('base64'), width: 1600, height: 1200, scale: 2 }
test('keeps the capture in a file only I can read and gives the scale. --json has only the path too', async () => {
  for (const more of ['', ' --json']) {
    const r = await go(`read ${A} --shot${more}`, { reply: { ...view, shot } })
    expect(r.code).toBe(0)
    const file = join(
      shots,
      readdirSync(shots).find((f) => r.out().includes(f))!,
    )
    expect(readFileSync(file, 'utf8')).toBe('image')
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(r.out()).not.toContain(shot.jpeg)
    if (!more) expect(r.out()).toContain('use capture coordinates divided by 2')
    else expect(JSON.parse(r.out())).toMatchObject({ shot: { path: file, scale: 2 } })
  }
})

test('deletes only captures older than an hour on the next run', async () => {
  mkdirSync(shots)
  const make = (name: string, minutes: number) => {
    const f = join(shots, name)
    writeFileSync(f, 'x')
    const t = Date.now() / 1000 - minutes * 60
    utimesSync(f, t, t)
    return f
  }
  const [old, fresh, other] = [make('a.jpg', 61), make('b.jpg', 10), make('../mine.jpg', 999)]
  await go('apps')
  expect([old, fresh, other].map((f) => existsSync(f))).toEqual([false, true, true])
})

test('read is explicit on the wire, execution requires its own flag, and agents cannot resume or stop', async () => {
  for (const mode of ['read', 'exec']) {
    const r = await go('use ' + A + ' --' + mode + ' --reason Table')
    expect(r.calls[0]?.body).toMatchObject({ access: 'computer:' + mode })
  }
  for (const command of ['resume', 'stop', 'use ' + A + ' --read --exec --reason Table']) {
    const r = await go(command)
    expect(r.code).not.toBe(0)
    expect(r.calls).toEqual([])
  }
})

test('status shows permissions, lock, guard and chat grants in text and JSON', async () => {
  const status = {
    hostId: 'h1',
    host: 'mac',
    on: true,
    engine: 'ready',
    guard: 'secure',
    input: false,
    paused: false,
    locked: false,
    screenshots: true,
    accessibility: false,
    grants: [{ app: 'Numbers', access: 'computer:read' }],
  }
  const r = await go('status', { replies: [() => status] })
  expect(r.out()).toContain('secure')
  expect(r.out()).toContain('Device input available: no')
  expect(r.out()).toContain('Accessibility: no')
  expect(r.out()).toContain('locked: no')
  expect(r.out()).toContain('computer:read')
  expect(JSON.parse((await go('status --json', { replies: [() => status] })).out())).toEqual(status)
})
