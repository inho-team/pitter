import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { applyRemoteUpdate, type RemoteInstall } from '../src/install/remote-update.js'
import { applyUpdate } from '../src/install/update.js'

vi.mock('../src/install/update.js', () => ({ applyUpdate: vi.fn(() => 202) }))

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const running = { root: 'mock', app: 'old', build: 1 }
const trusted = { ...running, trustedUpdateKey: publicKey }
const bundle = Buffer.from('// krill-daemon build=2\n')
const signature = sign(null, bundle, privateKey)
const encoded = signature.toString('base64')
const changed = Buffer.from(signature)
changed[0] = changed[0]! ^ 1
const sha256 = (body: Buffer) => createHash('sha256').update(body).digest('hex')

const cases: [string, RemoteInstall, Buffer, string | string[] | undefined][] = [
  ['missing key', running, bundle, encoded],
  ['missing signature', trusted, bundle, undefined],
  ['tampered signature', trusted, bundle, changed.toString('base64')],
  ['changed body with matching hash', trusted, Buffer.concat([bundle, Buffer.from('x')]), encoded],
  ['malformed signature', trusted, bundle, encoded.slice(0, -2) + '!!'],
  ['duplicate signature', trusted, bundle, [encoded, encoded]],
  [
    'different signer',
    trusted,
    bundle,
    sign(null, bundle, generateKeyPairSync('ed25519').privateKey).toString('base64'),
  ],
]

test.each(cases)('rejects %s before installation', (_, install, body, value) => {
  vi.mocked(applyUpdate).mockClear()
  const headers = {
    'x-krill-sha256': sha256(body),
    'x-krill-signature': value,
    'x-krill-public-key': publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  }
  expect(applyRemoteUpdate(install, body, headers)).toBe(400)
  expect(applyUpdate).not.toHaveBeenCalled()
})

test('passes the signed bytes and supplied hash to the installer once', () => {
  vi.mocked(applyUpdate).mockClear()
  const hash = sha256(bundle)
  expect(applyRemoteUpdate(trusted, bundle, { 'x-krill-sha256': hash, 'x-krill-signature': encoded })).toBe(202)
  expect(applyUpdate).toHaveBeenCalledExactlyOnceWith(running.root, trusted, bundle, hash)
})
