import { readSync } from '../diagnostics/sync-fs.js'
import { memoryFile } from '../teams/maintenance.js'
import { randomUUID } from 'node:crypto'
import { lstat, readFile, realpath, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { botInstructions, BOT_RULES, type ChannelRef, type Member, type ProfileTarget } from '@pitter/protocol'
import type { HostsService } from '../hosts/hosts-service.js'
import { PromptProfiles } from '../teams/prompt-profiles.js'
import { sha256 } from '../projects/git-contents.js'

async function ownedDirectory(path: string) {
  const s = await lstat(path, { bigint: true })
  if (!s.isDirectory() || (process.getuid && s.uid !== BigInt(process.getuid()))) throw new Error('Invalid bot folder.')
  return s.dev + ':' + s.ino
}

async function botRoot(dir: string, id: string) {
  const parent = await ownedDirectory(dir)
  const folder = join(dir, id)
  const child = await ownedDirectory(folder)
  const path = await realpath(folder)
  return { path, worktreeId: 'bot::' + id + ':' + sha256(JSON.stringify([path, parent, child])) }
}

export async function resolveBotRoot(dir: string, worktreeId: string) {
  const id = /^bot::([\w-]+):[0-9a-f]{64}$/.exec(worktreeId)?.[1]
  if (!id) throw new Error('Invalid bot folder.')
  const root = await botRoot(dir, id)
  if (root.worktreeId !== worktreeId) throw new Error('Invalid bot folder.')
  return root.path
}

/** Writes only when missing, so edits by the bot or the user are kept. */
const once = (path: string, text: string) =>
  writeFile(path, text, { flag: 'wx', mode: 0o600 }).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'EEXIST') throw e
  })

// Replace the instruction itself, including a stale symlink, without writing through it.
async function replaceGuide(path: string, text: string) {
  // Avoid broadcasting a change when another turn reopens the same managed folder.
  const current = await lstat(path).catch(() => undefined)
  if (
    current?.isFile() &&
    current.size === Buffer.byteLength(text) &&
    (await readFile(path, 'utf8').catch(() => undefined)) === text
  )
    return
  const tmp = path + '.' + randomUUID()
  try {
    await writeFile(tmp, text, { mode: 0o600, flag: 'wx' })
    await rename(tmp, path)
  } finally {
    await rm(tmp, { force: true })
  }
}

/** One folder per bot, only on the computer that runs Pitter. */
export class BotHomes {
  constructor(
    private readonly o: {
      dir: string
      profiles?: PromptProfiles
      teams?: Pick<import('../teams/teams.js').TeamsService, 'profiles' | 'maintenance'>
      hosts: Pick<HostsService, 'summaries' | 'localProjects'>
    },
  ) {}

  guide(m: ProfileTarget) {
    const profile = (this.o.teams?.profiles ?? this.o.profiles ?? new PromptProfiles()).resolve(m)
    return { path: profile.instructionFile, body: botInstructions(profile), distance: 0 }
  }

  memory(id: string): string {
    if (!/^[\w-]+$/.test(id)) return ''
    try {
      return memoryFile(join(this.o.dir, id), (fd, size) => {
        const buffer = Buffer.alloc(Math.min(size, 4096))
        const end = readSync(fd, buffer, 0, buffer.length, 0)
        if (end !== buffer.length) return ''
        // Only a bounded prefix may end halfway through a valid character.
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer, { stream: end < size }).trim()
        return text === '# Memory' ? '' : text
      })
    } catch {
      return ''
    }
  }

  /** Undefined when this computer is unavailable. */
  async open(m: Pick<Member, 'id' | 'name'> & ProfileTarget): Promise<ChannelRef | undefined> {
    const local = this.local()
    if (!local) return undefined
    if (!/^[\w-]+$/.test(m.id)) throw new Error('The bot ID cannot be used as a folder name.')
    const path = join(this.o.dir, m.id)
    if (!this.o.hosts.localProjects(local.id)) return undefined
    for (const folder of [this.o.dir, path, join(path, 'tasks'), join(path, '.claude')]) {
      await mkdir(folder, { recursive: true, mode: 0o700 })
      await ownedDirectory(folder)
    }
    const root = await botRoot(this.o.dir, m.id)
    const guide = this.guide(m)
    await Promise.all([
      replaceGuide(join(path, guide.path), guide.body),
      ...(guide.path === 'AGENTS.md' ? [] : [once(join(path, 'AGENTS.md'), BOT_RULES)]),
      once(join(path, 'MEMORY.md'), '# Memory\n'),
    ])
    const place = { hostId: local.id, worktreeId: root.worktreeId }
    this.o.teams?.maintenance.bot(m, place)
    return place
  }

  private local() {
    return this.o.hosts.summaries().find((h) => h.isLocal && h.state === 'connected')
  }
}
