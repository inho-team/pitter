import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DebugFrame } from '@pitter/protocol'
import { expect, it, onTestFinished } from 'vitest'
import { startNode } from '../src/terminals/debug-node.js'

async function launch(line?: number, source?: string) {
  const root = await mkdtemp(join(tmpdir(), 'pitter-node-'))
  const program = 'test script.cjs'
  await writeFile(
    join(root, program),
    source ??
      [
        'function twice(input) {',
        '  const n = Number(input)',
        '  const result = n * 2',
        '  return result',
        '}',
        'const output = twice(21)',
        'console.log(output, process.argv[2])',
      ].join('\n'),
  )
  const pauses: DebugFrame[][] = []
  let output = ''
  let resumed = 0
  const done = Promise.withResolvers<number | null>()
  const handle = startNode(
    {
      root,
      program,
      args: ['21'],
      env: {},
      breakpoint: line ? { file: program, line } : undefined,
    },
    {
      output(channel, text) {
        if (channel === 'stdout') output += text
      },
      paused(frames) {
        pauses.push(frames)
      },
      resumed() {
        resumed++
      },
      ended: done.resolve,
    },
  )
  onTestFinished(async () => {
    handle.stop()
    await done.promise
    await rm(root, { recursive: true })
  })
  return { handle, pauses, done: done.promise, output: () => output, resumed: () => resumed }
}

it('hits a Node breakpoint, steps over a statement, inspects locals and finishes', async () => {
  const run = await launch(3)
  await expect.poll(() => run.pauses.length, { timeout: 4000 }).toBe(1)
  expect(run.pauses[0]).toMatchObject([
    { name: 'twice', file: 'test script.cjs', line: 3, locals: { n: '21' } },
    { file: 'test script.cjs', line: 6 },
  ])
  await run.handle.control('next')
  await expect.poll(() => run.pauses.length, { timeout: 4000 }).toBe(2)
  expect(run.pauses[1]?.[0]).toMatchObject({ line: 4, locals: { result: '42' } })
  await run.handle.control('continue')
  expect(await run.done).toBe(0)
  expect(run.output()).toBe('42 21\n')
  expect(run.resumed()).toBeGreaterThanOrEqual(2)
})

it('pauses on a call and steps into and out of a project function', async () => {
  const run = await launch(6)
  await expect.poll(() => run.pauses[0]?.[0]?.line, { timeout: 4000 }).toBe(6)
  await run.handle.control('in')
  await expect.poll(() => run.pauses[1]?.[0]?.name, { timeout: 4000 }).toBe('twice')
  await run.handle.control('out')
  await expect.poll(() => run.pauses[2]?.[0]?.line, { timeout: 4000 }).toBe(7)
  await run.handle.control('continue')
  expect(await run.done).toBe(0)
})

it('interrupts a running project and resumes it without a second launch', async () => {
  const run = await launch(
    undefined,
    [
      'const end = Date.now() + 1500',
      'console.log("ready")',
      'while (Date.now() < end) {}',
      'console.log("done")',
    ].join('\n'),
  )
  await expect.poll(() => run.output(), { timeout: 4000 }).toBe('ready\n')
  await run.handle.control('pause')
  await expect.poll(() => run.pauses[0]?.[0]?.line, { timeout: 4000 }).toBe(3)
  await run.handle.control('continue')
  expect(await run.done).toBe(0)
  expect(run.output()).toBe('ready\ndone\n')
})
