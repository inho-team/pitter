import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { link, mkdtemp, open, rmdir, unlink } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { pipeline } from 'node:stream/promises'
import * as z from 'zod'
import { args, UsageError } from './args.js'
import { CliError, downloadChats } from './client.js'
import type { Io } from './io.js'

const id = z.string().min(1)
const source = { hostId: id, sessionId: id }
const digest = z.string().regex(/^[0-9a-f]{64}$/)
const count = z.int().nonnegative()
const RecordLine = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('pitter'),
    version: z.literal(1),
    devices: z.array(z.object({ id, connected: z.boolean() })),
    rooms: z.array(z.object({ id })),
    messages: z.array(z.object({ id, text: z.string() })),
    tasks: z.array(z.object({ id })),
    sessions: z.array(z.object(source)),
  }),
  z.object({
    type: z.literal('projects'),
    hostId: id,
    repos: z.array(z.object({ id, path: id })),
    worktrees: z.array(z.object({ id, path: id, branch: z.string(), repoId: id })),
  }),
  z.object({
    type: z.literal('chat'),
    ...source,
    worktreeId: id,
    kind: z.enum(['chat', 'terminal']),
    providerId: id.optional(),
  }),
  z.object({ type: z.literal('page'), ...source, items: z.array(z.object({ kind: id })) }),
  z.object({
    type: z.literal('attachment'),
    ...source,
    itemId: id,
    index: count,
    data: z.base64().min(1),
    sha256: digest,
  }),
  z.object({ type: z.literal('gap'), reason: id }),
  z.object({
    type: z.literal('end'),
    chats: count,
    messages: count,
    attachments: count,
    gaps: count,
    complete: z.boolean(),
    sha256: digest,
  }),
])
const reasonsText = new Map(
  Object.entries({
    offline: 'Disconnected devices',
    unregistered: 'Devices no longer registered',
    location: 'Missing project folders',
    provider: 'Missing provider session identifiers',
    sessions: 'Incomplete lists of chats',
    projects: 'Incomplete lists of projects',
    unnamed: 'Unnamed sessions',
    truncated: 'Shortened histories',
    history: 'Unreadable conversations',
    cursor: 'Gaps in earlier messages',
    attachment: 'Unavailable attachments',
    visual: 'Unavailable illustrations',
    unknown: 'Unrecognized entries',
  }),
)
const invalid = () => new CliError('The archive is incomplete or damaged. Export the chats again.')
async function verify(file: string) {
  const hash = createHash('sha256')
  const counts = { chats: 0, messages: 0, attachments: 0, gaps: 0 }
  const input = createReadStream(file)
  const lines = createInterface({ input, crlfDelay: Infinity })
  let started = false
  let ended = false
  let current = ''
  const reasons = new Map<string, number>()
  try {
    for await (const line of lines) {
      const row = RecordLine.parse(JSON.parse(line))
      if (ended || (row.type === 'pitter') === started) throw invalid()
      started = true
      if (row.type === 'end') {
        if (
          row.sha256 !== hash.digest('hex') ||
          row.complete !== (counts.gaps === 0) ||
          Object.entries(counts).some(([key, n]) => row[key as keyof typeof counts] !== n)
        )
          throw invalid()
        ended = true
        continue
      }
      hash.update(line + '\n')
      switch (row.type) {
        case 'pitter':
          counts.messages += row.messages.length
          break
        case 'chat':
          current = JSON.stringify([row.hostId, row.sessionId])
          counts.chats++
          break
        case 'page':
        case 'attachment':
          if (JSON.stringify([row.hostId, row.sessionId]) !== current) throw invalid()
          if (row.type === 'page') counts.messages += row.items.length
          else {
            if (createHash('sha256').update(row.data, 'base64').digest('hex') !== row.sha256) throw invalid()
            counts.attachments++
          }
          break
        case 'gap':
          counts.gaps++
          reasons.set(row.reason, (reasons.get(row.reason) ?? 0) + 1)
      }
    }
  } finally {
    input.destroy()
  }
  if (!ended) throw invalid()
  return { ...counts, reasons }
}

async function createPrivate(file: string) {
  if (process.platform !== 'win32') {
    const fd = await open(file, 'wx', 0o600)
    await fd.close()
    return
  }
  const shell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  execFileSync(
    shell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `
    $ErrorActionPreference='Stop'
    $user=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl=[Security.AccessControl.FileSecurity]::new()
    $acl.SetAccessRuleProtection($true,$false)
    $acl.SetOwner($user)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($user,'FullControl','Allow'))
    $f=[IO.FileStream]::new($env:PITTER_ARCHIVE_PATH,[IO.FileMode]::CreateNew,
        [Security.AccessControl.FileSystemRights]::Write,[IO.FileShare]::None,4096,[IO.FileOptions]::None,$acl)
    $f.Dispose()
  `,
    ],
    { env: { ...process.env, PITTER_ARCHIVE_PATH: file }, windowsHide: true, stdio: 'ignore', timeout: 10000 },
  )
}

async function save(file: string, io: Io) {
  const folder = await mkdtemp(join(dirname(file), '.pitter-'))
  const temp = join(folder, 'chats.partial')
  try {
    await createPrivate(temp)
    try {
      const body = await downloadChats(io)
      await pipeline(body, createWriteStream(temp, { flags: 'r+', flush: true }))
      const result = await verify(temp)
      await link(temp, file)
      return result
    } finally {
      await unlink(temp)
    }
  } finally {
    await rmdir(folder)
  }
}

export async function exportChats(command: string | undefined, argv: string[], io: Io) {
  if (command !== 'chats' && command !== 'verify')
    throw new UsageError('Use pitter export chats or pitter export verify.')
  const file = resolve(io.cwd, args(argv, {}, 1).positionals[0]!)
  try {
    const { chats, messages, attachments, gaps, reasons } =
      command === 'verify' ? await verify(file) : await save(file, io)
    io.out(
      `${command === 'verify' ? 'Verified' : 'Saved'} ${chats} sessions, ${messages} entries and ${attachments} attachments.\n`,
    )
    if (!gaps) return 0
    io.err(`Partial archive with ${gaps} unresolved items. Check the missing records and export again to a new file.\n`)
    for (const [reason, n] of reasons) io.err(`${reasonsText.get(reason) ?? 'Other missing records'} (${n})\n`)
    return 1
  } catch (error) {
    if (error instanceof CliError) throw error
    if (command === 'verify') throw invalid()
    throw new CliError('Could not save the archive. Check the connection and choose a new file in a private folder.')
  }
}
