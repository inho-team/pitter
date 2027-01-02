import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import baseline from './process-imports.json' with { type: 'json' }
import { audit, importsProcess, ratchet, scan } from './lint-process-imports.mjs'

test('finds every way to load child_process, with either name and either line ending', () => {
  for (const text of [
    "import { spawn } from 'node:child_process'",
    "import { spawn } from 'child_process'",
    "import {\n  type ChildProcess,\n  spawn,\n} from 'node:child_process'",
    "import * as cp from 'node:child_process'",
    "import cp from 'node:child_process'",
    "import 'node:child_process'",
    "export { spawn } from 'node:child_process'",
    "export * from 'node:child_process'",
    "const { spawn } = await import('node:child_process')",
    'const cp = await import(`child_process`)',
    "const { spawn } = require('node:child_process')",
    "import cp = require('child_process')",
    "const cp = createRequire(import.meta.url)('node:child_process')",
    "const cp = process.getBuiltinModule('node:child_process')",
  ]) {
    assert.equal(importsProcess('a.ts', `const a = 1\n${text}\n`), true, text)
    assert.equal(importsProcess('a.ts', `const a = 1\n${text}\n`.replaceAll('\n', '\r\n')), true, text)
  }
  assert.equal(importsProcess('a.cjs', "const { fork } = require('node:child_process')\n"), true)
  assert.equal(importsProcess('a.mjs', "import { fork } from 'node:child_process'\n"), true)
  assert.equal(
    importsProcess('a.tsx', "import { fork } from 'child_process'\nexport const A = () => <p>It's</p>\n"),
    true,
  )
})

test('ignores comments, strings, types and other modules', () => {
  for (const text of [
    "// import { spawn } from 'node:child_process'",
    "/*\n * const cp = require('node:child_process')\n */",
    'const code = "import { spawn } from \'node:child_process\'"',
    "const code = `\nimport { spawn } from 'node:child_process'\n`",
    "log('node:child_process')",
    "import type { ChildProcess } from 'node:child_process'",
    "import { type ChildProcess } from 'node:child_process'",
    "export type { ChildProcess } from 'node:child_process'",
    "let child: import('node:child_process').ChildProcess",
    "import { run } from './child_process.js'",
  ])
    assert.equal(importsProcess('a.ts', text + '\n'), false, text)
})

test('a new file fails with what to do instead, and a stale entry is reported', () => {
  assert.deepEqual(audit(['a.ts'], ['a.ts']), [])
  const added = audit(['a.ts', 'b.ts'], ['a.ts'])
  assert.equal(added.length, 1)
  assert.match(added[0], /^b\.ts: new direct child_process import\. Reuse .* by hand and give the reason/)
  assert.deepEqual(audit([], ['a.ts']), ['a.ts: no longer imports child_process. Run --ratchet.'])
})

test('--ratchet drops removed files and never adds new ones', () => {
  assert.deepEqual(ratchet(['b.ts', 'new.ts'], ['a.ts', 'b.ts']), ['b.ts'])
  assert.equal(audit(['b.ts', 'new.ts'], ratchet(['b.ts', 'new.ts'], ['a.ts', 'b.ts'])).length, 1)
})

test('scan reads runtime sources of apps and packages and skips tests and declarations', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pitter-process-imports-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const text = "import { spawn } from 'node:child_process'\n"
  for (const file of [
    'apps/one/src/deep/run.cjs',
    'apps/one/scripts/build.mjs',
    'apps/one/src/run.test.ts',
    'packages/two/src/index.ts',
    'packages/two/src/test/helper.ts',
    'packages/two/src/types.d.ts',
    'packages/two/test/run.ts',
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), file.endsWith('.cjs') ? "require('node:child_process')\n" : text)
  }
  assert.deepEqual(scan(root), ['apps/one/src/deep/run.cjs', 'packages/two/src/index.ts'])
})

// CI runs this file, so the list is enforced there too.
test('the repository matches its list', () => {
  assert.deepEqual(audit(scan(), baseline), [])
  assert.deepEqual(baseline, [...new Set(baseline)].sort())
})
