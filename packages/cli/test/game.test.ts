import { resolve } from 'node:path'
import { expect, it } from 'vitest'
import { run } from '../src/run.js'
import { rig } from './helpers.js'
it('rejects remote sessions and unknown build targets before transport', async () => {
  const r = rig()
  expect(await run(['game', 'build', '.', '../../outside'], r.io)).not.toBe(0)
  r.io.env.PITTER_CONNECTION = 'remote'
  expect(await run(['game', 'compile', '.'], r.io)).not.toBe(0)
  expect(r.calls).toHaveLength(0)
})
it('sends a typed local game request and surfaces a failed result', async () => {
  const r = rig({ reply: { ok: false, data: 'test failed' } })
  expect(await run(['game', 'test', '.', 'EditMode'], r.io)).toBe(1)
  expect(r.calls[0]?.body).toEqual({ path: resolve(r.io.cwd), platform: 'EditMode', action: 'test' })
  expect(r.out()).toContain('test failed')
})

it.each([
  ['inspect', [], { action: 'detect' }],
  ['status', [], { action: 'status' }],
  ['readAsset', ['Assets/a.txt'], { action: 'readAsset', asset: 'Assets/a.txt' }],
  [
    'patchAsset',
    ['Assets/a.txt', 'old', 'new'],
    {
      action: 'patchAsset',
      asset: 'Assets/a.txt',
      patch: { before: 'old', after: 'new' },
    },
  ],
  ['hierarchy', [], { action: 'hierarchy' }],
  ['play', ['enter'], { action: 'play', mode: 'enter' }],
  ['play', ['exit'], { action: 'play', mode: 'exit' }],
  ['shot', [], { action: 'shot' }],
  ['console', [], { action: 'console' }],
  ['test', ['PlayMode'], { action: 'test', platform: 'PlayMode' }],
] as const)('sends only the typed %s operation for the chosen project', async (action, args, expected) => {
  const r = rig({ reply: { ok: true, data: '<game-data>{}</game-data>' } })
  expect(await run(['game', action, '.', ...args], r.io)).toBe(0)
  expect(r.calls[0]?.body).toEqual({ path: resolve(r.io.cwd), ...expected })
})

it('sends a named transform with the expected local position and rejects incomplete coordinates', async () => {
  const r = rig({ reply: { ok: true, data: 'ok' } })
  const cmd = ['game', 'transform', '.', 'Layout', '-23', 'position', '0,0,0']
  expect(await run([...cmd, '1,2'], r.io)).not.toBe(0)
  expect(await run([...cmd, '1,2,3'], r.io)).toBe(0)
  expect(r.calls.map((c) => c.body)).toEqual([
    {
      action: 'transform',
      path: resolve(r.io.cwd),
      actor: 'Layout',
      id: -23,
      field: 'position',
      before: [0, 0, 0],
      after: [1, 2, 3],
    },
  ])
})

it('requires a fresh object reference for scene edits and restricts creation to primitives', async () => {
  const r = rig({ reply: { ok: true, data: 'ok' } })
  const rev = 'a'.repeat(32)
  const call = (...args: string[]) => run(['game', args[0]!, '.', 'Artist', ...args.slice(1)], r.io)
  expect(await call('delete', '-23')).not.toBe(0)
  expect(await call('create', 'Script', 'Box', '0,1,0')).not.toBe(0)
  expect(await call('material', '-23', rev, 'red')).not.toBe(0)
  expect(await call('animation', '-23', rev, 'position', '-1', '0,1,0')).not.toBe(0)
  expect(r.calls).toHaveLength(0)
  expect(await call('create', 'Cube', 'Box', '0,1,0')).toBe(0)
  expect(await call('material', '-23', rev, '#11AABB')).toBe(0)
  expect(await call('animation', '-23', rev, 'position', '1', '0,1,0')).toBe(0)
  expect(await call('animation', '-23', rev, 'position', '1', 'remove')).toBe(0)
  expect(await call('delete', '-23', rev)).toBe(0)
  expect(await call('material', '-23', rev, '#11AABB', '1.2,0')).not.toBe(0)
  expect(await call('material', '-23', rev, '#11AABB', '0.2,0.6')).toBe(0)
  expect(r.calls[4]?.body).toMatchObject({ action: 'delete', id: -23, expected: rev, actor: 'Artist' })
})
