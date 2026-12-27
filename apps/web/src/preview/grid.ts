import { requireSafe } from '@pitter/protocol/office-zip'
export type Sheet = { name: string; rows: string[][]; columns: number; partial: boolean }
export function builder() {
  let cells = 0,
    characters = 0,
    rows = 0
  const sheets: Sheet[] = []
  function add(name: string) {
    requireSafe(sheets.length < 128)
    const sheet: Sheet = { name: name.slice(0, 128), rows: [], columns: 0, partial: false }
    sheets.push(sheet)
    function put(row: number, col: number, value: string) {
      if (
        row >= 50000 ||
        col >= 128 ||
        cells >= 250000 ||
        characters >= 8_000_000 ||
        rows + Math.max(0, row + 1 - sheet.rows.length) > 100000
      ) {
        sheet.partial = true
        return false
      }
      requireSafe(Number.isInteger(row) && row >= 0 && Number.isInteger(col) && col >= 0)
      rows += Math.max(0, row + 1 - sheet.rows.length)
      characters += value.length
      cells++
      sheet.columns = Math.max(sheet.columns, col + 1)
      if (value.length > 32768) sheet.partial = true
      const values = (sheet.rows[row] ??= [])
      values[col] = value.slice(0, 32768)
      return true
    }
    return { put, sheet }
  }
  return { add, sheets }
}
