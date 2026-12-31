import assert from 'node:assert/strict'
import test from 'node:test'
import { formatArgs, scope } from './ci-paths.mjs'

test('only unguarded documentation can skip all four Linux jobs', () => {
  assert.deepEqual(scope(['docs/setup.md', 'CHANGELOG.md']), { docs: true, rust: false })
  for (const file of [
    'README.md',
    'DESIGN.md',
    'CLAUDE.md',
    'docs/contributing.md',
    'docs/development.md',
    '.github/PULL_REQUEST_TEMPLATE.md',
    'docs/video-production/guide.test.mjs',
    'docs/review-guides.test.mjs',
    'docs/architecture/index.html',
    'packages/cli/src/skills/pitter-video-production.md',
    'apps/web/src/main.ts',
    'pnpm-lock.yaml',
  ])
    assert.deepEqual(scope(['docs/setup.md', file]), { docs: false, rust: false }, file)
})

test('Rust changes and an unknown scope retain the full Linux checks', () => {
  assert.deepEqual(scope([]), { docs: false, rust: true })
  for (const file of [
    'engine/src/lib.rs',
    'spikes/trading-probe/engine/Cargo.toml',
    'packages/video-engine/.cargo/audit.toml',
    '.github/workflows/ci.yml',
  ])
    assert.deepEqual(scope([file]), { docs: false, rust: true }, file)
})

test('format only existing paths unless formatting rules or dependencies changed', () => {
  assert.deepEqual(formatArgs(['old.ts', 'new file.ts'], ['new file.ts']), ['./new file.ts'])
  assert.deepEqual(formatArgs(['old.ts'], []), [])
  assert.deepEqual(formatArgs(['--help']), ['./--help'])
  for (const file of ['.prettierignore', 'apps/web/package.json', 'pnpm-lock.yaml'])
    assert.deepEqual(formatArgs([file], []), ['.'])
})
