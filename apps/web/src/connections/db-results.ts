import type { DbResult } from '@pitter/protocol'

export function csv(result: DbResult) {
  // CSV quoting alone does not prevent spreadsheets from evaluating formulas.
  const quote = (value: string | null) => {
    const text = value ?? ''
    const formula = /^[=+@-]/.test(text.trimStart()) && !/^-\d+(?:\.\d+)?$/.test(text)
    return '"' + (formula ? "'" : '') + text.replace(/"/g, '""') + '"'
  }
  return [result.columns, ...result.rows].map((row) => row.map(quote).join(',')).join('\r\n')
}

// Keep history in the tab only. Never retain literals, comments, credentials or writes.
export function remember(sql: string, history: string[]) {
  if (
    !/^(select|show|explain)\b/i.test(sql.trim()) ||
    /['"$]|--|\/\*|password|secret|token|credential|key|authorization/i.test(sql)
  )
    return history
  return [sql, ...history.filter((s) => s !== sql)].slice(0, 20)
}
