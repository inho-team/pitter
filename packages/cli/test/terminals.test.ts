import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { netError, output, report, REQUEST, rig, terminal } from './helpers.js'

const path = (url: string) => url.replace('http://127.0.0.1:47800/cli/v1', '')

test('list: marks created terminals, agents and what could not be checked', async () => {
  const terminals = [
    terminal,
    { ...terminal, id: 'term_2', title: 'zsh', made: false, program: 'vim', cwd: '/project docs' },
    { ...terminal, id: 'term_3', title: 'Claude', made: false, agent: true },
    { ...terminal, id: 'term_4', title: null, repo: null, workspace: null, agent: null },
  ]
  const r = rig({ reply: { hosts: [report, { id: 'h2', name: 'mini', error: 'Disconnected.' }], terminals } })
  expect(await run(['terminal', 'list', '--host', 'mac', '--worktree', 'r1::/p'], r.io)).toBe(0)
  expect(r.out()).toBe(
    'mac  krill  root  dev server  term_1  (Pitter)\n' +
      'mac  krill  root  zsh  term_2  vim  /project docs\n' +
      'mac  krill  root  Claude  term_3  (agent)\n' +
      'mac  -  -  -  term_4  (Pitter)  (could not check the agent)\n' +
      '! mini: Disconnected.\n',
  )
  expect(path(r.calls[0]!.url)).toBe('/terminals?host=mac&worktree=r1%3A%3A%2Fp')
  const none = rig({ reply: { hosts: [report], terminals: [] } })
  await run(['terminal', 'list'], none.io)
  expect(none.out()).toBe('No terminals.\n')
})

test('create: decides the request ID before sending, and says so when it is a repeat', async () => {
  const r = rig()
  const argv = ['terminal', 'create', '--worktree', 'w', '--title', 'server', '--command', 'pnpm dev']
  expect(await run(argv, r.io)).toBe(0)
  expect(r.out()).toBe(`Created: the terminal is open.\nDevice: mac\nTerminal: term_1\nRequest ID: ${REQUEST}\n`)
  const other = REQUEST.replace(/1$/, '2')
  await run(['terminal', 'create', '--worktree', 'w', '--host', 'mac', '--retry', other], r.io)
  expect(r.calls.map((c) => c.body)).toEqual([
    { requestId: REQUEST, retry: false, worktreeId: 'w', title: 'server', command: 'pnpm dev' },
    { requestId: other, retry: true, worktreeId: 'w', host: 'mac' },
  ])
})

test('create: when the response is lost, says to look at the list and then repeat with the same request ID', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'create', '--worktree', 'w'], r.io)).toBe(1)
  expect(r.err()).toContain('It is unknown whether it was created')
  expect(r.err()).toContain('pitter terminal list')
  expect(r.err()).toContain(`--retry ${REQUEST}`)
  // Even if the repeated request clearly fails, the result of the first one is unknown.
  const again = rig({ status: 502, reply: { code: 'device_error', message: 'mac: It failed.' } })
  expect(await run(['terminal', 'create', '--worktree', 'w', '--retry', REQUEST], again.io)).toBe(1)
  expect(again.err()).toContain('mac: It failed. The terminal may have been created.')
  // It may have failed after the device started it.
  const failed = rig({ status: 502, reply: { code: 'device_error', message: 'mac: It failed.' } })
  await run(['terminal', 'create', '--worktree', 'w'], failed.io)
  expect(failed.err()).toContain(`--retry ${REQUEST}`)
  const bad = rig({ status: 404, reply: { code: 'not_found', message: 'No such worktree: w' } })
  await run(['terminal', 'create', '--worktree', 'w'], bad.io)
  expect(bad.err()).not.toContain('--retry')
  const off = rig({ fail: netError('ECONNREFUSED') })
  await run(['terminal', 'create', '--worktree', 'w'], off.io)
  expect(off.err()).not.toContain('--retry')
})

