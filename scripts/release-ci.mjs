import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const required = ['smoke', 'check', 'secrets', 'cargo-audit', 'video-engine', 'windows']

// Only accept the latest push run for this exact commit. PR checks can run on a synthetic merge.
export function requireReleaseCI(sha, read) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Missing release commit')
  const { workflow_runs: runs } = read(`workflows/ci.yml/runs?branch=main&event=push&head_sha=${sha}&per_page=1`)
  const run = runs[0]
  if (
    run?.head_sha !== sha ||
    run.event !== 'push' ||
    run.head_branch !== 'main' ||
    run.status !== 'completed' ||
    run.conclusion !== 'success'
  ) {
    throw new Error(`No successful main push CI for ${sha}. Wait for CI or rerun failed jobs before releasing.`)
  }
  const { jobs } = read(`runs/${run.id}/jobs?filter=latest&per_page=100`)
  for (const name of required) {
    const matches = jobs.filter((job) => job.name === name)
    if (matches.length !== 1 || matches[0].conclusion !== 'success') {
      throw new Error(`CI run ${run.id} requires a successful ${name} job`)
    }
  }
  return run.id
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const id = requireReleaseCI(process.env.GITHUB_SHA, (path) =>
    JSON.parse(
      execFileSync('gh', ['api', `repos/${process.env.GITHUB_REPOSITORY}/actions/${path}`], { encoding: 'utf8' }),
    ),
  )
  console.log(`Verified release commit against CI run ${id}`)
}
