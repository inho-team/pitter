import { createPublicKey, verify } from 'node:crypto'
import { updateKey } from './update-key.js'

type Manifest = {
  tag_name: string
  body?: string | null
  assets: { name: string; state: string; digest: string }[]
}

const files = ['pitter-mac-arm64.dmg', 'pitter-mac-x64.dmg', 'pitter-win-x64.exe']
const marker = /^<!-- pitter-update-v1 ([A-Za-z0-9+/]{86}==) -->\r?\n?/
export function releaseText(body: string) {
  return body.replace(marker, '').trimStart()
}

// Bind the exact sha256sum output to a release tag, including its channel.
export function authenticUpdate(release: Manifest, spki = updateKey) {
  const match = marker.exec(release.body ?? '')
  if (!match || release.body?.slice(match[0].length).includes('<!-- pitter-update-')) return false
  const lines: string[] = []
  for (const name of files) {
    const assets = release.assets.filter((asset) => asset.name === name)
    const asset = assets[0]
    if (assets.length !== 1 || !asset || asset.state !== 'uploaded' || !/^sha256:[a-f0-9]{64}$/.test(asset.digest))
      return false
    lines.push(asset.digest.slice(7) + '  ' + name + '\n')
  }
  const data = Buffer.from('pitter-update-v1\n' + release.tag_name + '\n' + lines.join(''))
  const key = createPublicKey(spki)
  return verify(null, data, key, Buffer.from(match[1]!, 'base64'))
}
