import { webcrypto, createPublicKey, verify } from 'node:crypto'
import { afterEach, expect, test, vi } from 'vitest'
import { deviceFetch } from '../src/api/client/proof.js'

afterEach(() => vi.unstubAllGlobals())

test('device HTTP requests sign each path with a persistent non-exportable key', async () => {
  vi.stubGlobal('crypto', webcrypto)
  let saved: CryptoKeyPair | undefined
  vi.stubGlobal('indexedDB', {
    open() {
      const tx = {
        objectStore: () => ({
          get() {
            const read = { result: saved, onsuccess: () => {} }
            queueMicrotask(() => {
              read.onsuccess()
              tx.oncomplete()
            })
            return read
          },
          add: (pair: CryptoKeyPair) => {
            saved = pair
          },
        }),
        oncomplete: () => {},
      }
      const open = { result: { transaction: () => tx, close: () => {} }, onsuccess: () => {} }
      queueMicrotask(() => open.onsuccess())
      return open
    },
  })
  const sent: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(new Headers(init.headers).get('dpop')!)
    return Response.json({})
  })
  const path = 'https://unit.invalid/api/v1/ws-ticket'
  await deviceFetch(path + '?q=x', { method: 'POST' })
  await deviceFetch(path, { method: 'POST' })
  expect(saved?.privateKey.extractable).toBe(false)
  expect(sent[0]).not.toBe(sent[1])
  for (const jwt of sent) {
    const [header, payload, sig] = jwt.split('.')
    const { jwk } = JSON.parse(Buffer.from(header!, 'base64url').toString())
    expect(jwk).not.toHaveProperty('d')
    expect(JSON.parse(Buffer.from(payload!, 'base64url').toString())).toMatchObject({
      htu: path,
      htm: 'POST',
      jti: expect.any(String),
    })
    expect(
      verify(
        'sha256',
        Buffer.from(header + '.' + payload),
        { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
        Buffer.from(sig!, 'base64url'),
      ),
    ).toBe(true)
  }
})
