// Makes the Windows install bundle (out/pitter-background-win-x64.zip). Needs zip and unzip. Releases make it on Linux.
//   pnpm --filter @pitter/daemon pack:win
// Install from the unpacked folder with `.\\node.exe daemon.mjs install`.
import { mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { bundleApp } from './bundle.mjs'
import { addWindowsFiles, zipPack } from './win-files.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const at = join(root, 'out/install')
const pack = join(at, 'pitter-background')

await rm(at, { recursive: true, force: true })
mkdirSync(pack, { recursive: true })
const [versions] = await Promise.all([addWindowsFiles(pack), bundleApp(pack, 'win32-x64')])
await zipPack(pack, versions, join(root, 'out/pitter-background-win-x64.zip'), at, 'pitter-background')
