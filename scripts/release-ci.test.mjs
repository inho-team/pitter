import assert from 'node:assert/strict'
import test from 'node:test'
import { requireReleaseCI } from './release-ci.mjs'

const sha = 'a'.repeat(40)
const success = {
  id: 123,
  head_branch: 'main',
  head_sha: sha,
  event: 'push',
  status: 'completed',
  conclusion: 'success',
}
const names = ['smoke', 'check', 'secrets', 'cargo-audit', 'video-engine', 'windows']
const jobs = names.map((name) => ({ name, conclusion: 'success' }))

test('only a green main push on the exact release commit qualifies', () => {
  const paths = []
  assert.equal(
    requireReleaseCI(sha, (path) => {
      paths.push(path)
      return { workflow_runs: [success], jobs }
    }),
    123,
  )
  assert.deepEqual(paths, [
    `workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`,
    'runs/123/jobs?filter=latest&per_page=100',
  ])
  for (const change of [
    { head_sha: 'b'.repeat(40) },
    { head_branch: 'fork' },
    { event: 'pull_request' },
    { status: 'in_progress' },
    { conclusion: 'failure' },
  ]) {
    assert.throws(
      () => requireReleaseCI(sha, () => ({ workflow_runs: [{ ...success, ...change }, success], jobs })),
      /No successful/,
    )
  }
  assert.throws(() => requireReleaseCI(sha, () => ({ workflow_runs: [] })), /No successful/)
  assert.throws(
    () =>
      requireReleaseCI(sha, () => {
        throw new Error('API unavailable')
      }),
    /API unavailable/,
  )
})

test('successful runs with missing or skipped required jobs cannot ship', () => {
  for (const name of names) {
    const rest = jobs.filter((job) => job.name !== name)
    for (const incomplete of [rest, [...rest, { name, conclusion: 'skipped' }]]) {
      assert.throws(
        () => requireReleaseCI(sha, () => ({ workflow_runs: [success], jobs: incomplete })),
        new RegExp(name),
      )
    }
  }
})
