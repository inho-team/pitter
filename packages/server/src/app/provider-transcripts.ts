import { constants, type Stats } from 'node:fs'
import { lstatSync, realpathSync, unlinkSync } from '../diagnostics/sync-fs.js'
import { open, readdir, realpath, type FileHandle } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import * as z from 'zod'

type Agent = 'claude' | 'codex'
export type Transcript = {
  agent: Agent
  providerId: string
  path: string
  version: string
  title: string
  updatedAt: number
  messages: boolean
}

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const names = {
  claude: new RegExp('^(' + uuid + ')\\.jsonl$', 'i'),
  codex: new RegExp('^rollout-[0-9T:-]+-(' + uuid + ')\\.jsonl$', 'i'),
}
const header = z.object({ type: z.literal('session_meta'), payload: z.object({ id: z.string(), cwd: z.string() }) })
const user = z.object({
  type: z.literal('event_msg'),
  payload: z.object({ type: z.literal('user_message'), message: z.string() }),
})
const claude = z.object({
  type: z.literal('user'),
  sessionId: z.string(),
  cwd: z.string(),
  isSidechain: z.boolean().optional(),
  message: z.object({
    content: z.union([z.string(), z.array(z.object({ type: z.string(), text: z.string().optional() }))]),
  }),
})

function parse(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

// Large tool definitions or image attachments may precede the first message.
const scanLimit = 8 * 1024 * 1024
async function* lines(file: FileHandle, size: number) {
  const buffer = Buffer.allocUnsafe(65536)
  const limit = Math.min(size, scanLimit)
  let pending = ''
  let offset = 0
  const decoder = new TextDecoder()
  while (offset < limit) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, limit - offset), offset)
    if (!bytesRead) return
    offset += bytesRead
    const chunk = decoder.decode(buffer.subarray(0, bytesRead), { stream: offset < size })
    const parts = chunk.split('\n')
    parts[0] = pending + parts[0]
    pending = parts.pop() ?? ''
    yield* parts
  }
  if (offset === size && pending) yield pending
}

async function preview(agent: Agent, providerId: string, cwd: string, file: FileHandle, size: number) {
  let scoped = false
  for await (const line of lines(file, size)) {
    const record = parse(line)
    if (agent === 'codex') {
      if (!scoped) {
        const meta = header.safeParse(record).data
        if (!meta || meta.payload.id !== providerId || meta.payload.cwd !== cwd) return
        scoped = true
        continue
      }
      const event = user.safeParse(record).data
      if (event) return { title: event.payload.message, messages: true }
      continue
    }
    const event = claude.safeParse(record).data
    if (!event) continue
    if (event.isSidechain || event.sessionId !== providerId || event.cwd !== cwd) return
    const { content } = event.message
    return {
      title: typeof content === 'string' ? content : (content.find((x) => x.type === 'text')?.text ?? agent),
      messages: true,
    }
  }
  if (scoped && size <= scanLimit) return { title: agent, messages: false }
}

const fingerprint = (s: Stats) => [s.dev, s.ino, s.size, s.ctimeMs, s.mtimeMs].join(':')
const regular = (s: Stats) =>
  s.isFile() && s.nlink === 1 && (process.getuid === undefined || process.getuid() === s.uid)

// Inspect only a bounded prefix. A file name alone never grants access to a project.
async function inspect(agent: Agent, providerId: string, path: string, cwd: string): Promise<Transcript | undefined> {
  if ((await realpath(path)) !== path) return
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (!regular(stat)) return
    const details = await preview(agent, providerId, cwd, file, stat.size)
    if (!details || fingerprint(await file.stat()) !== fingerprint(stat)) return
    return { agent, providerId, path, version: fingerprint(stat), updatedAt: stat.mtimeMs, ...details }
  } finally {
    await file.close()
  }
}

async function files(root: string, depth: number, agent: Agent, found: Map<string, string[]>) {
  if (!isAbsolute(root) || (await realpath(root).catch(() => undefined)) !== root) return
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name)
    if (depth && entry.isDirectory() && (agent === 'claude' || /^\d{2,4}$/.test(entry.name))) {
      await files(path, depth - 1, agent, found)
      continue
    }
    if (depth || !entry.isFile()) continue
    const id = names[agent].exec(entry.name)?.[1]
    if (id) found.set(id, [...(found.get(id) ?? []), path])
  }
}

export async function transcripts(cwd: string, home?: string) {
  const root = await realpath(home ?? homedir())
  const rows: Transcript[] = []
  const roots = {
    codex: join((!home && process.env.CODEX_HOME) || join(root, '.codex'), 'sessions'),
    claude: join((!home && process.env.CLAUDE_CONFIG_DIR) || join(root, '.claude'), 'projects'),
  }
  for (const agent of ['codex', 'claude'] as const) {
    const paths = new Map<string, string[]>()
    await files(roots[agent], agent === 'codex' ? 3 : 1, agent, paths)
    for (const [id, locations] of paths) {
      if (locations.length !== 1) continue
      const row = await inspect(agent, id, locations[0]!, cwd).catch(() => undefined)
      if (row) rows.push(row)
    }
  }
  return rows
}

export function unchanged(row: Transcript) {
  const stat = lstatSync(row.path)
  return regular(stat) && fingerprint(stat) === row.version && realpathSync.native(row.path) === row.path
}

export function deleteTranscript(row: Transcript) {
  if (!unchanged(row)) return false
  unlinkSync(row.path)
  return true
}
