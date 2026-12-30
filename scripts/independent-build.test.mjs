import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

test('build and launch without the retired connector or source archive', () => {
  for (const file of [
    'packages/orca-client/package.json',
    'packages/server/src/orca/client.ts',
    'scripts/orca-source.mjs',
    '.github/actions/orca-archive/action.yml',
  ])
    assert.equal(existsSync(file), false, file)
  const files = ['pnpm-lock.yaml', 'package.json', '.github/workflows/ci.yml']
  for (const folder of ['packages', 'apps']) {
    for (const item of readdirSync(folder)) {
      const dir = join(folder, item)
      if (existsSync(join(dir, 'package.json'))) files.push(join(dir, 'package.json'))
      for (const part of ['src', 'scripts']) {
        const root = join(dir, part)
        if (!existsSync(root)) continue
        for (const file of readdirSync(root, { recursive: true }))
          if (/\.[mc]?[jt]sx?$/.test(file)) files.push(join(root, file))
      }
    }
  }
  for (const file of files) {
    const code = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '')
    checkContent(file, code)
    assert.doesNotMatch(
      code,
      /@pitter\/orca-client|\b(?:PITTER_ORCA\w*|ORCA_[A-Z_]+)\b|from ['"][^'"]*\/orca\/|orca\.dev\/|orca-archive|orca-source\.mjs/,
      file,
    )
  }
})

import { checkContent } from './check-independent-artifacts.mjs'
test('rejects imports, archive downloads and renamed helpers', () => {
  for (const source of [
    "await import('orca/runtime')",
    'require("@pitter/orca-client")',
    'https://github.com/stablyai/orca/archive/revision.tar.gz',
    'MZ...orca-terminal-host.exe',
    'execFile("orca",args)',
    'spawnSync("orca", args)',
    'execFileSync("orca", args)',
    'execSync("orca status")',
    "import client from 'orca'",
    "import 'orca/runtime'",
  ])
    assert.throws(() => checkContent('renamed-helper', source), /Retired component/)
  checkContent('NOTICE.md', 'Historical attribution to Orca')
})

test('installed CLI skills describe only supported providers and tools', () => {
  const root = 'packages/cli/src/skills'
  for (const file of readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.md')) continue
    assert.doesNotMatch(readFileSync(join(root, file), 'utf8'), /\b(?:orca|gemini)\b/i, file)
  }
})

test('server fixtures cannot silently pass providers through the retired connector options', () => {
  const root = 'packages/server/test'
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.[mc]?[jt]sx?$/.test(file)) continue
    const source = readFileSync(join(root, file), 'utf8')
    assert.doesNotMatch(source, /\b(?:orcaEnabled|fakeOrca)\b/, file)
  }
})
