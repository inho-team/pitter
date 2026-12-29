import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { download } from './win-files.mjs'
import { build } from 'esbuild'
import { CONOUT_WORKER, PTY_DRIVER, PTY_HASHES } from '../src/install/pty-files.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const library = dirname(createRequire(import.meta.url).resolve('node-pty/package.json'))

// The platform packages are Windows-only on npm. Fetch the same signed release for cross-packaging.
const jobArchives = {
  'win32-x64':
    'e4bf316745f833353f3a399b270ee13177153cbf338f322648cf5643a6a2f3ae85ae83d500dd63ca76e9a38e13304b402b03984efb5061cdf30e234884a5dc4f',
  'win32-arm64':
    '2a35d819e07d5aa8335bf891acced0970fab5b2954684f70a4565c175b0021f51d2be0ca7fe1ff0708b4df8fa26423f58c1a1264c109429a9cf0524d97299199',
}

export async function jobAddon(target) {
  if (!Object.hasOwn(jobArchives, target)) throw new Error(`Unsupported Windows target: ${target}`)
  const name = `win-job-${target}-msvc`
  const archive = await download(`https://registry.npmjs.org/@seydx/${name}/-/${name}-0.1.0.tgz`)
  if (createHash('sha512').update(archive).digest('hex') !== jobArchives[target])
    throw new Error(`Unexpected archive hash for ${name}`)
  return execFileSync('tar', ['-xzOf', '-', `package/win-job.${target}-msvc.node`], { input: archive })
}

export async function bundlePty(at, target = `${process.platform}-${process.arch}`) {
  const files = PTY_HASHES[target]
  if (!files) throw new Error(`No pinned PTY for ${target}`)
  for (const [name, expected] of Object.entries(files)) {
    const source = join(library, name.slice('bin/'.length))
    const dest = join(at, name)
    mkdirSync(dirname(dest), { recursive: true })
    if (name.endsWith('/win-job.node')) writeFileSync(dest, await jobAddon(target))
    else copyFileSync(source, dest)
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
