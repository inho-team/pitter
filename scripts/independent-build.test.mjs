import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { readdirSync, readFileSync, existsSync, globSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('build and launch without the retired connector or source archive', () => {
  for (const file of [
    'packages/orca-client/package.json',
    'spikes/b0-orca/package.json',
    'spikes/b2-git-probe/probe.ts',
    'spikes/settings-probe/probe.ts',
    'packages/server/src/orca/client.ts',
    'scripts/orca-source.mjs',
    '.github/actions/orca-archive/action.yml',
  ])
    assert.equal(existsSync(file), false, file)
  const files = [
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'package.json',
    '.github/workflows/ci.yml',
    'apps/desktop/cli/pitter',
    ...globSync([
      '.github/workflows/*.{yaml,yml}',
      '.github/actions/**/*.{yaml,yml,sh,ps1,mjs,cjs,js}',
      'scripts/release*.mjs',
      'apps/desktop/electron-builder*.yml',
      'apps/desktop/cli/*.cmd',
      'apps/desktop/native/**/*.{m,rs,cjs,toml,lock}',
      'packages/*/{Cargo.toml,Cargo.lock,Package.swift}',
      'packages/*/Sources/**/*.swift',
      'packages/video-engine/crates/**/{Cargo.toml,*.rs}',
    ]),
  ]
  for (const folder of ['packages', 'apps']) {
    for (const item of readdirSync(folder)) {
      const dir = join(folder, item)
      if (existsSync(join(dir, 'package.json'))) files.push(join(dir, 'package.json'))
      for (const part of ['src', 'scripts']) {
        const root = join(dir, part)
        if (!existsSync(root)) continue
        for (const file of readdirSync(root, { recursive: true }))
          if (/\.(?:[mc]?[jt]sx?|rs|swift|sh|ps1|cmd)$/.test(file)) files.push(join(root, file))
      }
    }
  }
  for (const file of new Set(files)) {
    const code = readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, '')
    checkContent(file, code)
    assert.doesNotMatch(
      code,
      /@pitter\/orca-client|\b(?:PITTER_ORCA\w*|ORCA_[A-Z_]+)\b|from ['"][^'"]*\/orca\/|orca\.dev\/|orca-archive|orca-source\.mjs/,
      file,
    )
  }
})

import { checkContent, scan } from './check-independent-artifacts.mjs'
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
    'Command::new("orca")',
    'run: orca status',
    'exec orca "$@"',
    'git clone https://github.com/stablyai/orca.git',
    "import client from 'orca'",
    "import 'orca/runtime'",
  ])
    assert.throws(() => checkContent('renamed-helper', source), /Retired component/)
  checkContent('NOTICE.md', 'Orca historical attribution (MIT)')
})

test('experiments cannot rebuild or package the retired terminal host', () => {
  const exclude = ['**/node_modules/**', '**/out/**', '**/target/**', '**/dist/**']
  for (const file of globSync('spikes/**/*.{mjs,cjs,js,ts,rs,sh,ps1,cmd}', { exclude })) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /orca-terminal-host|KRILL_ORCA_CLONE/i, file)
  }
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

test('checks native output even inside a windows-target directory', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pitter-artifacts-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const target = join(root, 'windows-target')
  await mkdir(target)
  await writeFile(join(target, 'helper.exe'), Buffer.from('orca-terminal-host.exe', 'utf16le'))
  await assert.rejects(scan(root), /Retired component/)
})
