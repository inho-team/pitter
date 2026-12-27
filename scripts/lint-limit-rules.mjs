// 같은 이름의 익명 함수는 파일 내 등장 순서로 구분한다.
export function measurements(diagnostics) {
  return diagnostics
    .map((d) => {
      const file = d.filename.replaceAll('\\', '/')
      const complexity = /^(.*) has a complexity of (\d+)/.exec(d.message)
      const length = /^(.*) has too many lines \((\d+)\)/.exec(d.message)
      let rule, value
      if (d.code === 'eslint(complexity)' && complexity) {
        rule = 'complexity ' + complexity[1]
        value = complexity[2]
      } else if (d.code === 'eslint(max-lines)' && length) {
        rule = 'max-lines'
        value = length[2]
      } else if (d.code === 'eslint(max-lines-per-function)' && length) {
        rule = 'max-lines-per-function ' + length[1]
        value = length[2]
      } else throw new Error(`Unknown oxlint result: ${d.code} ${d.message}`)
      return { key: file + ' ' + rule, ceiling: Number(value), offset: d.labels[0]?.span.offset ?? 0 }
    })
    .sort((a, b) => (a.key === b.key ? a.offset - b.offset : a.key < b.key ? -1 : 1))
    .map(({ key, ceiling }) => ({ key, ceiling }))
}

export function compareLimits(known, actual, approved = () => false) {
  let raises = 0
  const left = [...known]
  const errors = []
  for (const { key, ceiling } of actual) {
    if (typeof key !== 'string' || !Number.isSafeInteger(ceiling) || ceiling < 1)
      throw new Error('Invalid lint limit: ' + JSON.stringify({ key, ceiling }))
    const i = left.findIndex((entry) => entry.key === key)
    if (i === -1) {
      errors.push(`${key}: new violation (${ceiling})`)
      continue
    }
    const [previous] = left.splice(i, 1)
    if (!Number.isSafeInteger(previous.ceiling) || previous.ceiling < 1) throw new Error('Invalid ceiling for ' + key)
    if (ceiling > previous.ceiling) {
      if (approved(key)) {
        raises++
        continue
      }
      errors.push(`${key}: ceiling ${previous.ceiling} → ${ceiling} (+${ceiling - previous.ceiling})`)
    }
  }
  if (raises > left.length) errors.push('Remove at least one other exception for each approved raise.')
  return { errors, left }
}

export function approvedRaise(body, key) {
  const prefix = '--raise ' + key + ': '
  return (body ?? '').split(/\r?\n/).some((line) => line.startsWith(prefix) && line.slice(prefix.length).trim())
}

// The event base SHA can lag behind the tested merge when other PRs land.
export function comparisonBase(pr, ref) {
  return ref === `refs/pull/${pr.number}/merge` ? 'HEAD^1' : pr.base.sha
}

// Count entries, including anonymous functions sharing the same diagnostic key.
export function classifyLimit({ key, ceiling }) {
  const file = key.split(' ')[0]
  if (/(^|\/)(test|e2e)\//.test(file)) return { key, ceiling, kind: 'test' }
  if (/(^|\/)scripts\//.test(file)) return { key, ceiling, kind: 'script' }
  return { key, ceiling }
}

export function budgetErrors(entries) {
  const errors = []
  let production = 0
  for (const entry of entries) {
    const { kind } = classifyLimit(entry)
    if (kind !== entry.kind) errors.push('Incorrect limit kind for ' + entry.key)
    if (!kind) production++
  }
  const infrastructure = entries.length - production
  if (production > 171) errors.push('Production exception budget exceeded: ' + production + ' > 171')
  if (infrastructure > 26) errors.push('Test and script exception budget exceeded: ' + infrastructure + ' > 26')
  return errors
}
