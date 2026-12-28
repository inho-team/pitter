import { generateKeyPairSync, sign } from 'node:crypto'
import { releases } from '../src/release.js'
const pair = generateKeyPairSync('ed25519')
export const signingPublicKey = pair.publicKey.export({ format: 'pem', type: 'spki' }).toString()

export function signedRelease(tag: string) {
  const names = ['pitter-mac-arm64.dmg', 'pitter-mac-x64.dmg', 'pitter-win-x64.exe']
  const hash = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  const manifest = names.map((name) => hash + '  ' + name + '\n').join('')
  const sig = sign(null, Buffer.from('pitter-update-v1\n' + tag + '\n' + manifest), pair.privateKey).toString('base64')
  return {
    tag_name: tag,
    draft: false,
    prerelease: tag.includes('-nightly.'),
    body: '<!-- pitter-update-v1 ' + sig + ' -->\nRelease details',
    assets: names.map((name) => ({
      name,
      state: 'uploaded',
      digest: 'sha256:' + hash,
      browser_download_url: releases + '/download/' + tag + '/' + name,
    })),
  }
}
