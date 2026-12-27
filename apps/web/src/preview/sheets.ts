import { officeParts, requireSafe } from '@pitter/protocol/office-zip'
import { all, attr, relationships, xml } from './office.js'

import { builder } from './grid.js'
export type { Sheet } from './grid.js'
export function csv(bytes: Uint8Array) {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder('euc-kr', { fatal: true }).decode(bytes)
  }
  const { sheet, put } = builder().add('CSV')
  let row = 0,
    col = 0,
    value = '',
    quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (ch === '"' && (quoted || !value)) {
      if (quoted && text[i + 1] === '"') {
        if (value.length < 32768) value += '"'
        else sheet.partial = true
        i++
      } else quoted = !quoted
    } else if (!quoted && ',\r\n'.includes(ch)) {
      if (!put(row, col, value) && col < 128) return [sheet]
      value = ''
      if (ch === ',') col++
      else {
        if (ch === '\r' && text[i + 1] === '\n') i++
        row++
        col = 0
      }
    } else if (value.length < 32768) value += ch
    else sheet.partial = true
  }
  requireSafe(!quoted)
  if (value || col) put(row, col, value)
  return [sheet]
}

export async function sheets(bytes: Uint8Array<ArrayBuffer>, path: string, signal: AbortSignal) {
  if (/\.csv$/i.test(path)) return csv(bytes)
  if (/\.xls$/i.test(path)) return (await import('./xls.js')).xls(bytes)
  const parts = await officeParts(bytes, signal)
  const book = 'xl/workbook.xml'
  const rels = relationships(parts, book)
  const strings = parts.has('xl/sharedStrings.xml')
    ? all(xml(parts, 'xl/sharedStrings.xml'), 'si').map((s) => s.textContent ?? '')
    : []
  const result = builder()
  const seen = new Set<string>()
  for (const item of all(xml(parts, book), 'sheet')) {
    const name = rels.get(attr(item, 'id') ?? '')
    requireSafe(name && /^xl\/worksheets\/sheet\d+\.xml$/.test(name) && !seen.has(name))
    seen.add(name)
    const { put } = result.add(attr(item, 'name') ?? name)
    let index = 0
    for (const row of all(xml(parts, name), 'row')) {
      const r = Number(attr(row, 'r') ?? index + 1) - 1
      index = r + 1
      let col = 0
      for (const cell of row.children) {
        if (cell.localName !== 'c') continue
        const ref = /^([A-Z]{1,3})\d+$/.exec(attr(cell, 'r') ?? '')
        if (ref) col = [...ref[1]!].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
        put(r, col++, cellText(cell, strings))
      }
    }
  }
  requireSafe(result.sheets.length)
  return result.sheets
}

function cellText(cell: Element, strings: string[]) {
  const type = attr(cell, 't')
  const value = type === 'inlineStr' ? (cell.textContent ?? '') : (all(cell, 'v')[0]?.textContent ?? '')
  return type === 's' ? (strings[Number(value)] ?? '') : value
}
