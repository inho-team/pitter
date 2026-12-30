import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

// Git Bash's GNU tar treats a Windows drive letter as a remote host and cannot extract ZIP files.
const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar'
const target = resolve('out/native/windows-target')
const out = resolve('out/native/windows')
const name = 'node-v24.24.0-win-x64'
const zip = join(target, name + '.zip')
const triple = 'x86_64-pc-windows-gnu'
const cross = process.platform !== 'win32'
mkdirSync(out, { recursive: true })
function build(manifest) {
  execFileSync(
    'cargo',
    [
      'build',
      '--release',
      '--locked',
      '--manifest-path',
      manifest,
      '--target-dir',
      target,
      ...(cross ? ['--target', triple] : []),
    ],
    { stdio: 'inherit', env: { ...process.env, CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER: 'x86_64-w64-mingw32-gcc' } },
  )
}
build('../../packages/control-windows/Cargo.toml')
copyFileSync(join(target, cross ? triple : '', 'release/pitter-control.exe'), join(out, 'pitter-control.exe'))
if (process.argv.includes('--control-only')) process.exit(0)
build('native/windows/Cargo.toml')
copyFileSync(join(target, cross ? triple : '', 'release/pitter-consent.exe'), join(out, 'pitter-consent.exe'))
for (const [src, dest] of [
  ['pitter_job.dll', 'pitter-job.node'],
  ['pitter-manifest.exe', 'pitter-manifest.exe'],
])
  copyFileSync(join(target, cross ? triple : '', 'release', src), join(out, dest))
if (!existsSync(zip)) {
  const r = await fetch('https://nodejs.org/dist/v24.24.0/' + name + '.zip')
  if (!r.ok) throw new Error('Cannot download Windows Node: ' + r.status)
  writeFileSync(zip, Buffer.from(await r.arrayBuffer()))
}
if (
  createHash('sha256').update(readFileSync(zip)).digest('hex') !==
  '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc'
)
  throw new Error('Unexpected Node archive: ' + zip)
execFileSync(tar, ['-xf', zip, '-C', target, name + '/node.exe', name + '/LICENSE'])
for (const file of ['node.exe', 'LICENSE']) copyFileSync(join(target, name, file), join(out, file))
