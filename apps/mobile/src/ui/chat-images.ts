import { Directory, File, Paths } from 'expo-file-system'
import type { Chat } from '../connection/api'
import type { SessionRef } from '../state/views'
import { smallerPhoto } from './photo'

type Picture = { original: File; thumb: File; bytes: number }
type Read = { result: Promise<Picture>; stop: AbortController; users: number; picture?: Picture }
const reads = new WeakMap<Chat, Map<string, Read>>()
// Only idle entries count toward the eviction budget. Never remove a visible file.
const idle = new Map<Read, () => void>()
let bytes = 0
let serial = 0
let directory: Directory | undefined

function remove(file: File) {
  try {
    if (file.exists) file.delete()
  } catch {
    // The OS may already have reclaimed cache space.
  }
}

// Bound concurrent base64 responses and native decodes, including messages with many photos.
let running = 0
const waiting: (() => void)[] = []
async function limited(load: () => Promise<Picture>, signal: AbortSignal) {
  if (running >= 2) await new Promise<void>((start) => waiting.push(start))
  else running++
  try {
    if (signal.aborted) throw new Error('image_cancelled')
    return await load()
  } finally {
    const next = waiting.shift()
    if (next) next()
    else running--
  }
}

async function download(source: Chat, at: SessionRef, item: string, index: number, signal: AbortSignal) {
  const response = await source.image(at, item, index, signal)
  if (!response.ok || signal.aborted) throw new Error('image_unavailable')
  if (!directory?.exists) {
    const folder = new Directory(Paths.cache, 'chat-previews')
    folder.create({ overwrite: true })
    directory = folder
  }
  const id = Date.now() + '-' + ++serial
  const original = new File(directory, id + '.image')
  let thumb: File | undefined
  try {
    await original.write(response.data, { encoding: 'base64' })
    thumb = new File(await smallerPhoto(original.uri, 192))
    await thumb.move(new File(directory, id + '.jpg'))
    if (signal.aborted) throw new Error('image_cancelled')
    return { original, thumb, bytes: original.size + thumb.size }
  } catch (error) {
    remove(original)
    if (thumb) remove(thumb)
    throw error
  }
}

function activate(read: Read) {
  if (idle.delete(read)) bytes -= read.picture!.bytes
}

function retire(read: Read, evict: () => void) {
  bytes += read.picture!.bytes
  idle.set(read, evict)
  while (idle.size > 64 || bytes > 64 * 1024 * 1024) {
    const oldest = idle.keys().next().value
    if (!oldest) break
    idle.get(oldest)!()
  }
}

export function readImage(source: Chat, at: SessionRef, item: string, index: number) {
  const key = JSON.stringify([at.hostId, at.sessionId, item, index])
  const cache = reads.get(source) ?? new Map<string, Read>()
  reads.set(source, cache)
  let entry = cache.get(key)
  if (entry && !entry.users && entry.picture && (!entry.picture.original.exists || !entry.picture.thumb.exists)) {
    idle.get(entry)?.()
    entry = undefined
  }
  if (!entry) {
    const stop = new AbortController()
    const result = limited(() => download(source, at, item, index, stop.signal), stop.signal)
    const created: Read = { stop, result, users: 0 }
    result.then(
      (picture) => {
        created.picture = picture
        if (!created.users) {
          remove(picture.original)
          remove(picture.thumb)
        }
      },
      () => {
        if (cache.get(key) === created) cache.delete(key)
      },
    )
    entry = created
    cache.set(key, entry)
  }
  const read = entry
  activate(read)
  read.users++
  return {
    result: read.result,
    release() {
      if (--read.users) return
      read.stop.abort()
      if (!read.picture) {
        if (cache.get(key) === read) cache.delete(key)
        return
      }
      retire(read, () => {
        activate(read)
        cache.delete(key)
        remove(read.picture!.original)
        remove(read.picture!.thumb)
      })
    },
  }
}
