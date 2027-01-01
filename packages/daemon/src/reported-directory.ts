import { hostname } from 'node:os'

/** OSC 7 may use either the file scheme or Kitty's shell directory scheme. */
export function reportedDirectory(report: string, host = hostname(), platform = process.platform): string | undefined {
  const match = /^(?:file|kitty-shell-cwd):\/\/([^/]+)(\/.*)$/is.exec(report)
  if (!match || match[1]!.toLowerCase() !== host.toLowerCase()) return
  const encoded = match[2]!
  if (/[?#\\\p{Cc}]/u.test(encoded)) return
  let directory: string
  try {
    directory = decodeURIComponent(encoded)
  } catch {
    return
  }
  if (/^\/[/\\]|\p{Cc}/u.test(directory)) return
  if (platform !== 'win32') return directory
  if (!/^\/[a-z]:\//i.test(directory) || /[\\<>:"|?*]/.test(directory.slice(3))) return
  return directory.slice(1).replaceAll('/', '\\')
}
