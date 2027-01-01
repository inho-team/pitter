import type { ProjectValues } from '@pitter/protocol'
import { lstatSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from '../diagnostics/sync-fs.js'
import { dirname, isAbsolute, join, parse, relative, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type { Store } from '../storage/store.js'
import { denied, readBytes, target, validPath } from './local-files-path.js'
import { approveFormatter } from './local-formatter.js'

type Settings = Pick<Store, 'getSetting' | 'setSetting'>
type Project = { id: string; path: string }
const key = (repo: Project, option: string) => 'localApproval.' + repo.id + '.' + option

function base(repo: Project, value: string) {
  const root = isAbsolute(value) ? parse(value).root : repo.path
  const path = isAbsolute(value) ? value.slice(root.length) : value
  if (root.startsWith('\\\\') || !validPath(path.split(sep).join('/'))) denied()
  const folder = join(root, path)
  const stat = lstatSync(folder, { bigint: true })
  if (!stat.isDirectory() || realpathSync.native(folder) !== folder) denied()
  return { value, folder, identity: stat.dev + ':' + stat.ino }
}

function source(repo: Project, paths: string[]) {
  const stat = lstatSync(repo.path, { bigint: true })
  if (!stat.isDirectory() || realpathSync.native(repo.path) !== repo.path) denied()
  for (const path of paths) if (!target(repo.path, path).info) denied()
  return { paths, root: repo.path, identity: stat.dev + ':' + stat.ino }
}

export function approveOptions(store: Settings, repo: Project, updates: Partial<ProjectValues>) {
  const { worktreeBasePath: folder, symlinkPaths: paths, editorFormatter: formatter } = updates
  if (folder !== undefined) store.setSetting(key(repo, 'base'), folder ? base(repo, folder) : null)
  if (paths) store.setSetting(key(repo, 'copy'), paths.length ? source(repo, paths) : null)
  if (formatter)
    store.setSetting(
      'localFormatter.' + repo.id,
      formatter.command.trim() ? approveFormatter(repo.path, formatter) : null,
    )
}

export function destination(store: Settings, repo: Project, values: Partial<ProjectValues>) {
  const { worktreeBasePath: folder, symlinkPaths: paths = [] } = values
  const parent = folder ? base(repo, folder) : null
  if (parent && !isDeepStrictEqual(parent, store.getSetting(key(repo, 'base'), null))) denied()
  if (paths.length && !isDeepStrictEqual(source(repo, paths), store.getSetting(key(repo, 'copy'), null))) denied()
  const directory = parent?.folder ?? dirname(repo.path)
  for (const path of paths) {
    const diff = relative(join(repo.path, path), directory)
    if (!diff || (!isAbsolute(diff) && diff !== '..' && !diff.startsWith('..' + sep))) denied()
  }
  return { directory, paths }
}

// Take a bounded snapshot before adding the worktree. No links, overwrites or destructive fallback.
export function prepareCopies(root: string, paths: string[]) {
  const items: { path: string; bytes?: Buffer }[] = []
  let remaining = 32 << 20
  function collect(path: string) {
    if (items.length >= 5000) denied()
    const { file, info } = target(root, path)
    if (!info) denied()
    if (info.isDirectory()) {
      items.push({ path })
      for (const name of readdirSync(file)) collect(path + '/' + name)
    } else {
      if (info.size > remaining) denied()
      const data = readBytes(root, { path, offset: 0, length: info.size })
      if (!data || data.size !== info.size || data.bytes.length !== info.size) denied()
      remaining -= data.size
      items.push({ path, bytes: data.bytes })
    }
  }
  for (const path of paths) collect(path)
  return (dir: string) => {
    for (const path of paths) if (target(dir, path).info) denied()
    for (const { path, bytes } of items) {
      const { file, info } = target(dir, path, true)
      if (info) denied()
      if (bytes) writeFileSync(file, bytes, { flag: 'wx', mode: 0o600 })
      else mkdirSync(file, { mode: 0o700 })
    }
  }
}
