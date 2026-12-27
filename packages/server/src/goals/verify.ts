import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { lstat, readFile, realpath } from 'node:fs/promises'
import type { Evidence } from '@pitter/protocol'

const git = promisify(execFile)
export async function verifyEvidence(e: Evidence, root?: string): Promise<'yes' | 'no' | 'unknown'> {
  if (e.kind === 'command' || e.kind === 'test' || e.kind === 'note') return 'unknown'
  if (e.kind === 'link') return URL.canParse(e.ref) && /^https?:\/\//i.test(e.ref) ? 'yes' : 'no'
  if (!root) return 'unknown'
  const run = (args: string[]) =>
    git('git', ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', ...args], {
      cwd: root,
      timeout: 3000,
      maxBuffer: 65536,
      env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
    })
  try {
    if (e.kind === 'commit') {
      if (!/^[a-f0-9]{7,64}$/i.test(e.ref)) return 'no'
      await run(['cat-file', '-e', e.ref + '^{commit}'])
      return 'yes'
    }
    const path = e.ref.replace(/:\d+(?::\d+)?$/, '')
    if (isAbsolute(path) || path.split(/[\\/]/).includes('..') || !path) return 'no'
    if (e.kind === 'diff')
      return (await run(['status', '--porcelain', '--untracked-files=normal', '--', path])).stdout ? 'yes' : 'no'
    return await verifyFile(root, path, e.digest)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return code === 'ENOENT' || typeof code === 'number' ? 'no' : 'unknown'
  }
}

async function verifyFile(root: string, path: string, digest?: string): Promise<'yes' | 'no' | 'unknown'> {
  const dir = await realpath(root)
  const file = await realpath(resolve(dir, path))
  const rel = relative(dir, file)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) return 'no'
  const info = await lstat(file)
  if (!info.isFile()) return 'no'
  if (!digest) return 'yes'
  if (info.size > 16 * 1024 * 1024) return 'unknown'
  return createHash('sha256')
    .update(await readFile(file))
    .digest('hex') === digest.toLowerCase()
    ? 'yes'
    : 'no'
}
