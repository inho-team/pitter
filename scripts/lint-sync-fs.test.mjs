import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { audit, countSyncCalls, scan } from './lint-sync-fs.mjs'

test('counts calls bound to synchronous fs functions, whichever module they come from', () => {
  assert.equal(countSyncCalls("import { readFileSync } from 'node:fs'\nreadFileSync(a)\nreadFileSync(b)\n"), 2)
  assert.equal(countSyncCalls("import { rmSync } from '../diagnostics/sync-fs.js'\nrmSync(dir)\n"), 1)
  assert.equal(countSyncCalls("import { readFileSync as read } from 'node:fs'\nread(a)\n"), 1)
  assert.equal(countSyncCalls("import * as fs from 'node:fs'\nfs.statSync(a)\nfs.promises.stat(b)\n"), 1)
})

test('ignores the asynchronous API and names the code defines itself', () => {
  assert.equal(countSyncCalls("import { readFile } from 'node:fs/promises'\nawait readFile(a)\n"), 0)
  assert.equal(countSyncCalls("import * as fsp from 'node:fs/promises'\nawait fsp.readFile(a)\n"), 0)
  assert.equal(countSyncCalls('function drainSync() {}\ndrainSync()\n'), 0)
})

test('a file may shrink but never grow, and a new file needs the asynchronous API', () => {
  assert.deepEqual(audit({ 'a.ts': 3 }, { 'a.ts': 3 }), [])
  assert.equal(audit({ 'a.ts': 4 }, { 'a.ts': 3 }).length, 1)
  assert.equal(audit({ 'b.ts': 1 }, { 'a.ts': 3 }).length, 2)
  assert.match(audit({ 'b.ts': 1 }, {})[0], /new synchronous fs calls/)
  assert.match(audit({ 'a.ts': 1 }, { 'a.ts': 3 })[0], /Run --ratchet/)
})

test('scan reports counts per file and skips declarations', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pitter-sync-fs-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'projects'))
  writeFileSync(join(root, 'projects', 'files.ts'), "import { rmSync } from 'node:fs'\nrmSync(a)\nrmSync(b)\n")
  writeFileSync(join(root, 'clean.ts'), "import { rm } from 'node:fs/promises'\nawait rm(a)\n")
  writeFileSync(join(root, 'types.d.ts'), "import { rmSync } from 'node:fs'\nrmSync(a)\n")
  assert.deepEqual(scan(root), { 'projects/files.ts': 2 })
})
