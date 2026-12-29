export { isInlineImage } from '@pitter/protocol'

export function fileReference(path: string): string {
  const needsQuotes = path.startsWith("'") || path.startsWith('"') || /[@\s]/.test(path)
  const delimiter = needsQuotes ? (path.includes('"') ? "'" : '"') : ''
  return `@${delimiter}${path}${delimiter}`
}

export function fileName(path: string): string {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return path.slice(separator + 1) || path
}

const directory = '/agent-session-attachments/'

function attachmentName(line: string): string | undefined {
  if (line[0] !== '@') return
  let path = line.slice(1)
  if (path[0] === '"' || path[0] === "'") {
    if (!path.endsWith(path[0])) return
    path = path.slice(1, -1)
  }
  if (/^\s/.test(path)) return
  const start = path.replaceAll('\\', '/').indexOf(directory)
  if (start <= 0 || start + directory.length === path.length) return
  return fileName(path)
}

/** Only the final run of uploaded files belongs to the attachment list. */
export function splitReferences(text: string): { text: string; files: string[] } {
  const files: string[] = []
  let end = text.length
  while (end > 0) {
    const newline = text.lastIndexOf('\n', end - 1)
    const name = attachmentName(text.slice(newline + 1, end))
    if (!name) break
    files.push(name)
    end = Math.max(0, newline)
  }
  return { text: files.length ? text.slice(0, end).trimEnd() : text, files: files.reverse() }
}
