import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { commit } from './orca-source.mjs'
import { summary, verifyTarget } from './conformance-ci.mjs'

test('only a single approved pairing on the pinned test image is accepted', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'conformance-test-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const pairing = { macbook: { deviceId: 'test' } }
  const save = (value) => writeFileSync(join(home, 'conformance-hosts.json'), JSON.stringify(value))
  const check = () => verifyTarget(home, 'test', 'macbook')
  writeFileSync(join(home, 'orca-commit'), commit)
  assert.throws(check, /Pair/)
  save(pairing)
  check()
  assert.throws(() => verifyTarget(home, '', 'macbook'), /Configure/)
  assert.throws(() => verifyTarget(home, 'other', 'macbook'), /approved/)
  save({ ...pairing, other: {} })
  assert.throws(check, /approved/)
  writeFileSync(join(home, 'orca-commit'), 'stale')
  assert.throws(check, /pinned/)
})

test('the public report omits paths, device data and failure messages', () => {
  const report = summary({
    testResults: [
      {
        name: '/private/conformance/example.test.ts',
        status: 'failed',
        assertionResults: [
          { status: 'failed', failureMessages: ['private'] },
          { status: 'passed' },
          { status: 'pending' },
        ],
      },
    ],
  })
  assert.match(report, /example.test.ts.*1 passed, 1 failed, 1 skipped/)
  assert.doesNotMatch(report, /private/)
  assert.throws(() => summary({ testResults: [] }), /No conformance files/)
  assert.throws(() => summary({ testResults: [{ name: 'unexpected' }] }), /Unexpected/)
})
