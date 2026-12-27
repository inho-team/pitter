// Builds the client and browser bundles from the pinned Orca source.
import { orcaSource } from '../../../scripts/orca-source.mjs'
import { build } from 'esbuild'
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESM_CJS_BANNER } from './esm-banner.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

const source = join(await orcaSource(), 'src')
const vendor = {
  name: 'pinned-orca',
  setup(b) {
    b.onResolve({ filter: /^orca-source\// }, (args) =>
      b.resolve('./' + args.path.slice('orca-source/'.length), { kind: args.kind, resolveDir: source }),
    )
  },
}
const external = new Set()
const unresolved = []

const recordExternals = {
  name: 'record-externals',
  setup(b) {
    b.onResolve({ filter: /^[^./]/ }, (args) => {
      // Windows absolute paths (D:\…) and entry points are not package names.
      if (args.kind === 'entry-point' || isAbsolute(args.path)) return undefined
      if (args.path.startsWith('node:')) return { path: args.path, external: true }
      const name = args.path.startsWith('@') ? args.path.split('/').slice(0, 2).join('/') : args.path.split('/')[0]
      external.add(name)
      return { path: args.path, external: true }
    })
  },
}

mkdirSync(`${root}out`, { recursive: true })
let result
try {
  result = await build({
    entryPoints: [`${root}src/orca.ts`],
    outfile: `${root}out/orca.mjs`,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node24',
    metafile: true,
    banner: { js: ESM_CJS_BANNER },
    logLevel: 'silent',
    plugins: [vendor, recordExternals],
  })
} catch (error) {
  for (const e of error.errors ?? []) unresolved.push(`${e.location?.file ?? '?'}: ${e.text}`)
}

// The plugin catalog's schema uses only the zod installed for the client.
try {
  const preview = await build({
    entryPoints: [root + 'src/plugin-catalog.orca.ts'],
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    write: false,
    metafile: true,
    plugins: [vendor],
    packages: 'external',
    logLevel: 'silent',
  })
  for (const output of Object.values(preview.metafile.outputs)) {
    if (output.imports.some((i) => i.path !== 'zod')) throw Error('Check the external dependencies of the catalog.')
  }
  const file = root + 'out/plugin-catalog.mjs'
  const content = preview.outputFiles[0].contents
  if (!existsSync(file) || !readFileSync(file).equals(content)) writeFileSync(file, content)
} catch (error) {
  if (!error.errors?.length) throw error
  for (const e of error.errors) unresolved.push(e.text)
}

// The other browser bundles do not allow external dependencies.
try {
  const browser = await build({
    write: false,
    entryPoints: ['visual-frame', 'mcp-catalog', 'dictation', 'agent-names'].map((name) => ({
      in: `${root}src/${name}.orca.ts`,
      out: name,
    })),
    outdir: `${root}out`,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'es2022',
    logLevel: 'silent',
    plugins: [
      vendor,
      {
        name: 'no-externals',
        setup(b) {
          b.onResolve({ filter: /^[^./]/ }, (args) =>
            args.kind === 'entry-point' || isAbsolute(args.path)
              ? undefined
              : { errors: [{ text: `The browser bundle pulls in ${args.path}` }] },
          )
        },
      },
    ],
  })
  // Keeps an open Vite screen from resetting when unit tests rebuild the same bundle.
  for (const file of browser.outputFiles) {
    if (existsSync(file.path) && readFileSync(file.path).equals(file.contents)) continue
    writeFileSync(file.path, file.contents)
  }
} catch (error) {
  if (!error.errors?.length) throw error
  for (const e of error.errors ?? []) unresolved.push(`${e.location?.file ?? '?'}: ${e.text}`)
}

const inputs = result ? Object.keys(result.metafile.inputs) : []
const report = {
  vendorInputs: inputs.filter((p) => resolve(p).startsWith(source)).length,
  externalPackages: [...external].sort(),
  unresolved,
}
writeFileSync(`${root}out/bundle-report.json`, `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(report))
// If something could not be bundled, exit with failure (so that the next step does not continue with an empty bundle).
if (!result || unresolved.length > 0) process.exit(1)
