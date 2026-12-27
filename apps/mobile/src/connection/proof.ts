import { requireNativeModule } from 'expo'

const signer = requireNativeModule<{
  proofKey(): string[]
  proofSign(message: string): string
}>('DeviceStorage')

const part = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function proof(origin: string, path: string, method: string) {
  const [x, y, jti] = signer.proofKey()
  const header = part({ alg: 'ES256', typ: 'dpop+jwt', jwk: { kty: 'EC', crv: 'P-256', x, y } })
  const htu = origin + path.split('?')[0]
  const payload = part({ htu, htm: method, jti, iat: Math.floor(Date.now() / 1000) })
  const message = header + '.' + payload
  return { dpop: message + '.' + signer.proofSign(message) }
}
