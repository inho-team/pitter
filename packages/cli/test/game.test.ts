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
  expect(r.calls[0]?.body).toEqual({ path: r.io.cwd, platform: 'EditMode', action: 'test' })
  expect(r.out()).toContain('test failed')
})