test('send: text, Enter, Ctrl+C', async () => {
  const r = rig()
  for (const keys of [['--text', 'ls', '--enter'], ['--text', 'y'], ['--enter'], ['--interrupt']])
    expect(await run(['terminal', 'send', 'term/1', ...keys], r.io)).toBe(0)
  expect(r.calls.map((c) => c.body)).toEqual([
    { text: 'ls', enter: true, interrupt: false },
    { text: 'y', enter: false, interrupt: false },
    { enter: true, interrupt: false },
    { enter: false, interrupt: true },
  ])
  expect(path(r.calls[0]!.url)).toBe('/terminals/term%2F1/input')
  expect(r.out()).toContain('Typed.')
})

test('send: when the response is lost, says not to send again', async () => {
  const r = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'send', 'term_1', '--text', 'ls', '--enter'], r.io)).toBe(1)
  expect(r.err()).toContain(
    'It is unknown whether it was typed. Do not send it again. Check with pitter terminal read term_1.',
  )
  expect(r.err()).not.toContain('--retry')
})

test('read: prints lines as they are and says what is missing', async () => {
  const r = rig()
  expect(await run(['terminal', 'read', 'term_1'], r.io)).toBe(0)
  expect(r.out()).toBe('first line\nsecond line\n')
  expect(path(r.calls[0]!.url)).toBe('/terminals/term_1/output?limit=50')
  const screen = rig({ reply: { output: { ...output, limited: true, screenUnavailable: true } } })
  await run(['terminal', 'read', 'term_1', '--screen', '--limit', '5', '--host', 'mac'], screen.io)
  expect(path(screen.calls[0]!.url)).toBe('/terminals/term_1/output?limit=5&screen=1&host=mac')
  expect(screen.out()).toBe(
    '! The beginning is missing.\n! Could not read the screen, so this is the accumulated output.\nfirst line\nsecond line\n',
  )
  const empty = rig({ reply: { output: { ...output, lines: [] } } })
  await run(['terminal', 'read', 'term_1'], empty.io)
  expect(empty.out()).toBe('No output.\n')
})

test("read: control characters in the output do not change the caller's screen", async () => {
  const r = rig({ reply: { output: { ...output, lines: ['\u001b[2Jend\u0007\r'] } } })
  await run(['terminal', 'read', 'term_1'], r.io)
  for (const c of ['\u001b', '\u0007', '\r']) expect(r.out()).not.toContain(c)
  expect(r.out()).toContain('end')
})

test('close: 1 when it is unknown whether the program inside ended', async () => {
  const r = rig()
  expect(await run(['terminal', 'close', 'term_1', '--host', 'mac'], r.io)).toBe(0)
  expect(r.out()).toBe('Closed.\n')
  expect(r.calls[0]!.body).toEqual({ host: 'mac' })
  const left = rig({ reply: { closed: { hostId: 'h1', host: 'mac', id: 'term_1', stopped: false } } })
  expect(await run(['terminal', 'close', 'term_1'], left.io)).toBe(1)
  expect(left.out()).toBe('Closed, but could not confirm that the program inside ended.\n')
  const lost = rig({ fail: netError('ECONNRESET') })
  expect(await run(['terminal', 'close', 'term_1'], lost.io)).toBe(1)
  expect(lost.err()).toContain('It is unknown whether it was closed. Check with pitter terminal list.')
})

test('--json prints only one server response', async () => {
  for (const argv of [
    ['list'],
    ['create', '--worktree', 'w'],
    ['read', 'term_1'],
    ['send', 'term_1', '--enter'],
    ['close', 'term_1'],
  ]) {
    const r = rig()
    expect(await run(['terminal', ...argv, '--json'], r.io)).toBe(0)
    expect(r.out().split('\n')).toHaveLength(2)
    expect(JSON.parse(r.out())).toBeTypeOf('object')
  }
})

