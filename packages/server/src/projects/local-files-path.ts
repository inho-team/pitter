import { ProjectAccessDenied } from '../shared/errors.js'
import { constants } from 'node:fs'
import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, readSync, realpathSync } from '../diagnostics/sync-fs.js'
import { join } from 'node:path'
import { FilePath } from '@pitter/protocol'

export function denied(): never {
  throw new ProjectAccessDenied('Choose a regular file inside the project folder.')
}

export function allowedName(name: string) {
  // Git's short name on NTFS, device files, alternate streams and aliases on HFS.
  return !(
    /[\\:\0\uFFFD]|[. ]$|\p{Default_Ignorable_Code_Point}/u.test(name) ||
    /^(?:\.git|git~\d+|\.pitter-save-.+)$/i.test(name) ||
    /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)
  )
}

export function validPath(path: string) {
  return FilePath.safeParse(path).success && path.split('/').every(allowedName)
}

export function target(root: string, path: string, parents = false) {
  if (!validPath(path)) denied()
  const parts = path.split('/')
  let file = root
  for (const [i, part] of parts.entries()) {
    file = join(file, part)
    let info = lstatSync(file, { throwIfNoEntry: false })
    if (!info && parents && i < parts.length - 1) {
      mkdirSync(file)
      info = lstatSync(file)
    }
    if (!info) return { file: join(root, path), info }
    if (info.isSymbolicLink() || realpathSync.native(file).normalize() !== file.normalize()) denied()
    if (!info.isDirectory() && (!info.isFile() || info.nlink !== 1 || i !== parts.length - 1)) denied()
    if (i === parts.length - 1) return { file, info }
  }
  return denied()
}

export const textLimit = 2_000_000
export type Range = { path: string; offset: number; length: number }

export function readBytes(root: string, { path, offset, length }: Range) {
  const { file, info } = target(root, path)
  if (!info?.isFile()) return
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd, { bigint: true })
    if (!stat.isFile() || stat.nlink !== 1n || Number(stat.ino) !== info.ino || Number(stat.dev) !== info.dev) denied()
    const size = Number(stat.size)
    const bytes = Buffer.alloc(Math.max(0, Math.min(size - offset, length)))
    let used = 0
    while (used < bytes.length) {
      const n = readSync(fd, bytes, used, bytes.length - used, offset + used)
      if (!n) break
      used += n
    }
    const version = [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, size].join('-')
    return { bytes: bytes.subarray(0, used), size, version, mode: info.mode }
  } finally {
    closeSync(fd)
  }
}
