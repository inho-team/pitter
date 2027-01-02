// Bundles main (ESM) and preload (CJS, required by the sandbox) with esbuild.
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { chmodSync, cpSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import headers from 'node-api-headers'
import { bundleApp } from '../../../packages/daemon/scripts/bundle.mjs'
import { bundleReferences, referenceDefines } from './references.mjs'
import { bundleExtensions } from './extensions.mjs'
import { notices } from './notices.mjs'
import { buildKit } from '../../../packages/scene/scripts/build.mjs'

const common = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  // The app ships these files. Logs name the error classes.
  minify: true,
  keepNames: true,
  // A native module ssh2 uses when present. It connects without it too.
  external: ['electron', 'cpu-features', '*.node'],
  logLevel: 'warning',
}
// Preloads pass functions to the page as text. The helper that keepNames calls does not exist there.
const preload = { ...common, keepNames: false, format: 'cjs' }
// Bundled CJS dependencies (ws and others) use require, so create a require inside the ESM.
const banner = {
  js: "import { createRequire as __pitterDesktopRequire } from 'node:module'; const require = __pitterDesktopRequire(import.meta.url);",
}
await build({
  ...common,
  define: referenceDefines,
  entryPoints: ['src/entry.ts'],
  outfile: 'out/main.mjs',
  format: 'esm',
  banner,
})
await build({ ...preload, entryPoints: ['src/preload.ts'], outfile: 'out/preload.cjs' })
await build({ ...preload, entryPoints: ['src/voice-preload.ts'], outfile: 'out/voice-preload.cjs' })
await build({ ...preload, entryPoints: ['src/browser-preload.ts'], outfile: 'out/browser-preload.cjs' })
await build({ ...preload, entryPoints: ['src/passkey-preload.ts'], outfile: 'out/passkey-preload.cjs' })
// Chrome extensions. Read only when extensions are on.
await bundleExtensions(resolve('out'))

// The pitter command (design: krill-cli-tickets). Collects the run script, skill bodies, and install guides in one folder.
const cli = '../../packages/cli'
// Empty it so renamed or removed skills do not remain from an earlier build.
rmSync('out/cli', { recursive: true, force: true })
await build({ ...common, entryPoints: [`${cli}/src/main.ts`], outfile: 'out/cli/pitter.mjs', format: 'esm' })
// Installed under both names so links to the old name (~/.local/bin/krill) keep working.
for (const name of ['pitter', 'krill']) {
  cpSync('cli/pitter', `out/cli/${name}`)
  chmodSync(`out/cli/${name}`, 0o755)
}
cpSync('cli/pitter.cmd', 'out/cli/pitter.cmd')
cpSync(`${cli}/src/skills`, 'out/cli/skills', { recursive: true })
cpSync(`${cli}/stubs`, 'out/cli/stubs', { recursive: true })
// Install script that other devices download and run. The server fills in the address.
for (const f of ['install.sh', 'install.ps1']) cpSync(`${cli}/install/${f}`, `out/cli/${f}`)

// Trackpad swipe (macOS). Uses only Node-API, so it is not rebuilt when the Electron version changes.
if (process.platform === 'darwin') {
  mkdirSync('out/native', { recursive: true })
  const flags =
    '-bundle -undefined dynamic_lookup -fobjc-arc -Os -mmacosx-version-min=11.0 -framework AppKit -framework Carbon -framework ApplicationServices'
  const defines = '-DNAPI_VERSION=8 -DNODE_GYP_MODULE_NAME=pitter_trackpad'
  const files = [
    '-I',
    headers.include_dir,
    'native/trackpad.m',
    'native/computer-stop.m',
    'native/voice.m',
    '-o',
    'out/native/trackpad.node',
  ]
  execFileSync('clang', [...`${flags} ${defines}`.split(' '), ...files], { stdio: 'inherit' })
}

async function buildControl() {
  if (process.platform !== 'darwin') return
  // Only the shared key map is needed here. Keep the screen recorder out of the control helper.
  const source = resolve('../../packages/screen-mac/Sources')
  const control = resolve(source, 'pitter-control')
  const filesForControl = readdirSync(control)
    .filter((name) => name.endsWith('.swift'))
    .map((name) => resolve(control, name))
  await promisify(execFile)('swiftc', [
    '-target',
    (process.arch === 'arm64' ? 'arm64' : 'x86_64') + '-apple-macosx15.0',
    '-O',
    '-whole-module-optimization',
    '-parse-as-library',
    resolve(source, 'KrillScreenCore/Keys.swift'),
    ...filesForControl,
    '-o',
    'out/native/pitter-control',
  ])
}

// These bundles write to separate output directories.
await Promise.all([buildControl(), bundleApp(resolve('out/daemon')), buildKit(resolve('out/scene'))])
if (process.platform === 'win32')
  execFileSync(process.execPath, ['scripts/windows.mjs', '--control-only'], { stdio: 'inherit' })

// Development only. Native files here are excluded from the app archive.
if (process.platform !== 'win32') {
  mkdirSync('out/native', { recursive: true })
  rmSync('out/native/node', { force: true })
  symlinkSync(process.execPath, 'out/native/node')
}

// Knowledge. Reading sources is a child process that opens unknown PDFs and HTML, and the index is a worker thread, so both are bundled apart from the app.
// PDFium is inside the reader file.
rmSync('out/knowledge', { recursive: true, force: true })
const knowledge = await build({
  ...common,
  sourcemap: false,
  metafile: true,
  entryPoints: {
    reader: '../../packages/server/src/knowledge/reader/main.ts',
    'index-worker': '../../packages/server/src/knowledge/index-worker.ts',
  },
  outdir: 'out/knowledge',
  outExtension: { '.js': '.mjs' },
  format: 'esm',
  banner,
})
const referenceNotices = await bundleReferences(resolve('out/knowledge'))
writeFileSync('out/knowledge/NOTICE.md', notices(knowledge.metafile) + referenceNotices)
// Mail. Each untrusted message is cleaned in a thread of its own, so that part is a separate file.
rmSync('out/mail', { recursive: true, force: true })
const mail = (entry, more) =>
  build({ ...common, sourcemap: false, metafile: true, entryPoints: [`../../packages/mail/src/${entry}.ts`], ...more })
const cleaning = await mail('clean-worker', { outfile: 'out/mail/clean-worker.mjs', format: 'esm', banner })
// The reading part goes into main.mjs. It is resolved here only to collect the licenses of both parts.
const reading = await mail('index', { outdir: 'out/mail', write: false, format: 'esm' })
writeFileSync('out/mail/NOTICE.md', notices({ inputs: { ...cleaning.metafile.inputs, ...reading.metafile.inputs } }))
