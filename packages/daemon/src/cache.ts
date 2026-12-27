import { createHash } from 'node:crypto'
import { lstat, readdir, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { CacheRequest, type CacheSize } from '@pitter/protocol'

const folders = {
  npm: '.npm/_cacache',
  gradle: '.gradle/caches',
  playwright: 'Library/Caches/ms-playwright',
  xcode: 'Library/Developer/Xcode/DerivedData',
  pods: 'Library/Caches/CocoaPods',
  pnpm: 'Library/Caches/pnpm',
  codex: '.codex/sessions',
  claude: '.claude/projects',
}
export async function cache(input: unknown, home = homedir(), platform = process.platform): Promise<CacheSize> {
  const q = CacheRequest.parse(input)
  const win: Partial<typeof folders> = {
    npm: 'AppData/Local/npm-cache/_cacache',
    playwright: 'AppData/Local/ms-playwright',
    pnpm: 'AppData/Local/pnpm-cache',
    gradle: folders.gradle,
  }
  const removable =
    (platform === 'darwin' || (platform === 'win32' && !!win[q.item])) && q.item !== 'codex' && q.item !== 'claude'
  const root = join(await realpath(home), (platform === 'win32' && win[q.item]) || folders[q.item])
  const hash = createHash('sha256').update(q.item)
  let bytes = 0
  async function visit(path: string): Promise<void> {
    const stat = await lstat(path)
    if (stat.isSymbolicLink()) return
    hash.update(JSON.stringify([path, stat.ino, stat.mtimeMs, stat.size]))
    if (stat.isFile()) bytes += stat.size
    else if (stat.isDirectory()) for (const child of (await readdir(path)).sort()) await visit(join(path, child))
  }
  const actual = await realpath(root).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null
    throw e
  })
  if (actual !== null) {
    if (actual !== root || !(await lstat(root)).isDirectory()) throw new Error('Unsafe cache location.')
    await visit(root)
  }
  const token = hash.digest('hex')
  if (!q.remove) return { bytes, token, removable: removable && bytes > 0 }
  if (!removable || !bytes || q.token !== token || (await realpath(root)) !== root)
    throw new Error('Cache changed or read-only.')
  await rm(root, { recursive: true })
  return { bytes: 0, token: '', removable: false }
}
