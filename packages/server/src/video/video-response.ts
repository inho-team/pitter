import type { VideoCheck } from '@pitter/protocol'

/** Read the last line of engine output text as a JSON object. */
export function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const v: unknown = JSON.parse(text.trim().split('\n').at(-1) ?? '')
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** Collect valid diagnostics from an unknown engine response field v. */
export function issues(v: unknown): VideoCheck['errors'] {
  if (!Array.isArray(v)) return []
  return v.flatMap((i: unknown) => {
    if (!i || typeof i !== 'object') return []
    const o = i as Record<string, unknown>
    if (typeof o.message !== 'string') return []
    return [
      {
        code: typeof o.code === 'string' ? o.code : 'error',
        ...(typeof o.scene === 'number' ? { scene: o.scene } : {}),
        ...(typeof o.line === 'string' ? { line: o.line } : {}),
        message: o.message,
      },
    ]
  })
}

/** Text of a `--json` failure object, or standard error if there is none. */
export function failure(v: Record<string, unknown> | undefined, err: string): string {
  const said = issues(v?.errors)
    .map((i) => i.message)
    .join('\n')
  return said || err || 'The engine refused the request.'
}
