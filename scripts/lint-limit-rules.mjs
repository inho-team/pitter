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
    if (ceiling > previous.ceiling && !approved(key)) {
      errors.push(`${key}: ceiling ${previous.ceiling} → ${ceiling} (+${ceiling - previous.ceiling})`)
    }
  }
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
