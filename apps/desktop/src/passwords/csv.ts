import { PASSWORD_CSV_BYTES, type PasswordRow } from '@pitter/protocol'
import { VaultError } from './vault.js'

function* records(input: string) {
  let pos = 0
  while (pos < input.length) {
    const cells: string[] = []
    let ok = true
    for (;;) {
      let cell = ''
      if (input[pos] === '"') {
        pos++
        for (;;) {
          const end = input.indexOf('"', pos)
          if (end < 0) throw new VaultError('csv_broken')
          cell += input.slice(pos, end)
          pos = end + 1
          if (input[pos] !== '"') break
          cell += '"'
          pos++
        }
        if (pos < input.length && !/[,\r\n]/.test(input[pos]!)) ok = false
      }
      const start = pos
      while (pos < input.length && !/[,\r\n]/.test(input[pos]!)) pos++
      const tail = input.slice(start, pos)
      if (tail.includes('"')) ok = false
      cells.push(cell + tail)
      const sep = input[pos++]
      if (sep === ',') continue
      if (sep === '\r' && input[pos] === '\n') pos++
      break
    }
    if (cells.length > 1 || cells[0]?.trim()) yield { cells, ok }
  }
}
export function parseCsv(raw: string) {
  if (Buffer.byteLength(raw) > PASSWORD_CSV_BYTES) throw new VaultError('csv_large')
  const data = records(raw.replace(/^\uFEFF/, ''))
  const header = data.next().value
  if (!header?.ok) throw new VaultError('csv_columns')
  const labels = header.cells.map((s) => s.toLowerCase().replace(/[\s_-]/g, ''))
  const index = (...names: string[]) => names.map((n) => labels.indexOf(n)).find((n) => n >= 0) ?? -1
  const url = index('url', 'loginuri', 'website', 'uri', 'loginurl', 'address'),
    name = index('username', 'loginusername', 'login', 'user'),
    email = index('email', 'emailaddress'),
    pw = index('password', 'loginpassword'),
    note = index('note', 'notes', 'extra')
  if (url < 0 || pw < 0 || Math.max(name, email) < 0) throw new VaultError('csv_columns')
  const rows: PasswordRow[] = []
  let invalid = 0
  for (const { cells, ok } of data) {
    if (rows.length + invalid >= 3000) throw new VaultError('csv_rows')
    if (!ok || cells.length !== labels.length) {
      invalid++
      continue
    }
    const address =
      cells[url]!.split(/,\s*(?=[a-z][\w+.-]*:)/i)
        .map((s) => s.trim())
        .find((s) => /^https?:\/\//i.test(s)) ?? ''
    const parsed = URL.parse(address)
    rows.push({
      url: parsed && !parsed.username && !parsed.password ? address : '',
      username: cells[name] || cells[email] || '',
      password: cells[pw]!,
      ...(note >= 0 ? { note: cells[note]! } : {}),
    })
  }
  return { rows, invalid }
}
