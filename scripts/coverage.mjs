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
const floors = { 'packages/scene': 30, 'packages/protocol': 75, 'apps/mobile': 25 }
for (const [dir, minimum] of Object.entries(floors)) {
  execFileSync(
    'pnpm',
    [
      'exec',
      'vitest',
      'run',
      '--dir',
      'test',
      '--coverage',
      '--coverage.include=src/**/*.{ts,tsx}',
      ...(dir === 'apps/mobile' ? ['--coverage.include=app/**/*.{ts,tsx}'] : []),
      '--coverage.reporter=text-summary',
      '--coverage.reporter=json-summary',
    ],
    { cwd: dir, stdio: 'inherit' },
  )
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
