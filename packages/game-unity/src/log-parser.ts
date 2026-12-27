import { looksSecret, type GameConsoleEntry } from '@pitter/protocol'
export function clean(text: string) {
  return looksSecret(text) || /(?:bearer\s+|(?:password|token|api[_-]?key|secret)["']?\s*[:=])/i.test(text)
    ? '[redacted]'
    : text
}
export function parseLog(log: string) {
  const entries: GameConsoleEntry[] = []
  let errors = 0,
    warnings = 0
  for (const raw of log.split(/\r?\n/)) {
    if (!raw) continue
    const match = /^(.*?)\((\d+),\d+\):\s*(error|warning)\b/i.exec(raw)
    // Unity 6 logs this during an offline token refresh even after validating a local entitlement.
    const refresh = raw === '[Licensing::Module] Error: Access token is unavailable; failed to update'
    const level = refresh
      ? 'warning'
      : (match?.[3]?.toLowerCase() ??
        (/\b(error|exception|failed)\b/i.test(raw) ? 'error' : /\bwarning\b/i.test(raw) ? 'warning' : 'log'))
    if (level === 'error') errors++
    if (level === 'warning') warnings++
    const line = Number(match?.[2])
    entries.push({
      level: level === 'error' || level === 'warning' ? level : 'log',
      message: clean(raw).slice(0, 4000),
      at: Date.now(),
      ...(match && Number.isSafeInteger(line) && line > 0 ? { file: clean(match[1] ?? '').slice(0, 512), line } : {}),
    })
    if (entries.length > 500) entries.shift()
  }
  return { errors, warnings, console: entries }
}
