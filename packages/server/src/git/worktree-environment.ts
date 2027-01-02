import { symlinkSync } from '../diagnostics/sync-fs.js'
import { isAbsolute, relative, sep } from 'node:path'
import { readBytes, target, validPath } from '../projects/local-files-path.js'
import { prepareCopies } from '../projects/local-project-options.js'
import { projectGit } from '../projects/local-projects.js'

const manifest = '.worktreeinclude'
const caches = new Set(['node_modules', '.cache'])

async function ignored(root: string, path: string) {
  try {
    await projectGit(root, 'check-ignore', '-q', '--', path)
    return (
      !(await projectGit(root, '--literal-pathspecs', 'ls-files', '-z', '--', path)) &&
      !(await projectGit(root, '--literal-pathspecs', 'ls-tree', '-z', 'HEAD', '--', path))
    )
  } catch {
    return false
  }
}

function localTarget(root: string, path: string) {
  try {
    return target(root, path)
  } catch {
    return undefined
  }
}

// Only a local, ignored manifest can opt in. A checked-in list must never authorize copying private files.
async function entries(root: string) {
  const info = localTarget(root, manifest)?.info
  if (!info?.isFile() || info.size > 16384 || !(await ignored(root, manifest))) return []
  const data = readBytes(root, { path: manifest, offset: 0, length: info.size })
  if (!data || data.size !== info.size || data.bytes.length !== info.size) return []
  const lines = data.bytes
    .toString('utf8')
    .split(/\r?\n/)
    .map((line) => line.trim())
  return [...new Set(lines.filter((line) => line && !line.startsWith('#')))].slice(0, 32)
}

function share(root: string, dir: string, name: string) {
  const source = target(root, name)
  const destination = target(dir, name)
  const diff = relative(source.file, dir)
  if (!isAbsolute(diff) && diff !== '..' && !diff.startsWith('..' + sep)) return
  if (source.info?.isDirectory() && !destination.info)
    symlinkSync(source.file, destination.file, process.platform === 'win32' ? 'junction' : 'dir')
}

export async function inheritWorktree(root: string, dir: string) {
  const copies: string[] = []
  const links: string[] = []
  for (const line of await entries(root)) {
    const link = line.endsWith('/')
    const path = link ? line.slice(0, -1) : line
    if (!validPath(path) || path === manifest || (link && !caches.has(path))) continue
    const info = localTarget(root, path)?.info
    if (!(link ? info?.isDirectory() : info?.isFile())) continue
    const dest = localTarget(dir, path)
    if (!dest || dest.info || !(await ignored(root, path)) || !(await ignored(dir, path + (link ? '/' : '')))) continue
    if (link) links.push(path)
    else copies.push(path)
  }
  prepareCopies(root, copies)(dir)
  for (const name of links) share(root, dir, name)
}
