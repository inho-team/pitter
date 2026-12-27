import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, readdirSync } from 'node:fs'

function countLines(dir) {
  return readdirSync(dir, { recursive: true })
    .filter((name) => /\.[jt]sx?$/.test(name))
    .reduce((sum, name) => {
      const text = readFileSync(dir + '/' + name, 'utf8')
      return sum + (text.match(/\n/g)?.length ?? 0) + Number(text.length > 0 && !text.endsWith('\n'))
    }, 0)
}

const report = [
  '## Test coverage',
  '| Area | Lines | Branches | Functions | Statements | Test LOC share |',
  '|---|---:|---:|---:|---:|---:|',
]
const floors = {
  'packages/protocol': 89,
  'packages/server': 93,
  'packages/daemon': 91,
  'packages/cli': 93,
  'packages/browser': 89,
  'packages/scene': 31,
  'apps/mobile': 55,
  'apps/desktop': 31,
  'apps/web': 60,
}

// CI already ran the suites with PITTER_COVERAGE=1. Standalone runs use package
// test scripts so that the desktop build and Electron setup still run first.
if (!process.argv.includes('--report-only')) {
  execFileSync(
    'pnpm',
    ['-r', '--workspace-concurrency=2', ...Object.keys(floors).map((dir) => '--filter=./' + dir), 'test'],
    {
      stdio: 'inherit',
      env: { ...process.env, PITTER_COVERAGE: '1', VITEST_MAX_WORKERS: process.env.VITEST_MAX_WORKERS || '2' },
    },
  )
}
for (const [dir, minimum] of Object.entries(floors)) {
  const { total } = JSON.parse(readFileSync(dir + '/coverage/coverage-summary.json', 'utf8'))
  if (!Number.isFinite(total.lines.pct) || total.lines.pct < minimum) {
    console.error(dir + ' line coverage is below ' + minimum + '%')
    process.exitCode = 1
  }
  const data = ['lines', 'branches', 'functions', 'statements'].map((k) => total[k].pct + '%')
  const tests = countLines(dir + '/test')
  const source = countLines(dir + '/src') + (dir === 'apps/mobile' ? countLines(dir + '/app') : 0)
  data.push(((100 * tests) / (source + tests)).toFixed(2) + '%')
  report.push('| ' + dir + ' | ' + data.join(' | ') + ' |')
}
console.log(report.join('\n'))
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report.join('\n') + '\n')
