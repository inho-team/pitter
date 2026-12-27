export type Fix = {
  kind: 'option-name' | 'case-kebab' | 'boolean-value' | 'number-string' | 'mcp-type' | 'mcp-extra-case' | 'omit-null'
  from: string
  to: string
  distance: number
}

// Distance 3 means out of range. Keep even adversarial option names cheap.
function distance(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2 || a.length > 128) return 3
  const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i + j))
  // The previous matching row and column allow a transposition across inserted/deleted letters.
  const last = new Map<string, number>()
  for (let i = 1; i <= a.length; i++) {
    let column = 0
    for (let j = 1; j <= b.length; j++) {
      const row = rows[i]!,
        prev = rows[i - 1]!
      const prior = last.get(b[j - 1]!),
        left = column
      const equal = a[i - 1] === b[j - 1]
      if (equal) column = j
      row[j] = Math.min(row[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + Number(!equal))
      if (prior && left) row[j] = Math.min(row[j]!, rows[prior - 1]![left - 1]! + (i - prior - 1) + 1 + (j - left - 1))
    }
    last.set(a[i - 1]!, i)
  }
  return rows[a.length]![b.length]!
}

const normalized = (s: string) => s.replaceAll('_', '-').toLowerCase()
export function protectedField(s: string) {
  const key = normalized(s).replaceAll('-', '')
  return (
    /(?:id|uuid|path|file|folder|dir|permissionmode|permission|policy|target)$/.test(key) ||
    /^(agent|model|effort|host|worktree|out|scope|retry|repo|from|to|base|session|task|terminal|member|ticket|source|ref|workspace|externalref|answer|answeredby|apply|ship|approvemerge|exec)$/.test(
      key,
    )
  )
}

/** Suggestions are separate from permission to rewrite a field. */
export function optionFix(from: string, names: readonly string[]) {
  const scored = names.map((to) => ({ to, distance: distance(normalized(from), normalized(to)) }))
  const best = Math.min(2, ...scored.map((x) => x.distance))
  const expected = scored.filter((x) => x.distance === best).map((x) => x.to)
  const to = expected.length === 1 ? expected[0] : undefined
  const fix: Fix | undefined =
    to && to !== from && !protectedField(from) && !protectedField(to)
      ? { kind: best === 0 ? 'case-kebab' : 'option-name', from, to, distance: best }
      : undefined
  return { expected, fix }
}

type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; enum?: unknown[] }
/** Only fix fields declared by the input schema. The caller must validate the result before use. */
export function fixMcp(input: unknown, schema: Schema) {
  const fixes: Fix[] = []
  function visit(value: unknown, spec: Schema, path: string): unknown {
    if (spec.type === 'object' && spec.properties && value && typeof value === 'object' && !Array.isArray(value)) {
      const entries = Object.entries(value)
      const out: Record<string, unknown> = Object.create(null)
      const keys = Object.keys(spec.properties)
      for (const [key, v] of entries) {
        const match = keys.find((k) => k.toLowerCase() === key.toLowerCase())
        if (
          !match ||
          protectedField(match) ||
          entries.some(([k]) => k !== key && k.toLowerCase() === key.toLowerCase())
        ) {
          out[key] = v
          continue
        }
        const field = path ? path + '.' + match : match
        if (key !== match) fixes.push({ kind: 'mcp-extra-case', from: key, to: match, distance: 0 })
        if (v === null && !spec.required?.includes(match)) {
          fixes.push({ kind: 'omit-null', from: field, to: 'omitted', distance: 0 })
          continue
        }
        out[match] = visit(v, spec.properties[match]!, field)
      }
      return out
    }
    return scalar(value, spec, path)
  }
  function scalar(value: unknown, spec: Schema, path: string) {
    if (spec.type === 'string' && !spec.enum && typeof value === 'number' && Number.isFinite(value)) {
      fixes.push({ kind: 'mcp-type', from: path, to: 'string', distance: 0 })
      return String(value)
    }
    if (
      (spec.type === 'integer' || spec.type === 'number') &&
      typeof value === 'string' &&
      /^-?(0|[1-9]\d*)$/.test(value.trim()) &&
      Number.isSafeInteger(Number(value))
    ) {
      fixes.push({ kind: 'mcp-type', from: path, to: spec.type, distance: 0 })
      return Number(value)
    }
    return value
  }
  return { value: visit(input, schema, ''), fixes }
}
