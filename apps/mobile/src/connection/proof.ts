import { Platform, requireNativeModule } from 'expo'

const signer = requireNativeModule<{
  prepareProofKey?(): string
  enclaveProofKey(id: string): string[]
  enclaveProofSign(id: string, message: string): string
  proofKey(): string[]
  proofSign(message: string): string
}>('DeviceStorage')

const part = (value: object) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

// Android already uses its signing-only Keystore key.
export function prepareProofKey() {
  if (Platform.OS !== 'ios') return undefined
  const id = signer.prepareProofKey?.()
  if (!id) throw new Error('Missing device signing key')
  return id
}

export function proof(origin: string, path: string, method: string, id?: string) {
  const [x, y, jti] = id === undefined ? signer.proofKey() : signer.enclaveProofKey(id)
  const header = part({ alg: 'ES256', typ: 'dpop+jwt', jwk: { kty: 'EC', crv: 'P-256', x, y } })
  const htu = origin + path.split('?')[0]
  const payload = part({ htu, htm: method, jti, iat: Math.floor(Date.now() / 1000) })
  const message = header + '.' + payload
  const signature = id === undefined ? signer.proofSign(message) : signer.enclaveProofSign(id, message)
  return { dpop: message + '.' + signature }
}
