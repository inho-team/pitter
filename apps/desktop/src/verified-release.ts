import { lstatSync, readFileSync } from 'node:fs'
import { unlink, rmdir } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { writeTextAtomic } from './atomic-json.js'
import { compare, parseVersion, verifyDownload } from './release.js'

type Entry = { digest: string; path: string; version: string; at: number }
const installer = /^pitter-(?:mac-(?:arm64|x64)\.dmg|win-x64\.exe)$/

// Only a direct child created by mkdtemp in this Downloads directory is managed.
// Never trust a path or a version from the receipt alone.
function managed(root: string, path: string) {
  const dir = dirname(path)
  if (dirname(dir) !== root || !installer.test(basename(path)) || path !== join(root, basename(dir), basename(path)))
    return
  const version = /^pitter-(.+)-[a-zA-Z0-9]{6}$/.exec(basename(dir))?.[1]
  if (!version) return
  try {
    parseVersion(version)
    if (lstatSync(dir).isDirectory() && lstatSync(path).isFile()) return version
  } catch {
    /* Gone or invalid. */
  }
}
async function discard(root: string, entry: Entry) {
  if (managed(root, entry.path) !== entry.version) return
  try {
    await verifyDownload(entry.path, entry.digest)
    if (managed(root, entry.path) !== entry.version) return
    await unlink(entry.path)
    await rmdir(dirname(entry.path))
  } catch {
    /* Keep modified files and nonempty directories. */
  }
}

// Rollback and first-launch receipts must never follow a redirected path.
function checkReceipt(file: string) {
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  if (
    !stat.isFile() ||
    (process.platform !== 'win32' && (stat.uid !== process.getuid?.() || (stat.mode & 0o022) !== 0))
  )
    throw Error('Untrusted update receipt')
  return true
}

export function readReceipt(file: string) {
  if (!checkReceipt(file)) return undefined
  return readFileSync(file, 'utf8')
}

export function writeReceipt(file: string, text: string) {
  checkReceipt(file)
  writeTextAtomic(file, text)
}

export function verifiedRelease(file: string, downloads: string) {
  function read(): Entry[] {
    try {
      const text = readReceipt(file)
      if (!text) return []
      // Older versions recorded just the digest, then digest and path on separate lines.
      const [digest, path = ''] = text.split('\n')
      const entries: Entry[] = text.startsWith('[') ? JSON.parse(text) : [{ digest, path, at: 0 }]
      return entries.slice(0, 2).flatMap((e) => {
        if (typeof e?.digest !== 'string' || typeof e.path !== 'string') return []
        if (!/^sha256:[a-f0-9]{64}$/.test(e.digest)) return []
        if (!e.path) return [{ ...e, version: '' }]
        const version = managed(downloads, e.path)
        return version ? [{ ...e, version }] : []
      })
    } catch {
      return []
    }
  }
  return {
    matches: (digest: string) => read().some((e) => e.digest === digest),
    saved(digest: string) {
      return read().find((e) => e.digest === digest && e.path)?.path
    },
    previous(current: string, names: string[]) {
      return read()
        .filter((e) => e.version && names.includes(basename(e.path)) && compare(e.version, current) < 0)
        .sort((a, b) => compare(b.version, a.version))[0]
    },
    async remember(digest: string, path: string, current: string) {
      const version = managed(downloads, path)
      if (!version || !/^sha256:[a-f0-9]{64}$/.test(digest)) throw Error('Invalid installer path')
      const prior = read().filter((e) => e.path && e.path !== path)
      // Repeated downloads before installing must not evict the running version.
      const older = prior.filter((e) => e.version !== version)
      const keep =
        older.find((e) => e.version === current) ?? older.find((e) => compare(e.version, current) < 0) ?? older[0]
      const next = [{ digest, path, version, at: Date.now() }, ...(keep ? [keep] : [])]
      writeReceipt(file, JSON.stringify(next))
      for (const old of prior) if (old !== keep) await discard(downloads, old)
    },
  }
}
