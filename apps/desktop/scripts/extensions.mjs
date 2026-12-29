import { build } from 'esbuild'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const src = fileURLToPath(new URL('../src/extensions/', import.meta.url))

export async function bundleExtensions(out) {
  const common = { bundle: true, platform: 'node', external: ['electron', '*.node'], target: 'node22' }
  const made = await build({
    ...common,
    entryPoints: [join(src, 'engine.ts')],
    outfile: join(out, 'extensions.mjs'),
    format: 'esm',
    metafile: true,
  })
  for (const [entry, file] of [
    ['preload.cjs', 'extension-preload.js'],
    ['supervisor.cjs', 'native/windows/extension-supervisor.cjs'],
  ])
    await build({ ...common, entryPoints: [join(src, entry)], outfile: join(out, file), format: 'cjs' })
  return made.metafile
}
