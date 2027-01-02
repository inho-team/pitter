import { execFileSync, spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { format, resolveConfig } from 'prettier'

import {
  classifyLimit,
  budgetErrors,
  compareLimits,
  measurements,
  approvedRaise,
  comparisonBase,
} from './lint-limit-rules.mjs'
import { check as checkSourceCounts } from './lint-source-counts.mjs'
import { check as checkVideoEngine } from './lint-video-engine.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const knownPath = join(root, 'scripts/lint-limits.json')
const known = JSON.parse(readFileSync(knownPath, 'utf8'))
const budget = budgetErrors(known)
if (budget.length) throw new Error(budget.join('\n'))
const { ignorePatterns } = JSON.parse(readFileSync(join(root, '.oxlintrc.json'), 'utf8'))

const oxlint = join(dirname(createRequire(import.meta.url).resolve('oxlint/package.json')), 'bin/oxlint')
const args = ['-c', '.oxlintrc.limits.json', '--format=json', ...ignorePatterns.flatMap((p) => ['--ignore-pattern', p])]
const run = spawnSync(process.execPath, [oxlint, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
if (run.error) throw run.error
let report
try {
  report = JSON.parse(run.stdout)
} catch {
  throw new Error(`Could not read the oxlint output: ${run.stderr || run.stdout}`)
}
// If a bad config made it look at no files, do not count that as a pass.
if (!report.number_of_files) throw new Error('oxlint checked no files')

const { values } = parseArgs({
  options: { prune: { type: 'boolean' }, ratchet: { type: 'boolean' }, raise: { type: 'string' } },
})
const actual = measurements(report.diagnostics).map(classifyLimit)
const { errors, left } = compareLimits(known, actual, (key) => values.raise === key)
const update = values.prune || values.ratchet || values.raise
if (left.length && !update)
  errors.push(
    'Remove obsolete exceptions with node scripts/lint-limits.mjs --ratchet:',
    ...left.map((entry) => entry.key),
  )
if (values.raise && !actual.some((entry) => entry.key === values.raise))
  errors.push('Unknown --raise key: ' + values.raise)

// PR에서 상한 파일만 고쳐 검사를 우회하지 못하도록 기준 커밋과 비교한다.
if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
  const { pull_request: pr } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
  const base = JSON.parse(
    execFileSync('git', ['show', comparisonBase(pr, process.env.GITHUB_REF) + ':scripts/lint-limits.json'], {
      cwd: root,
      encoding: 'utf8',
    }),
  )
  const approved = (key) => approvedRaise(pr.body, key)
  if (base.length && base.every((entry) => typeof entry === 'string')) {
    // 처음 상한을 도입할 때 기존 목록과 함수 길이 외의 새 예외를 구분한다.
    const oldKeys = known.filter((entry) => !entry.key.includes(' max-lines-per-function ')).map((entry) => entry.key)
    for (const key of oldKeys) {
      const index = base.indexOf(key)
      if (index === -1) errors.push('New exception: ' + key)
      else base.splice(index, 1)
    }
    if (JSON.stringify(known) !== JSON.stringify(actual))
      errors.push('Initial ceilings must match the current diagnostics.')
  } else errors.push(...compareLimits(base, known, approved).errors)
}
// Oxlint does not read Rust. The video engine keeps its own ceilings and its own --ratchet.
// Environment reads and SQL interpolations have their own ceilings and --ratchet too.
if (!update) errors.push(...checkVideoEngine().errors, ...checkSourceCounts().errors)
if (errors.length) {
  console.error(errors.join('\n'))
  process.exitCode = 1
} else if (update) {
  const contents = await format(JSON.stringify(actual), { ...(await resolveConfig(knownPath)), filepath: knownPath })
  writeFileSync(knownPath, contents)
  console.log(`Recorded ${actual.length} ceilings. Removed ${left.length} exceptions.`)
}
