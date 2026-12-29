import { join } from 'node:path'
import { build } from 'esbuild'
import { bundleApp } from '../scripts/bundle.mjs'
import { driverFiles, root } from './helpers.js'

export default async function setup(): Promise<void> {
  await bundleApp()
  await build({
    entryPoints: [join(root, 'test/driver.ts')],
    outfile: driverFiles.script,
    bundle: true,
    platform: 'node',
    format: 'esm',
    logLevel: 'error',
  })
}
