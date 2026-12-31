import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { requireReleaseCI } from './release-ci.mjs'

const sha = 'a'.repeat(40)
const success = {
  id: 123,
  head_branch: 'main',
  head_sha: sha,
  event: 'workflow_dispatch',
  status: 'completed',
  conclusion: 'success',
}
const names = ['smoke', 'check', 'mac', 'secrets', 'cargo-audit', 'video-engine', 'windows']
const jobs = names.map((name) => ({ name, conclusion: 'success' }))

test('only a green full run on the exact release commit qualifies', () => {
  const paths = []
  assert.equal(
    requireReleaseCI(sha, (path) => {
      paths.push(path)
      return { workflow_runs: [success], jobs }
    }),
    123,
  )
  assert.deepEqual(paths, [
    `workflows/ci.yml/runs?branch=main&head_sha=${sha}&per_page=100`,
    'runs/123/jobs?filter=latest&per_page=100',
  ])
  for (const change of [
    { head_sha: 'b'.repeat(40) },
    { head_branch: 'fork' },
    { status: 'in_progress' },
    { conclusion: 'failure' },
  ]) {
    assert.throws(
      () => requireReleaseCI(sha, () => ({ workflow_runs: [{ ...success, ...change }, success], jobs })),
      /No successful/,
    )
  }
  for (const event of ['push', 'pull_request']) {
    assert.throws(
      () => requireReleaseCI(sha, () => ({ workflow_runs: [{ ...success, event }], jobs })),
      /No successful/,
    )
  }
  assert.equal(
    requireReleaseCI(sha, () => ({ workflow_runs: [{ ...success, event: 'schedule' }], jobs })),
    123,
  )
  const push = { ...success, id: 456, event: 'push' }
  assert.equal(
    requireReleaseCI(sha, () => ({ workflow_runs: [push, success], jobs })),
    123,
  )
  assert.throws(() => requireReleaseCI(sha, () => ({ workflow_runs: [] })), /No successful/)
  assert.throws(
    () =>
      requireReleaseCI(sha, () => {
        throw new Error('API unavailable')
      }),
    /API unavailable/,
  )
})

test('successful runs with missing, skipped or duplicate required jobs cannot ship', () => {
  for (const name of names) {
    const rest = jobs.filter((job) => job.name !== name)
    const duplicate = [...jobs, { name, conclusion: 'success' }]
    for (const incomplete of [rest, [...rest, { name, conclusion: 'skipped' }], duplicate]) {
      assert.throws(
        () => requireReleaseCI(sha, () => ({ workflow_runs: [success], jobs: incomplete })),
        new RegExp(name),
      )
    }
  }
})

test('only PR and main push runs supersede earlier runs on the same ref', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
  const replaceable = "github.event_name == 'pull_request' || github.event_name == 'push'"
  assert.ok(ci.includes(`group: ci-\${{ github.event_name }}-\${{ (${replaceable}) && github.ref || github.run_id }}`))
  assert.ok(ci.includes(`cancel-in-progress: \${{ ${replaceable} }}`))
})

test('mobile releases still require a successful main push on the exact commit', () => {
  const mobile = readFileSync(new URL('../.github/workflows/mobile-update.yml', import.meta.url), 'utf8')
  assert.match(mobile, /ci\.yml\/runs\?branch=main&event=push&head_sha=\$GITHUB_SHA&/)
  assert.ok(mobile.includes('[[ "$ci" == success ]] ||'))
})
