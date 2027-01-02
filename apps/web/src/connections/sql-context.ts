type Token = {
  kind: 'word' | 'identifier' | 'symbol' | 'string' | 'comment'
  text: string
  start: number
  end: number
  open?: boolean
}

export type SqlReference = {
  schema?: string
  name: string
  alias?: string
  after: number
  joined: boolean
}

function blockComment(sql: string, start: number): Pick<Token, 'end' | 'open'> {
  let depth = 1
  let end = start + 2
  while (end < sql.length && depth > 0) {
    if (sql.startsWith('/*', end)) {
      depth++
      end += 2
    } else if (sql.startsWith('*/', end)) {
      depth--
      end += 2
    } else {
      end++
    }
  }
  return { end, open: depth > 0 }
}

function quotedToken(sql: string, start: number, opener: string): Token {
  const quote = opener === '"' ? '"' : "'"
  const escaped = opener.length === 2
  let end = start + opener.length
  while (end < sql.length) {
    if ((escaped && sql[end] === '\\') || sql.startsWith(quote + quote, end)) {
      end += 2
    } else if (sql[end++] === quote) {
      return { kind: quote === '"' ? 'identifier' : 'string', text: sql.slice(start, end), start, end }
    }
  }
  return { kind: quote === '"' ? 'identifier' : 'string', text: sql.slice(start), start, end: sql.length, open: true }
}

function* tokenize(sql: string): Generator<Token> {
  const pattern = /\s+|--[^\r\n]*|\/\*|[eE]?'|"|\$(?:[\p{L}_][\p{L}\p{M}\p{N}_]*)?\$|[\p{L}_][\p{L}\p{M}\p{N}_$]*|./suy
  for (let start = 0; start < sql.length;) {
    pattern.lastIndex = start
    const text = pattern.exec(sql)![0]
    const token = readToken(sql, start, text)
    if (token) yield token
    start = token?.end ?? start + text.length
  }
}

function readToken(sql: string, start: number, text: string): Token | undefined {
  const end = start + text.length
  if (/^\s/.test(text)) return undefined
  if (text.startsWith('--')) return { kind: 'comment', text, start, end, open: true }
  if (text === '/*') return { kind: 'comment', text, start, ...blockComment(sql, start) }
  if (text === '"' || text.endsWith("'")) return quotedToken(sql, start, text)
  if (text.startsWith('$') && text.length > 1) {
    const close = sql.indexOf(text, end)
    return { kind: 'string', text, start, end: close < 0 ? sql.length : close + text.length, open: close < 0 }
  }
  return { kind: /^[\p{L}_]/u.test(text) ? 'word' : 'symbol', text, start, end }
}

function keyword(token: Token | undefined) {
  return token?.kind === 'word' ? token.text.toLowerCase() : undefined
}

function symbol(token: Token | undefined, text: string) {
  return token?.kind === 'symbol' && token.text === text
}

function isIdentifier(token: Token | undefined): token is Token {
  return token?.kind === 'word' || token?.kind === 'identifier'
}

function decodeQuoted(text: string) {
  return text.slice(1).replaceAll('""', '"')
}

function identifier(token: Token | undefined) {
  if (token?.kind === 'identifier' && !token.open) return decodeQuoted(token.text.slice(0, -1))
  return keyword(token)
}

const aliasStops = new Set(
  'as cross except fetch for from full group having inner intersect join lateral left limit natural offset on only order outer returning right select tablesample union using where window with'.split(
    ' ',
  ),
)

function readReference(tokens: Token[], start: number, joined: boolean): SqlReference | undefined {
  const first = identifier(tokens[start])
  if (!first || aliasStops.has(keyword(tokens[start]) ?? '')) return undefined
  const qualified = symbol(tokens[start + 1], '.')
  const name = qualified ? identifier(tokens[start + 2]) : first
  const end = start + (qualified ? 3 : 1)
  if (!name || symbol(tokens[end], '(')) return undefined

  const aliasStart = keyword(tokens[end]) === 'as' ? end + 1 : end
  const alias = aliasStops.has(keyword(tokens[aliasStart]) ?? '') ? undefined : identifier(tokens[aliasStart])
  return { schema: qualified ? first : undefined, name, alias, after: alias ? aliasStart + 1 : end, joined }
}

function referencesIn(tokens: Token[]) {
  const references: SqlReference[] = []
  let depth = 0
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]
    if (symbol(token, '(')) depth++
    if (symbol(token, ')')) depth = Math.max(0, depth - 1)
    if (depth > 0) continue
    const word = keyword(token)
    if (word !== 'join' && (word !== 'from' || keyword(tokens[index - 1]) === 'distinct')) continue
    const relation = readReference(tokens, index + 1, word === 'join')
    if (relation) references.push(relation)
  }
  return references
}

function qualifiersBefore(tokens: Token[]) {
  const parts: string[] = []
  for (let index = tokens.length; symbol(tokens[index - 1], '.'); index -= 2) {
    const part = identifier(tokens[index - 2])
    if (!part) break
    parts.push(part)
  }
  return parts.reverse()
}

function statementAt(sql: string, caret: number) {
  let statement: Token[] = []
  for (const token of tokenize(sql)) {
    if (symbol(token, ';')) {
      if (token.start >= caret) break
      statement = []
    } else if (token.kind === 'comment' || token.kind === 'string') {
      if (token.start < caret && (caret < token.end || (token.open && caret === token.end))) return undefined
      if (token.kind === 'string') statement.push(token)
    } else {
      statement.push(token)
    }
  }
  return statement
}

export function readSqlContext(sql: string, caret: number) {
  const statement = statementAt(sql, caret)
  if (!statement) return undefined
  const part = statement.find((token) => isIdentifier(token) && token.start <= caret && caret <= token.end)
  const start = part?.start ?? caret
  const end = part?.end ?? caret
  const quoted = part?.kind === 'identifier'
  const fragment = sql.slice(start, caret)
  const prefix = quoted ? decodeQuoted(caret === end && !part?.open ? fragment.slice(0, -1) : fragment) : fragment
  const before = statement.filter((token) => token.end <= start)
  const qualifiers = qualifiersBefore(before)
  const prior = keyword(before[before.length - 1 - qualifiers.length * 2])
  const references = referencesIn(statement)
  const join = prior === 'on' ? references.findIndex((ref) => ref.joined && ref.after === before.length - 1) : -1
  return { start, end, quoted, prefix, qualifiers, references, join, relation: prior === 'from' || prior === 'join' }
}
