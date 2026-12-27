import { realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { BrowserDocOpen, viewerKind } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import { locate } from './checkpoint-hosts.js'

// Only desktop IPC can call this. Never trust a root or absolute path supplied by the renderer.
export async function localPreviewPath(hosts: HostsService, request: unknown) {
  const parsed = BrowserDocOpen.safeParse(request)
  if (!parsed.success) return
  const { hostId, worktreeId, path } = parsed.data
  if (
    !viewerKind(path) ||
    path.includes(':') ||
    path.includes('\\') ||
    path.split('/').some((p) => /^\.git[ .]*$/i.test(p))
  )
    return
  const tree = await locate(hosts, hostId, worktreeId)
  if (!tree) return
  const file = join(tree.root, path)
  if ((await realpath(file)) !== file) return
  const info = await stat(file)
  if (info.isFile() && (process.platform === 'win32' || !(info.mode & 0o111))) return file
}
