// Builds the orca terminal host from the pinned commit. The output goes in out/.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { commit, orcaSource } from '../../../scripts/orca-source.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
// Keep explicitly configured local source builds. Never discover another worktree implicitly.
function configuredSource(dir) {
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
  if (git('rev-parse', 'HEAD') !== commit || git('status', '--porcelain', '--', 'native/orca-terminal-host'))
    throw new Error('The configured terminal host must match the pinned Orca commit.')
  return dir
}
const source = process.env.KRILL_ORCA_CLONE
  ? configuredSource(resolve(process.env.KRILL_ORCA_CLONE))
  : await orcaSource()

// Match the previous clean-host check even when a prior build populated the ignored cache.
function checkHost(root) {
  const hash = createHash('sha256')
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) =>
      join(f.parentPath, f.name)
        .slice(root.length + 1)
        .replaceAll('\\', '/'),
    )
    .sort()
  for (const file of files)
    hash
      .update(file)
      .update('\0')
      .update(
        createHash('sha256')
          .update(readFileSync(join(root, file)))
          .digest(),
      )
  if (hash.digest('hex') !== 'acf2abd09e52e2d5e18745b45af96eb82872c56a8d83e7c0390d6aecf524e7eb')
    throw new Error('The cached terminal host does not match the pinned source.')
}
if (!process.env.KRILL_ORCA_CLONE) checkHost(join(source, 'native/orca-terminal-host'))

try {
  execFileSync('cargo', ['--version'], { stdio: 'ignore' })
} catch {
  throw new Error('Cannot build the terminal host without cargo. Install Rust from https://rustup.rs')
}
const target = join(root, 'out/target')
execFileSync(
  'cargo',
  [
    'build',
    '--release',
    '--locked',
    '--manifest-path',
    join(source, 'native/orca-terminal-host/Cargo.toml'),
    '--target-dir',
    target,
  ],
  { cwd: root, stdio: 'inherit' },
)
const name = process.platform === 'win32' ? 'orca-terminal-host.exe' : 'orca-terminal-host'
const built = join(target, 'release', name)
const out = join(root, 'out/host', process.platform, name)
mkdirSync(dirname(out), { recursive: true })
copyFileSync(built, out)
console.log(`${name} sha256 ${createHash('sha256').update(readFileSync(out)).digest('hex')}`)
