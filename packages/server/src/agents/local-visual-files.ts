import { constants, type Stats } from 'node:fs'
import { closeSync, fstatSync, lstatSync, openSync, readSync } from '../diagnostics/sync-fs.js'
import { join } from 'node:path'

function same(a: Stats, b: Stats) {
  return a.dev === b.dev && a.ino === b.ino
}

export function visualFolder(path: string) {
  const folder = lstatSync(path)
  if (!folder.isDirectory()) throw new Error('Unavailable folder')
  return { path, folder }
}

export type VisualFolder = ReturnType<typeof visualFolder>

// The only directory component comes from the turn owner. Check the opened
// handle and its parent before reading, and never follow an image alias.
function bytes(root: VisualFolder, name: string, limit: number) {
  const file = join(root.path, name)
  if (!same(root.folder, lstatSync(root.path))) throw new Error('Folder changed')
  const before = lstatSync(file)
  if (!before.isFile() || before.nlink !== 1 || before.size > limit) throw new Error('Invalid file')
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const opened = fstatSync(fd)
    if (!same(before, opened) || opened.nlink !== 1 || !same(root.folder, lstatSync(root.path)))
      throw new Error('File changed')
    const data = Buffer.alloc(before.size)
    if (readSync(fd, data) !== data.length || fstatSync(fd).ctimeMs !== before.ctimeMs) throw new Error('File changed')
    return data
  } finally {
    closeSync(fd)
  }
}

export function visualHtml(root: VisualFolder, file: string) {
  if (!/^[\w-][\w.-]{0,119}\.html$/.test(file)) throw new Error('Invalid name')
  return new TextDecoder('utf8', { fatal: true }).decode(bytes(root, file, 256 * 1024))
}

export function visualImage(root: VisualFolder, name: string, remaining: number) {
  if (!/^[\w-][\w.-]{0,119}\.(?:png|jpe?g|webp|gif)$/i.test(name)) throw new Error('Invalid image name')
  const b = bytes(root, name, Math.min(remaining, 2 * 1024 * 1024))
  const header = b.subarray(0, 12).toString('hex')
  let mime: string
  if (/\.png$/i.test(name) && header.startsWith('89504e470d0a1a0a')) mime = 'png'
  else if (/\.jpe?g$/i.test(name) && header.startsWith('ffd8ff')) mime = 'jpeg'
  else if (/\.gif$/i.test(name) && /^47494638(?:37|39)61/.test(header)) mime = 'gif'
  else if (/\.webp$/i.test(name) && /^52494646.{8}57454250$/.test(header)) mime = 'webp'
  else throw new Error('Invalid image')
  return 'data:image/' + mime + ';base64,' + b.toString('base64')
}
