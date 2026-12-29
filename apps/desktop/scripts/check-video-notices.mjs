// electron-builder runs this after copying extraResources, before signing or making the installer.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { hostTarget, notices } from '../../../packages/video-engine/scripts/notices.mjs'

export default function afterPack({ appOutDir, electronPlatformName }) {
  const windows = electronPlatformName === 'win32'
  const video = join(appOutDir, windows ? 'resources' : 'Pitter.app/Contents/Resources', 'video')
  const target = windows && process.platform !== 'win32' ? 'x86_64-pc-windows-gnu' : hostTarget()
  const source = new URL('../../../packages/video-engine/NOTICE.md', import.meta.url)
  if (readFileSync(join(video, 'NOTICE.md'), 'utf8') !== readFileSync(source, 'utf8'))
    throw new Error('Packaged video attribution is out of date')
  if (readFileSync(join(video, 'THIRD_PARTY_LICENSES.txt'), 'utf8') !== notices(target))
    throw new Error('Rebuild the video engine to refresh its third-party licenses for ' + target)
}
