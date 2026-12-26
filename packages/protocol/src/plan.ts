export type PlanStep = {
  id: number
  title: string
  criteria: string
  depends: number[]
  line: number
  done: boolean
}
export type Plan = { title: string; goal: string; scope: string[]; user: string; checks: string[]; steps: PlanStep[] }

export function inPlanScope(scope: string[], path: string) {
  return (
    !path.includes('\\') &&
    !path.startsWith('/') &&
    !path.split('/').some((x) => !x || x === '.' || x === '..') &&
    scope.some((s) => (s.endsWith('/') ? path.startsWith(s) : path === s))
  )
}

function ordered(steps: PlanStep[]) {
  const pending = new Map(steps.map((s) => [s.id, s]))
  if (!steps.length || pending.size !== steps.length) throw new Error('Missing or duplicate TODOs.')
  const result: PlanStep[] = []
  while (pending.size) {
    const next = steps.find((s) => pending.has(s.id) && s.depends.every((d) => result.some((r) => r.id === d)))
    if (!next) throw new Error('Missing or circular dependency.')
    if (next.done && next.depends.some((id) => !result.find((s) => s.id === id)?.done))
      throw new Error('Incomplete dependency.')
    result.push(next)
    pending.delete(next.id)
  }
  return result
}

function references(content: string, scope: string[]) {
  for (const match of content.matchAll(/(?:^|[\s`(,])([.\w@/-]+)/g)) {
    const token = match[1]!
    let end = token.length
    while (end && token[end - 1] === '/') end--
    const path = token.includes('/') ? token.slice(0, end) : /^[\w-]+\.[a-zA-Z]\w*/.exec(token)?.[0]
    if (path && (path.includes('/') || !token.includes('/')) && !inPlanScope(scope, path)) {
      throw new Error('Outside scope: ' + path)
    }
  }
}

function stepOf(lines: string[], line: number, scope: string[]): PlanStep {
  const m = /^- \[([ xX])\] ([1-9]\d*)\.\s/.exec(lines[line]!)
  if (!m || !Number.isSafeInteger(Number(m[2]))) throw new Error('Invalid TODO at line ' + (line + 1))
  const depends: number[] = []
  const parts = [lines[line]!.slice(m[0].length).trimStart()]
  for (let i = line + 1; i < lines.length && /^\s/.test(lines[i]!); i++) parts.push(lines[i]!.trim())
  const content = parts.join('\n').replace(/\((?:depends(?: on)?|의존)\s*:([^()]*)\)/gi, (_, ids: string) => {
    for (const value of ids.split(',')) {
      const id = value.trim()
      if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id))) throw new Error('Invalid dependency.')
      depends.push(Number(id))
    }
    return ''
  })
  const [title, ...rest] = content.split(/[^\S\n][—–-][^\S\n]|\n/)
  const criteria = rest.join('\n').trim()
  if (!title?.trim() || !criteria || /\((?:depends|의존)/i.test(content))
    throw new Error('Missing criteria or invalid dependency at line ' + (line + 1))
  references(content, scope)
  return { id: Number(m[2]), title: title.trim(), criteria, depends, line, done: m[1] !== ' ' }
}

export function parsePlan(source: string): Plan {
  const lines = source.split(/\r?\n/)
  const title = /^# (.+)/.exec(lines[0]!)?.[1]?.trim()
  const at = lines.findIndex((l) => /^## TODOs\s*$/i.test(l))
  if (!title || at < 1) throw new Error('A title and ## TODOs are required.')
  const field = (key: string) => {
    const re = new RegExp('^- (?:' + key + '): (.+)$', 'i')
    const found = lines.slice(1, at).filter((l) => re.test(l))
    const value = found[0]?.match(re)?.[1]?.trim()
    if (!value || found.length !== 1) throw new Error('Expected one ' + key + ' field.')
    return value
  }
  const scope = field('Scope|범위')
    .split(';')[0]!
    .split(',')
    .map((s) => s.trim().replace(/^`|`$/g, ''))
  if (
    scope.some((s) => !inPlanScope([s], s.endsWith('/') ? s + 'file' : s) || s.includes(':') || s.startsWith('.git/'))
  )
    throw new Error('Invalid scope.')
  const check = field('Checks?|검사 명령')
  const checks = Array.from(check.matchAll(/`([^`]+)`/g), (m) => m[1]!.trim())
  if (!checks.length || checks.some((c) => !c) || check.replace(/`[^`]+`/g, '').replace(/[,;\s]/g, ''))
    throw new Error('Use backticks around each check.')
  const steps: PlanStep[] = []
  for (let i = at + 1; i < lines.length; i++) {
    if (!lines[i]!.trim() || /^\s/.test(lines[i]!)) continue
    steps.push(stepOf(lines, i, scope))
  }
  return { title, goal: field('Goal|목표'), scope, user: field('User|사용자가 정한 것'), checks, steps: ordered(steps) }
}
