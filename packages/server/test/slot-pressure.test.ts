import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, test, onTestFinished } from 'vitest'
import { pressure } from '../src/agents/slot-pressure.js'
import { hasSlotHook } from '../src/agents/slot-hooks.js'

test('uses conservative pressure boundaries even with partial readings', () => {
  const idle = { memory: 'normal', swap: 1, idle: 60, disk: 120 } as const
  expect(pressure(idle)).toBe('idle')
  expect(pressure({ ...idle, swap: 2 })).toBe('normal')
  expect(pressure({ ...idle, idle: 25, disk: 100 })).toBe('normal')
  expect(pressure({ ...idle, memory: 'warning' })).toBe('busy')
  expect(pressure({ ...idle, swap: 4 })).toBe('busy')
  expect(pressure({ ...idle, disk: 50 })).toBe('busy')
  expect(pressure({ ...idle, idle: 24 })).toBe('busy')
  expect(pressure({ disk: 49 })).toBe('critical')
  expect(pressure({ memory: 'critical' })).toBe('critical')
  expect(pressure({})).toBe('unknown')
})

test.each([
  ['codex', 'hooks.json'],
  ['claude', 'settings.json'],
])('leaves %s hook settings unchanged', async (agent, file) => {
  const dir = await mkdtemp(join(tmpdir(), 'slot-hook-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, file)
  const hook = [{ hooks: [{ type: 'command', command: 'python3 /example/slots.py submit' }] }]
  expect(await hasSlotHook(agent, dir)).toBe(false)
  await writeFile(path, JSON.stringify({ hooks: { PreToolUse: hook } }))
  expect(await hasSlotHook(agent, dir)).toBe(false)
  const settings = JSON.stringify({ hooks: { UserPromptSubmit: hook } })
  await writeFile(path, settings)
  expect(await hasSlotHook(agent, dir)).toBe(true)
  expect(await readFile(path, 'utf8')).toBe(settings)
})
