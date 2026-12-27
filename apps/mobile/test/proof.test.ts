import { generateKeyPairSync, randomUUID, sign, verify } from 'node:crypto'
import { expect, test, vi } from 'vitest'

test('native proof signs the request target without the query and uses a fresh identifier', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const { x, y } = publicKey.export({ format: 'jwk' })
  vi.doMock('expo', () => ({
    requireNativeModule: () => ({
      proofKey: () => [x, y, randomUUID()],
      proofSign: (message: string) =>
        sign('sha256', Buffer.from(message), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url'),
    }),
  }))
  const { proof } = await vi.importActual<typeof import('../src/connection/proof')>('../src/connection/proof')
  const make = () => proof('https://unit.invalid', '/api/v1/ws-ticket?ignored', 'POST').dpop
  const jwt = make()
  expect(make()).not.toBe(jwt)
  const [header, payload, sig] = jwt.split('.')
  expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({
    typ: 'dpop+jwt',
    alg: 'ES256',
    jwk: { crv: 'P-256', kty: 'EC', x, y },
  })
  expect(JSON.parse(Buffer.from(payload!, 'base64url').toString())).toMatchObject({
    htu: 'https://unit.invalid/api/v1/ws-ticket',
    htm: 'POST',
    jti: expect.any(String),
    iat: expect.any(Number),
  })
  expect(
    verify(
      'sha256',
      Buffer.from(header + '.' + payload),
      { key: publicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(sig!, 'base64url'),
    ),
  ).toBe(true)
})
