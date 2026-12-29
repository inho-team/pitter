import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { PTY_HASHES } from '../src/install/pty-files.js'

export function nativeFiles(target: string, prefix = '') {
  const lib = dirname(createRequire(import.meta.url).resolve('node-pty/package.json'))
  return Object.fromEntries(
    Object.keys(PTY_HASHES[target]!).map((name) => [prefix + name, readFileSync(join(lib, name.slice(4)))]),
  )
}
