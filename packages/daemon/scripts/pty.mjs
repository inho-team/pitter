import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { CONOUT_WORKER, PTY_DRIVER, PTY_HASHES } from '../src/install/pty-files.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const library = dirname(createRequire(import.meta.url).resolve('node-pty/package.json'))

export async function bundlePty(at, target = `${process.platform}-${process.arch}`) {
  const files = PTY_HASHES[target]
  if (!files) throw new Error(`No pinned PTY for ${target}`)
  for (const [name, expected] of Object.entries(files)) {
    const source = join(library, name.slice('bin/'.length))
    const dest = join(at, name)
    mkdirSync(dirname(dest), { recursive: true })
    copyFileSync(source, dest)
    if (createHash('sha256').update(readFileSync(dest)).digest('hex') !== expected)
      throw new Error(`Unexpected PTY hash for ${name}`)
    if (name.endsWith('/spawn-helper')) chmodSync(dest, 0o755)
  }
  const bundle = (entry, name) =>
    build({
      absWorkingDir: root,
      entryPoints: [entry],
      outfile: join(at, name),
      bundle: true,
      platform: 'node',
      format: 'cjs',
    })
  await bundle('src/host/pty-driver.ts', PTY_DRIVER)
  if (target.startsWith('win32-')) {
    writeFileSync(join(at, 'bin/package.json'), '{"type":"commonjs"}\n')
    await bundle(join(library, 'lib/worker/conoutSocketWorker.js'), CONOUT_WORKER)
  }
}
