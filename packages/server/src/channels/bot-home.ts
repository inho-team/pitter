import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { lstat, readFile, realpath, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { botInstructions, BOT_RULES, type ChannelRef, type Member, type ProfileTarget } from '@pitter/protocol'
import { z } from 'zod'
import type { HostsService } from '../hosts/hosts-service.js'
import type { OrcaDeps } from '../orca/orca-deps.js'
import { PromptProfiles } from '../teams/prompt-profiles.js'
import { LOOKS } from './bot-turn.js'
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

/** Allowed without asking: the bot's memory, task texts, and commands that manage and read workers. The rest follows the bot's permission setting. */
const CLAUDE_SETTINGS = {
  permissions: {
    allow: [
      'Edit(/MEMORY.md)',
      'Edit(/tasks/**)',
      'Bash(pitter trends:*)',
      'Bash(pitter task:*)',
      'Bash(pitter skills:*)',
      'Bash(pitter batch:*)',
      'Bash(pitter session list:*)',
      'Bash(pitter session show:*)',
      'Bash(pitter session read:*)',
      'Bash(pitter worktree list:*)',
    ],
  },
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

/** How many worktrees a bot may see. */
const DIRS_MAX = 50

const localSettings = z.looseObject({
  permissions: z
    .looseObject({
      allow: z.array(z.string()).optional(),
      additionalDirectories: z.array(z.string()).optional(),
    })
    .optional(),
})

function readSettings(file: string): z.infer<typeof localSettings> | undefined {
  if (!existsSync(file)) return {}
  const raw = readFileSync(file, 'utf8')
  try {
    return localSettings.parse(JSON.parse(raw))
  } catch {
    // 손상된 파일에도 사용자가 설정한 거부 규칙이 있을 수 있으므로 원본을 보존한다.
    console.warn('[pitter] Invalid bot settings.local.json. Skipping worktree permission updates.')
    return undefined
  }
}

const reviewRules = (dirs: string[]) => dirs.flatMap((p) => LOOKS.map((look) => `Bash(git -C ${p} ${look})`))

/** One folder per bot, only on the computer that runs Pitter. */
export class BotHomes {
  constructor(
    private readonly o: {
      dir: string
      profiles?: PromptProfiles
      teams?: Pick<import('../teams/teams.js').TeamsService, 'profiles' | 'maintenance'>
      hosts: Pick<HostsService, 'connection' | 'summaries' | 'worktrees'> & Partial<Pick<HostsService, 'localProjects'>>
      deps: Pick<OrcaDeps, 'botFolder'>
    },
  ) {}

  /** Undefined when this computer is unavailable. */
  async open(m: Pick<Member, 'id' | 'name'> & ProfileTarget, sees: ChannelRef[] = []): Promise<ChannelRef | undefined> {
    const local = this.local()
    if (!local) return undefined
    if (!/^[\w-]+$/.test(m.id)) throw new Error('The bot ID cannot be used as a folder name.')
    const path = join(this.o.dir, m.id)
    const managed = this.o.hosts.localProjects?.(local.id)
    for (const folder of [this.o.dir, path, join(path, 'tasks'), join(path, '.claude')]) {
      await mkdir(folder, { recursive: true, mode: 0o700 })
      await ownedDirectory(folder)
    }
    const root = managed && (await botRoot(this.o.dir, m.id))
    const profile = (this.o.teams?.profiles ?? this.o.profiles ?? new PromptProfiles()).resolve(m)
    await Promise.all([
      replaceGuide(join(path, profile.instructionFile), botInstructions(profile)),
      ...(profile.instructionFile === 'AGENTS.md' ? [] : [once(join(path, 'AGENTS.md'), BOT_RULES)]),
      once(join(path, 'MEMORY.md'), '# Memory\n'),
      !managed && once(join(path, '.claude', 'settings.json'), JSON.stringify(CLAUDE_SETTINGS, null, 2) + '\n'),
    ])
    await this.reach(m, sees)
    const place = {
      hostId: local.id,
      worktreeId: root?.worktreeId ?? (await this.o.deps.botFolder(this.o.hosts.connection(local.id), path, m.name)),
    }
    this.o.teams?.maintenance.bot(m, place)
    return place
  }

  /**
   * Opens the worktrees where the bot checks worker results. Only those on this computer work.
   * With the `ask` permission, edits still ask. Only Claude reads this setting, and Pitter manages the file.
   */
  async reach(m: Pick<Member, 'id'>, refs: ChannelRef[]): Promise<void> {
    const local = this.local()
    const ids = new Set(refs.filter((r) => r.hostId === local?.id).map((r) => r.worktreeId))
    if (!local || !ids.size || this.o.hosts.localProjects?.(local.id)) return
    const { worktrees } = await this.o.hosts.worktrees(local.id)
    const paths = worktrees.filter((w) => ids.has(w.id)).map((w) => w.path)
    // Several threads can call this at once, so do not await between the read and the write.
    const file = join(this.o.dir, m.id, '.claude', 'settings.local.json')
    const now = readSettings(file)
    if (!now) return
    const before = now.permissions?.additionalDirectories ?? []
    if (paths.every((p) => before.includes(p))) return
    const additionalDirectories = [...new Set([...before, ...paths])].filter((p) => existsSync(p)).slice(-DIRS_MAX)
    const managed = new Set(reviewRules(before))
    const user = (now.permissions?.allow ?? []).filter((rule) => !managed.has(rule))
    const allow = [...new Set([...user, ...reviewRules(additionalDirectories)])]
    const next = { ...now, permissions: { ...now.permissions, additionalDirectories, allow } }
    writeFileSync(file, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 })
  }

  private local() {
    return this.o.hosts.summaries().find((h) => h.isLocal && h.state === 'connected')
  }
}
