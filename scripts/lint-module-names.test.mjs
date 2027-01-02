import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

test('module names and imports stay within the documented pairs and exact historical exceptions', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'module-names-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const put = (name, text) => {
    const path = join(root, 'packages', name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  const run = () =>
    spawnSync(process.execPath, [join(import.meta.dirname, 'lint-module-names.mjs')], { cwd: root, encoding: 'utf8' })
  const legacy = "import {createConnectionFile} from '../../server/src/cli/connection-file.js'"
  put('cli/src/install.ts', legacy)
  put('cli/test/install-connection.test.ts', legacy)
  put(
    'connections/package.json',
    JSON.stringify({
      name: '@pitter/connections',
      exports: { '.': './src/index.ts', './ssh': './src/ssh.ts', './hidden': null },
    }),
  )
  put(
    'server/src/connections/session.ts',
    `
    import type {Key} from '@pitter/connections'
    const ssh = import('@pitter/connections/ssh')
    // import '@pitter/server'
  `,
  )
  put('other/src/helper.ts', "import '@pitter/server-tools'")
  const clean = run()
  assert.equal(clean.status, 0, clean.stderr)

  put('new-pair/package.json', '{"name":"@pitter/new-pair"}')
  put('server/src/new-pair/session.ts', '')
  put('cli/src/install.ts', '')
  put('cli/src/other.ts', legacy)
  put('other/test/a.ts', "export type {Thing} from '@pitter/server'")
  put('other/src/nested/b.ts', "type Thing = import('@pitter/server/private').Thing")
  put('other/script.cjs', "require('../server/src/index.js')")
  put(
    'server/src/connections/deep.ts',
    `
    import('@pitter/connections/internal')
    import('@pitter/connections/hidden')
    export * from '../../../connections/src/ssh.js'
  `,
  )
  const bad = run()
  assert.equal(bad.status, 1)
  for (const part of [
    'pair: new-pair',
    'obsolete server import exception: packages/cli/src/install.ts',
    'cli/src/other.ts ->',
    'other/test/a.ts ->',
    'other/src/nested/b.ts ->',
    'other/script.cjs ->',
    'deep.ts -> @pitter/connections/internal',
    'deep.ts -> @pitter/connections/hidden',
    'deep.ts -> ../../../connections/src/ssh.js',
  ]) {
    assert.ok(bad.stderr.includes(part), bad.stderr)
  }
})
