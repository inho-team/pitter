import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { writeNotices } from './notices.mjs'

// Git Bash's GNU tar treats a Windows drive letter as a remote host and cannot extract ZIP files.
const tar = process.platform === 'win32' ? join(process.env.SystemRoot, 'System32', 'tar.exe') : 'tar'
const release = 'https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-12-26-12-40'
const sums = {
  'lgpl-shared': 'fb5cfaaae79a99030c4f906d8b58b6107213960c9cedafc9a9ab60fc9aeeacab',
  gpl: '710f1ec5edc9388689fd60746fac482191dd6e7aa1127d10e99689aa6ef5dcbf',
}
async function extract(cache, variant) {
  const name = `ffmpeg-n8.1.4-49-gaa9f7a5289-win64-${variant}-8.1`
  const file = join(cache, variant + '.zip')
  const bytes = existsSync(file) ? readFileSync(file) : await download(`${release}/${name}.zip`)
  if (createHash('sha256').update(bytes).digest('hex') !== sums[variant])
    throw new Error('Unexpected FFmpeg hash: ' + file)
  if (!existsSync(file)) writeFileSync(file, bytes)
  execFileSync(tar, ['-xf', file, '-C', cache])
  return join(cache, name)
}
async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300000) })
  if (!response.ok) throw new Error(`${url}: ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

export async function windowsBuild(root) {
  const cache = join(root, 'out/windows-cache')
  const out = join(root, 'out/windows')
  mkdirSync(cache, { recursive: true })
  const sdk = await extract(cache, 'lgpl-shared')
  const cli = await extract(cache, 'gpl')
  const target = join(root, 'out/target')
  const cross = process.platform !== 'win32'
  const triple = 'x86_64-pc-windows-gnu'
  const env = { ...process.env, FFMPEG_DIR: sdk }
  if (cross)
    Object.assign(env, {
      CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER: 'x86_64-w64-mingw32-gcc',
      CXX_x86_64_pc_windows_gnu: 'x86_64-w64-mingw32-g++',
      CC_x86_64_pc_windows_gnu: 'x86_64-w64-mingw32-gcc',
    })
  execFileSync(
    'cargo',
    [
      'build',
      '--locked',
      '--release',
      '-p',
      'vengine-cli',
      '--target-dir',
      target,
      ...(cross ? ['--target', triple] : []),
    ],
    { cwd: root, env, stdio: 'inherit' },
  )
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  copyFileSync(join(target, cross ? triple : '', 'release/vengine.exe'), join(out, 'vengine.exe'))
  writeNotices(cross ? triple : undefined)
  // Link the decoder to replaceable LGPL libraries. Run the x264-enabled CLI as a separate program.
  for (const file of readdirSync(join(sdk, 'bin')).filter((f) => f.endsWith('.dll')))
    copyFileSync(join(sdk, 'bin', file), join(out, file))
  copyFileSync(join(cli, 'bin/ffmpeg.exe'), join(out, 'ffmpeg.exe'))
  copyFileSync(join(sdk, 'bin/ffprobe.exe'), join(out, 'ffprobe.exe'))
  if (cross) {
    const lib = (name) =>
      execFileSync('x86_64-w64-mingw32-g++', ['-print-file-name=' + name], { encoding: 'utf8' }).trim()
    for (const name of ['libstdc++-6.dll', 'libgcc_s_seh-1.dll', 'libwinpthread-1.dll']) {
      const source = lib(name)
      copyFileSync(existsSync(source) ? source : join(dirname(lib('libstdc++-6.dll')), '../bin', name), join(out, name))
    }
  }
  for (const [dir, variant] of [
    [sdk, 'lgpl'],
    [cli, 'gpl'],
  ])
    copyFileSync(join(dir, 'LICENSE.txt'), join(out, `FFmpeg-${variant}.txt`))
  writeFileSync(
    join(out, 'FFmpeg-NOTICE.txt'),
    `FFmpeg n8.1.4-49-gaa9f7a5289, unmodified binaries by FFmpeg-Builds.\nLibraries and ffprobe: LGPL. Separate ffmpeg program: GPL. See accompanying licenses.\nBuild scripts and sources: https://github.com/FFmpeg-Builds/FFmpeg-Builds\nhttps://github.com/FFmpeg/FFmpeg/tree/aa9f7a5289\n${release.replace('/download/', '/tag/')}\n`,
  )
}
