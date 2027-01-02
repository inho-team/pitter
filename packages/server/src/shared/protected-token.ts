import type { SecretBox } from './secret-box.js'

export type ProtectedToken = { sealed: string }
export type RotateToken = (data: Buffer) => Promise<Buffer | undefined>
const failure = () => new Error('Could not verify the saved login. Unlock the keychain and try again.')

function bytes({ sealed }: ProtectedToken) {
  const data = Buffer.from(sealed, 'base64')
  if (!data.length || data.toString('base64') !== sealed) throw failure()
  return data
}

export async function openToken(box: SecretBox | undefined, scope: string, value: ProtectedToken): Promise<string> {
  try {
    if (!box) throw failure()
    const pair: unknown = JSON.parse(await box.open(bytes(value)))
    if (!Array.isArray(pair) || pair.length !== 2 || pair[0] !== scope || typeof pair[1] !== 'string' || !pair[1])
      throw failure()
    return pair[1]
  } catch {
    throw failure()
  }
}

export async function sealToken(box: SecretBox | undefined, scope: string, token: string) {
  try {
    if (!box) throw failure()
    const sealed = (await box.seal(JSON.stringify([scope, token]))).toString('base64')
    if ((await openToken(box, scope, { sealed })) !== token) throw failure()
    return { sealed }
  } catch {
    throw failure()
  }
}

export async function rotateToken(
  box: SecretBox | undefined,
  scope: string,
  previous: ProtectedToken,
  change: RotateToken,
) {
  const next = await change(bytes(previous))
  if (!next) return
  const value = { sealed: next.toString('base64') }
  const token = await openToken(box, scope, value)
  return { value, token }
}
