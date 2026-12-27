import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { expect, onTestFinished, test } from 'vitest'
import { bundleReferences, referenceDefines } from '../scripts/references.mjs'

test('the bundled server reads its adjacent JSON and never falls back to the checkout', async () => {
  const out = await mkdtemp(join(process.cwd(), '.reference-test-'))
  onTestFinished(() => rm(out, { recursive: true, force: true }))
  const knowledge = join(out, 'knowledge')
  expect(await bundleReferences(knowledge)).toContain('Copyright (c) 2026 oh-my-design')
  const outfile = join(out, 'main.mjs')
  await build({
    entryPoints: [fileURLToPath(new URL('../../../packages/server/src/knowledge/references.ts', import.meta.url))],
    bundle: true,
    format: 'esm',
    platform: 'node',
    define: referenceDefines,
    outfile,
  })
  const script = `
    import { queryReferences } from './main.mjs'
    const list=await queryReferences('list', new URLSearchParams())
    console.log(JSON.stringify(list.items.map(i=>i.count)))
  `
  const run = () =>
    execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: out, encoding: 'utf8', stdio: 'pipe' })
  expect(JSON.parse(run())).toEqual([548, 621, 77, 137, 80, 99, 96, 100])
  await rm(join(knowledge, 'references', 'ux.json'))
  expect(run).toThrow(/Reference data is unavailable/)
})
