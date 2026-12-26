import { lstatSync, realpathSync, readFileSync, mkdirSync } from 'node:fs'
import { isAbsolute, join, resolve, relative, sep } from 'node:path'

function valid(path: string) {
  if (!path || path.includes('\0') || path.split(/[\\/]/).includes('..')) throw new Error('Unsafe path.')
}

export function project(root: string, path: string) {
  valid(root)
  valid(path)
  if (!isAbsolute(root) || !isAbsolute(path)) throw new Error('Absolute path required.')
  const base = realpathSync(root)
  const rel = relative(resolve(root), resolve(path))
  if (isAbsolute(rel) || rel.split(sep).includes('..')) throw new Error('Outside workspace.')
  const candidate = join(base, rel)
  if (realpathSync(candidate) !== candidate) throw new Error('Linked project.')
  child(candidate, 'Assets', true)
  child(candidate, 'ProjectSettings/ProjectVersion.txt')
  child(candidate, 'Packages/manifest.json')
  for (const folder of ['Library', 'Temp', 'Logs', 'UserSettings', 'Builds']) {
    if (lstatSync(join(candidate, folder), { throwIfNoEntry: false })) child(candidate, folder, true)
  }
  return candidate
}

export function child(root: string, path: string, folder = false) {
  valid(path)
  if (path.includes('\\') || path.includes(':') || path.split('/').some((p) => !p || p === '.' || /[. ]$/.test(p)))
    throw new Error('Unsafe relative path.')
  const file = join(root, path)
  const stat = lstatSync(file)
  if (realpathSync(file) !== file || (folder ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1))
    throw new Error('Unsafe project entry.')
  return file
}

export function read(root: string, path: string, limit = 1024 * 1024) {
  const file = child(root, path)
  if (lstatSync(file).size > limit) throw new Error('File too large.')
  return readFileSync(file, 'utf8')
}

export function asset(root: string, path: string, scene = false) {
  if (!path.startsWith('Assets/') || !(scene ? /\.unity$/ : /\.(cs|json|asmdef|txt)$/).test(path))
    throw new Error('Unsupported asset.')
  return child(root, path)
}

export function directory(root: string, name: string) {
  if (!/^[a-zA-Z0-9_-]+$/.test(name)) throw new Error('Invalid directory.')
  try {
    mkdirSync(join(root, name), { mode: 0o700 })
  } catch (e) {
    if (!(e instanceof Error && 'code' in e && e.code === 'EEXIST')) throw e
  }
  return child(root, name, true)
}
