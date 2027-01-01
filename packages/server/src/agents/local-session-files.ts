import { visualFolder } from './local-visual-files.js'
import { mkdirSync, rmSync, writeFileSync } from '../diagnostics/sync-fs.js'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mediaType, type AgentImage } from '@pitter/protocol'
import { safeName } from '../shared/safe-name.js'
import type { ProviderTurn } from './local-provider.js'

export type TakeFiles = () => { name: string; bytes: Buffer }[]

const directory = (id: string) => join(tmpdir(), 'pitter-chat-' + id)
export function cleanupFiles(id?: string) {
  if (!id || !/^[a-f0-9-]{36}$/.test(id)) return
  try {
    rmSync(directory(id), { force: true, recursive: true, maxRetries: 2 })
  } catch {
    console.warn('[pitter] Could not remove temporary chat attachments.')
  }
}

export function prepareFiles(take?: TakeFiles) {
  const attachments = (take?.() ?? [])
    .map(({ name, bytes }) => {
      const mimeType = mediaType(name)
      const image = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mimeType)
      return { name: safeName(name), bytes, mimeType, image }
    })
    .sort((a, b) => Number(b.image) - Number(a.image))
  const paths: ProviderTurn['files'] = []
  const images: AgentImage[] = []
  const tempId = randomUUID()
  const cleanup = () => cleanupFiles(tempId)
  const root = directory(tempId)
  try {
    mkdirSync(root, { mode: 0o700 })
  } catch {
    throw new Error('The uploaded files have expired. Send them again.')
  }
  try {
    for (const { name, bytes, mimeType, image } of attachments) {
      const path = join(root, paths.length + '-' + name)
      writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 })
      paths.push({ name, path, image })
      if (image) images.push({ ok: true, mimeType, data: bytes.toString('base64') })
    }
    const folder = join(root, 'visuals')
    mkdirSync(folder, { mode: 0o700 })
    return { paths, images, cleanup, tempId, visuals: visualFolder(folder) }
  } catch {
    cleanup()
    throw new Error('The uploaded files have expired. Send them again.')
  }
}
