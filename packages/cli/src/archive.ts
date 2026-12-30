import { openAsBlob } from 'node:fs'
import { resolve } from 'node:path'
import { agentId, args, UsageError } from './args.js'
import { archiveRequest, CliError } from './client.js'
import type { Io } from './io.js'
import * as z from 'zod'

export async function archive(command: string | undefined, argv: string[], io: Io) {
  if (command === 'import') {
    const { positionals } = args(argv, {}, 1, 1)
    let file: Blob
    try {
      file = await openAsBlob(resolve(io.cwd, positionals[0]!))
    } catch {
      throw new CliError('Choose a readable chat archive of up to 256 MiB.')
    }
    if (!file.size || file.size > 256 * 1024 * 1024)
      throw new CliError('Choose a readable chat archive of up to 256 MiB.')
    const result = await archiveRequest(io, 'import', file)
    io.out(JSON.stringify(result) + '\n')
    return z.object({ complete: z.boolean() }).parse(result).complete ? 0 : 1
  }
  if (command === 'list') {
    args(argv, {}, 0, 0)
    io.out(JSON.stringify(await archiveRequest(io, 'list')) + '\n')
    return 0
  }
  if (command === 'read' || command === 'link') {
    const n = command === 'read' ? 2 : 5
    const {
      positionals: [hostId, sessionId, worktreeId, agent, text],
    } = args(argv, {}, n, n)
    const body = {
      hostId,
      sessionId,
      ...(command === 'link' ? { worktreeId, agent: agentId(agent!), text, requestId: io.uuid() } : {}),
    }
    io.out(JSON.stringify(await archiveRequest(io, command, JSON.stringify(body))) + '\n')
    return 0
  }
  throw new UsageError('Use archive import, list, read or link.')
}
