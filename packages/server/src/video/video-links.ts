import { projectPath } from './project-path.js'
import { randomBytes } from 'node:crypto'
import { existsSync } from '../diagnostics/sync-fs.js'
import { join, dirname } from 'node:path'
import type { VideoJob, VideoLink } from '@pitter/protocol'
import { VideoError } from './engine-process.js'

export class VideoLinks {
  private readonly links = new Map<string, { path: string; episode: string; expiresAt: number }>()
  constructor(
    private readonly now: () => number,
    private readonly linkMs?: number,
  ) {}
  /** Makes an address for downloading one output. Only names in the job's output list are allowed. */
  link(job: VideoJob, name: string): VideoLink {
    if ((!job.out && !job.audioDir) || !job.outputs?.some((o) => o.name === name))
      throw new VideoError('not_found', `This job has no such file: ${name}`)
    const path = join(job.audioDir ?? dirname(job.out!), name)
    projectPath(job.episode, path)
    if (!existsSync(path)) throw new VideoError('not_found', `The file was deleted: ${name}`)
    const now = this.now()
    for (const [token, l] of this.links) if (l.expiresAt <= now) this.links.delete(token)
    const token = randomBytes(24).toString('hex')
    const expiresAt = now + (this.linkMs ?? 10 * 60_000)
    this.links.set(token, { path, episode: job.episode, expiresAt })
    return { url: `/video-file/${token}`, expiresAt }
  }

  /** The file the address token points to. undefined if the token expired or is unknown. */
  linked(token: string): string | undefined {
    const l = this.links.get(token)
    if (!l || l.expiresAt <= this.now()) return undefined
    try {
      return projectPath(l.episode, l.path)
    } catch {
      return undefined
    }
  }
}
