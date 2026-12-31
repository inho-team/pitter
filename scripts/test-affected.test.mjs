import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { plan } from './test-affected.mjs'

test('trading checks do not require a separate experimental workspace', () => {
  const probe = 'spikes/trading-probe/engine/src/main.rs'
  assert.deepEqual(plan([probe]), [])
  assert.deepEqual(plan([probe, 'engine/Cargo.toml']), [['pnpm', 'check:engine']])
  const check = readFileSync(new URL('../engine/ops/check.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(check, /\bspikes\b/)
})

test('isolates leaf packages and skips documentation', () => {
  assert.deepEqual(plan(['docs/setup.md', 'README.md']), [])
  assert.deepEqual(plan(['apps/mobile/src/ui/view.tsx']), [['pnpm', '--filter', '@pitter/mobile', 'test']])
})

test('includes transitive consumers and the desktop web build', () => {
  const [args] = plan(['packages/recovery/src/index.ts'])
  for (const name of ['web', 'desktop', 'mobile']) assert.ok(args.includes('@pitter/' + name))
  assert.ok(!args.includes('@pitter/cli'))
  assert.deepEqual(plan(['apps/web/test/foo.test.ts']), [['pnpm', '--filter', '@pitter/web', 'test']])
})

test('covers tests that import another app directly', () => {
  const commands = plan(['apps/mobile/src/state/push.ts'])
  assert.ok(commands.some((args) => args.includes('test/voice-approval.test.mjs')))
})

test('falls back on shared configuration and keeps engine checks independent', () => {
  assert.deepEqual(plan(['pnpm-lock.yaml']), [['pnpm', '-r', 'test']])
  assert.deepEqual(plan(['engine/src/lib.rs']), [['pnpm', 'check:engine']])
  assert.deepEqual(plan(['packages/removed/package.json']), [['pnpm', '-r', 'test']])
})

test('keeps embedded Markdown and shared fixtures in scope', () => {
  assert.ok(plan(['packages/cli/src/skills/pitter-team.md']).flat().includes('@pitter/cli'))
  assert.ok(plan(['packages/server/test/fake-orca.ts']).flat().includes('@pitter/desktop'))
})

test('separates native suites from workspace tests', () => {
  assert.deepEqual(
    plan(['packages/video-engine/src/main.rs', 'packages/screen-mac/Package.swift']).map(([bin]) => bin),
    ['cargo', 'swift'],
  )
})

test('staged selection includes both sides of a move and excludes untracked and unstaged files', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'affected-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
  const run = (bin, ...args) => execFileSync(bin, args, { cwd, env, encoding: 'utf8' }).trim()
  run('git', 'init', '-q')
  mkdirSync(join(cwd, 'packages'))
  for (const name of ['one', 'two', 'three', 'four']) {
    mkdirSync(join(cwd, 'apps', name), { recursive: true })
    writeFileSync(join(cwd, 'apps', name, 'package.json'), JSON.stringify({ name, scripts: { test: 'vitest' } }))
  }
  writeFileSync(join(cwd, 'apps/one/old name.ts'), 'before')
  writeFileSync(join(cwd, 'apps/three/foo.ts'), 'original')
  run('git', 'add', '.')
  run(
    'git',
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.invalid',
    'commit',
    '--no-gpg-sign',
    '-qm',
    'fixture',
  )
  renameSync(join(cwd, 'apps/one/old name.ts'), join(cwd, 'apps/two/new name.ts'))
  run('git', 'add', '-A')
  writeFileSync(join(cwd, 'apps/three/foo.ts'), 'edited')
  writeFileSync(join(cwd, 'apps/four/new.ts'), 'untracked')
  const preview = (...args) => run(process.execPath, resolve('scripts/test-affected.mjs'), '--dry-run', ...args)
  assert.equal(preview('--staged'), 'pnpm --filter one --filter two test')
  assert.equal(preview(), 'pnpm --filter four --filter one --filter three --filter two test')
})
