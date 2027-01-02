import * as z from 'zod'

export const SqlRisk = z.strictObject({
  level: z.enum(['low', 'moderate', 'high']),
  missingWhere: z.boolean(),
})
export type SqlRisk = z.infer<typeof SqlRisk>

function afterComment(sql: string, start: number) {
  let depth = 1
  for (let i = start; i < sql.length - 1; i++) {
    if (sql.startsWith('/*', i)) {
      depth++
      i++
    } else if (sql.startsWith('*/', i)) {
      if (--depth === 0) return i + 2
      i++
    }
  }
  return sql.length
}

// Only top-level keywords count. A filter in a nested SELECT does not limit an UPDATE.
function keywords(sql: string) {
  const tokens = /--[^\r\n]*|\/\*|'[^']*'|"[^"]*"|\$(?:[\p{L}_][\p{L}_0-9]*)?\$|[\p{L}_][\p{L}_0-9$]*|[()]/gu
  const words: string[] = []
  let depth = 0
  for (let match = tokens.exec(sql); match; match = tokens.exec(sql)) {
    const token = match[0]
    if (token === '/*') tokens.lastIndex = afterComment(sql, tokens.lastIndex)
    else if (token.startsWith('$')) {
      const end = sql.indexOf(token, tokens.lastIndex)
      tokens.lastIndex = end < 0 ? sql.length : end + token.length
    } else if (token === '(') depth++
    else if (token === ')') depth--
    else if (!depth && /^[a-z]/i.test(token)) words.push(token.toUpperCase())
  }
  return words
}

// Advisory only. Admission and transaction mode remain server decisions.
export function classifySqlRisk(sql: string): SqlRisk {
  const words = keywords(sql)
  const [verb, object] = words
  if (verb === 'TRUNCATE' || (verb === 'DROP' && ['TABLE', 'DATABASE', 'SCHEMA'].includes(object ?? '')))
    return { level: 'high', missingWhere: false }
  const rows = verb === 'UPDATE' || verb === 'DELETE'
  const moderate =
    rows || verb === 'MERGE' || (verb === 'ALTER' && object === 'TABLE') || (verb === 'DROP' && object === 'INDEX')
  return { level: moderate ? 'moderate' : 'low', missingWhere: rows && !words.includes('WHERE') }
}
