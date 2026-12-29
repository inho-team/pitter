import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { DebugEvents } from '../src/terminals/debug-adapter.js'
import { DebugRuns } from '../src/terminals/debug-runs.js'
import { DebugLog } from '../src/terminals/debug-log.js'

let dir: string
let root: string
let runs: DebugRuns
let events: DebugEvents
const stop = vi.fn()
const control = vi.fn(async () => {})
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'debug-runs-'))
  root = join(dir, 'project')
  await mkdir(join(root, '.vscode'), { recursive: true })
  await writeFile(
    join(root, 'main.js'),
    "console.log(process.argv[2]); console.error('main.js:12:4'); process.exitCode=3",
  )
  vi.clearAllMocks()
  runs = new DebugRuns({
    node: (launch, callbacks) => {
      expect(launch.env).not.toHaveProperty('NODE_OPTIONS')
      events = callbacks
      return { stop, control }
    },
  })
})
afterEach(async () => {
  runs.close()
  await rm(dir, { recursive: true, force: true })
})

it('discovers only project launch entries and rejects changed targets', async () => {
  await writeFile(join(dir, 'outside.js'), '')
  await symlink(join(dir, 'outside.js'), join(root, 'escape.js'))
  const base = { request: 'launch', type: 'node', name: 'Launch', program: '${workspaceFolder}/main.js' }
  const configurations = [
    base,
    { ...base, program: 'escape.js' },
    { ...base, program: '../outside.js' },
    { ...base, args: ['--token', 'placeholder'] },
    { ...base, request: 'attach' },
  ]
  await writeFile(join(root, '.vscode', 'launch.json'), JSON.stringify({ configurations }))
  const profiles = await runs.profiles(root)
  expect(profiles.map((p) => p.id)).toEqual(['launch:0', 'node:main.js'])
  await writeFile(join(root, 'main.js'), '// changed')
  await expect(runs.start(root, 'p', profiles[0]!)).rejects.toThrow()
})

it('executes literal script arguments and reports stderr, location, and status', async () => {
  const scripts = {
    test: 'node main.js hello',
    pretest: 'echo pre',
    unsafe: 'node main.js && echo unsafe',
    secret: 'node main.js --password=placeholder',
    eval: 'node -e example',
  }
  await writeFile(join(root, 'package.json'), JSON.stringify({ scripts }))
  const profiles = await runs.profiles(root)
  expect(profiles.map((p) => p.id)).toEqual(['script:test', 'node:main.js'])
  const run = await runs.start(root, 'p', profiles[0]!)
  await vi.waitFor(() => expect(runs.read('p', run.id, 0).run.code).toEqual(3))
  const result = runs.read('p', run.id, 0)
  expect(result.lines).toContainEqual(expect.objectContaining({ channel: 'stdout', text: 'hello' }))
  expect(result.lines).toContainEqual(
    expect.objectContaining({ channel: 'stderr', location: { file: 'main.js', line: 12 } }),
  )
  expect(runs.read('p', run.id, 2).lines).toEqual([])
})

it('rejects cross-project and stale controls, and ignores late adapter events', async () => {
  const profile = (await runs.profiles(root))[0]!
  const run = await runs.start(root, 'p', profile)
  expect(() => runs.read('other', run.id, 0)).toThrow()
  await expect(runs.control('other', run.id, run.generation, 'stop')).rejects.toThrow()
  await expect(runs.control('p', run.id, run.generation, 'next')).rejects.toThrow()
  events.paused([{ name: 'main', file: 'main.js', line: 1, locals: { accessToken: 'placeholder', x: '5' } }])
  const paused = runs.list('p')[0]!
  expect(paused.frames[0]?.locals).toEqual({ accessToken: '[redacted]', x: '5' })
  await expect(runs.control('p', run.id, run.generation, 'continue')).rejects.toThrow()
  await runs.control('p', run.id, paused.generation, 'next')
  expect(control).toHaveBeenCalledWith('next')
  events.resumed()
  const running = runs.list('p')[0]!
  expect(running.frames).toEqual([])
  await runs.control('p', run.id, running.generation, 'stop')
  events.ended(null)
  events.paused([])
  events.output('stdout', 'late\n')
  expect(runs.read('p', run.id, 0)).toMatchObject({ run: { phase: 'ended' }, lines: [] })
  runs.close()
  expect(stop).toHaveBeenCalledTimes(1)
})

it('bounds logs, detects gaps, masks split credentials and flushes incomplete lines', () => {
  const log = new DebugLog(root)
  log.write('stdout', 'old\n'.repeat(520))
  log.write('stdout', 'API_KE')
  log.write('stderr', 'File "src/app.py", line 5\n')
  log.write('stdout', 'Y=placeholder\nAuthorization: Bearer placeholder\n')
  log.write('stderr', '-----BEGIN PRIVATE KEY-----\nplaceholder\n-----END PRIVATE KEY-----\n')
  log.write('stdout', 'x'.repeat(9000) + '\nfinal')
  log.finish()
  const { lines, gap } = log.read(0)
  expect(lines.length).toBe(500)
  expect(gap).toBe(true)
  expect(JSON.stringify(lines)).not.toContain('placeholder')
  expect(log.read(520).lines[0]?.location).toEqual({ file: 'src/app.py', line: 5 })
  expect(lines.at(-1)?.text).toBe('final')
})
