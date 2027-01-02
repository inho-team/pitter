import type { DbConnectionSecrets } from '@pitter/protocol'

const mask = '********'

// Include adapter-declared fields even when their names don't match a common alias.
export function secretField(name: string, declared = false) {
  return (
    declared ||
    /(?:password|passwd|pwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)$/i.test(name)
  )
}

function authority(value: string) {
  const at = value.lastIndexOf('@')
  const colon = value.indexOf(':', value.indexOf('//') + 2)
  return colon >= 0 && colon < at ? value.slice(0, colon + 1) + mask + value.slice(at) : value
}

// Consume escaped characters, doubled SQL quotes and unterminated values. An
// incomplete quoted string is sensitive through the end of the input.
function valueEnd(text: string, start: number) {
  // A driver may escape the enclosing quotes themselves. With no reliable
  // terminator, suppress the remainder instead of guessing at whitespace.
  if (text[start] === '\\' && (text[start + 1] === '"' || text[start + 1] === "'")) return text.length
  const dollar = /^\$(?:[a-z_]\w*)?\$/i.exec(text.slice(start))?.[0]
  if (dollar) {
    const end = text.indexOf(dollar, start + dollar.length)
    return end < 0 ? text.length : end + dollar.length
  }
  const first = text[start]
  const quote = first === '{' ? '}' : first === "'" || first === '"' ? first : undefined
  let i = start + (quote ? 1 : 0)
  while (i < text.length) {
    const ch = text[i]!
    if (ch === '\\') {
      i += 2
      continue
    }
    if (!quote && /[\s;&,)]/.test(ch)) break
    if (ch === quote) {
      if (text[i + 1] === quote) {
        i += 2
        continue
      }
      i++
      if (i < text.length && !/[\s;&,)]/.test(text[i]!)) return text.length
      break
    }
    i++
  }
  return i
}

export function redactConnStr(input: string) {
  const text = input.replace(/:\/\/[^\s/?#]*/g, authority)
  const keys = /[\w.-]+/g
  const separator = /(?:\\?['"])?(?:\s*(?:=|:)\s*|\s+(?:to\s+)?)(?:[eE](?='))?/iy
  let result = '',
    from = 0
  for (let match = keys.exec(text); match; match = keys.exec(text)) {
    if (!secretField(match[0])) continue
    separator.lastIndex = keys.lastIndex
    if (!separator.test(text)) continue
    const start = separator.lastIndex
    const end = valueEnd(text, start)
    result += text.slice(from, start) + mask
    // Do not expose the tail of a concatenated SQL literal.
    if (/^\s*(?:\|\||['"]|\/\*|--)/.test(text.slice(end))) return result
    from = end
    keys.lastIndex = end
  }
  return result + text.slice(from)
}

export function redactSql(sql: string) {
  // Provider-specific secret definitions may use arbitrary option names.
  const safe = sql
    .replace(/(\bcreate\s+(?:or\s+replace\s+)?(?:(?:temporary|persistent)\s+)?secret\b)[\s\S]*/i, '$1 ' + mask)
    .replace(/(\bidentified\s+by\b)[\s\S]*/i, '$1 ' + mask)
  return redactConnStr(safe)
}

/** For internal diagnostics only. API responses never include driver text. */
export function redactError(error: unknown, secrets: DbConnectionSecrets = {}) {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  const known = Object.values(secrets)
    .filter((v): v is string => !!v && v.length >= 4)
    .sort((a, b) => b.length - a.length)
  return known.reduce((s, value) => s.replaceAll(value, mask), redactSql(text))
}
