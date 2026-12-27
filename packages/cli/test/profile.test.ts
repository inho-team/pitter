import { expect, test } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'

test('profile commands read the server registry and effective instructions', async () => {
  const profile = {
    id: 'gpt',
    version: 1,
    hash: 'abc',
    instructionFile: 'AGENTS.md',
    adapter: 'Check the CLI.',
    match: { engines: ['codex'] },
  }
  const r = rig({ replies: [() => [profile], () => profile, () => ({ profile, instructions: 'Private preview' })] })
  for (const args of [['list'], ['show', 'gpt'], ['effective', '--member', 'm/1']])
    expect(await run(['profile', ...args], r.io)).toBe(0)
  expect(r.calls.map((c) => new URL(c.url).pathname + new URL(c.url).search)).toEqual([
    '/cli/v1/profiles',
    '/cli/v1/profiles/gpt',
    '/cli/v1/profiles/effective?member=m%2F1',
  ])
  expect(r.out()).toContain('codex')
  expect(r.out()).toContain('Check the CLI.')
  expect(r.out()).toContain('Private preview')
  expect(await run(['profile', 'show', '../x'], r.io)).toBe(2)
  expect(await run(['profile', 'effective'], r.io)).toBe(2)
  expect(r.calls).toHaveLength(3)
})
