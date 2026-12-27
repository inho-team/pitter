import { afterEach, expect, test, vi } from 'vitest'
import { localPairing, localPairingCode, revokeLocalPairing } from '../src/orca/local-pairing.js'

const execute = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ execFile: execute }))

afterEach(() => {
  vi.unstubAllEnvs()
  execute.mockReset()
})

test('temporary pairings keep their revocation ID without requesting desktop control', async () => {
  vi.stubEnv('PITTER_ORCA_CLI', 'fixture-cli')
  execute.mockImplementation((_cli, _args, _options, done) =>
    done(null, JSON.stringify({ result: { pairingUrl: 'test-code', deviceId: 'test-id' } })),
  )
  const pairing = await localPairing()
  expect(pairing).toEqual({ code: 'test-code', deviceId: 'test-id' })
  expect(await localPairingCode()).toBe('test-code')
  await revokeLocalPairing(pairing.deviceId!)
  const pair = ['fixture-cli', ['pair', '--address', '127.0.0.1', '--json']]
  expect(execute.mock.calls.map((args) => args.slice(0, 2))).toEqual([
    pair,
    pair,
    ['fixture-cli', ['pair', 'revoke', 'test-id']],
  ])
})

test('invalid pairing output does not expose the response', async () => {
  execute.mockImplementation((_cli, _args, _options, done) => done(null, 'secret response'))
  await expect(localPairing('fixture-cli')).rejects.toThrow('Check that Orca is running and try pairing again.')
})