test('incorrect use is 2 and does not call the server', async () => {
  for (const argv of [
    [],
    ['nope'],
    ['create'],
    ['create', '--worktree', ' '],
    ['create', '--worktree', 'w', '--retry', 'x'],
    ['create', '--worktree', 'w', '--command', 'a\nb'],
    ['create', '--worktree', 'w', '--title', ''],
    ['read'],
    ['read', ' '],
    ['read', 't', '--limit', '0'],
    ['read', 't', '--limit', '2001'],
    ['send', 't'],
    ['send', 't', '--text', ''],
    ['send', 't', '--text', 'a\nb', '--enter'],
    ['send', 't', '--interrupt', '--enter'],
    ['send', 't', '--interrupt', '--text', 'a'],
    ['close'],
  ]) {
    const r = rig()
    expect(await run(['terminal', ...argv], r.io), argv.join(' ')).toBe(2)
    expect(r.calls).toEqual([])
  }
})

test('wait: one request for all conditions, preserving exit code and partial output', async () => {
  const reply = {
    matched: true,
    pattern: 'Ready',
    output: 'Ready',
    state: 'done',
    exitCode: 3,
    waitedMs: 42,
    timedOut: false,
  }
  const r = rig({ reply })
  expect(
    await run(
      ['terminal', 'wait', 'ssh:x', '--for', 'Ready', '--ended', '--state', 'done', '--host', 'mac', '--json'],
      r.io,
    ),
  ).toBe(0)
  expect(JSON.parse(r.out())).toEqual(reply)
  expect(r.calls.map((c) => path(c.url))).toEqual(['/terminals/ssh%3Ax/wait'])
  expect(r.calls[0]!.body).toMatchObject({ host: 'mac', timeout: 120, pattern: 'Ready', ended: true, state: 'done' })
  const late = rig({ reply: { matched: false, output: 'starting', waitedMs: 1000, timedOut: true } })
  expect(await run(['terminal', 'wait', 'x', '--for', 'Ready', '--timeout', '1'], late.io)).toBe(1)
  expect(late.out()).toContain('starting')
})

test.each([
  [],
  ['--regex'],
  ['--screen', '--ended'],
  ['--state', 'wrong'],
  ['--for', '[', '--regex'],
  ['--ended', '--timeout', '0'],
])('wait rejects invalid options before sending %#', async (...opts) => {
  const r = rig()
  expect(await run(['terminal', 'wait', 't', ...opts], r.io)).toBe(2)
  expect(r.calls).toHaveLength(0)
})

test('send reports draft wait time and forwards an explicit bypass', async () => {
  const r = rig({ reply: { ok: true, waitedMs: 0 } })
  expect(await run(['terminal', 'send', 't', '--enter', '--no-wait', '--json'], r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({ enter: true, interrupt: false, wait: false })
  expect(JSON.parse(r.out())).toEqual({ ok: true, waitedMs: 0 })
})

test('history selects the daemon page reader and excludes screen mode', async () => {
  const t = rig()
  expect(await run(['terminal', 'read', 'krill:s1', '--history'], t.io)).toBe(0)
  expect(path(t.calls[0]!.url)).toBe('/terminals/krill%3As1/output?limit=50&history=1')
  expect(await run(['terminal', 'read', 'krill:s1', '--screen', '--history'], t.io)).not.toBe(0)
  expect(t.calls).toHaveLength(1)
})

test('create: a managed agent and a shell command cannot be combined', async () => {
  const r = rig()
  const args = ['terminal', 'create', '--worktree', 'w', '--agent', 'codex']
  expect(await run(args, r.io)).toBe(0)
  expect(r.calls[0]?.body).toMatchObject({ agent: 'codex', worktreeId: 'w' })
  expect(await run([...args, '--command', 'echo'], r.io)).not.toBe(0)
  expect(r.calls).toHaveLength(1)
})
