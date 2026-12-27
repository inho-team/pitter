// IndexedDB structured-clones CryptoKeys without exporting the private key.
let keys: Promise<CryptoKeyPair> | undefined
async function load() {
  const generated = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  return new Promise<CryptoKeyPair>((resolve, reject) => {
    const open = indexedDB.open('pitter-device-key', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('keys')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('keys', 'readwrite')
      const store = tx.objectStore('keys')
      const read = store.get('current')
      read.onsuccess = () => {
        if (!read.result) store.add(generated, 'current')
      }
      tx.oncomplete = () => resolve(read.result ?? generated)
      tx.onabort = () => reject(tx.error)
      db.close()
    }
  })
}
const encode = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
const part = (data: object) => encode(new TextEncoder().encode(JSON.stringify(data)))
async function sign(url: string, method: string) {
  const pair = await (keys ??= load().catch((e: unknown) => {
    keys = undefined
    throw e
  }))
  const { crv, kty, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const header = part({ typ: 'dpop+jwt', alg: 'ES256', jwk: { crv, kty, x, y } })
  const target = new URL(url, location.origin)
  const claims = part({
    htu: target.origin + target.pathname,
    htm: method,
    jti: crypto.randomUUID(),
    iat: Math.floor(Date.now() / 1000),
  })
  const data = header + '.' + claims
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    pair.privateKey,
    new TextEncoder().encode(data),
  )
  return data + '.' + encode(new Uint8Array(signature))
}
export function deviceFetch(url: string, init: RequestInit) {
  // Local windows authenticate with Electron's session. Start device signing at boot or pairing.
  if (new Headers(init.headers).has('authorization')) return fetch(url, init)
  return sign(url, init.method ?? 'GET').then((proof) => {
    const headers = new Headers(init.headers)
    headers.set('dpop', proof)
    return fetch(url, { ...init, headers, redirect: 'error' })
  })
}
