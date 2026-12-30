import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const required = ['smoke', 'check', 'mac', 'secrets', 'cargo-audit', 'video-engine', 'windows']

// Only full runs on main include macOS and Windows. PR checks can run on a synthetic merge.
const full = ['schedule', 'workflow_dispatch']

export function requireReleaseCI(sha, read) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Missing release commit')
  const { workflow_runs: runs } = read(`workflows/ci.yml/runs?branch=main&head_sha=${sha}&per_page=100`)
  const run = runs.find((candidate) => full.includes(candidate.event))
  if (
    run?.head_sha !== sha ||
    run.head_branch !== 'main' ||
    run.status !== 'completed' ||
    run.conclusion !== 'success'
  ) {
    throw new Error(
      `No successful full CI on main for ${sha}. Run gh workflow run ci.yml --ref main and wait for it before releasing.`,
    )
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
