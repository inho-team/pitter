import { resolve } from 'node:path'
import { GameCommand, GameReply } from '@pitter/protocol'
import { UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'
export async function game(action: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  const [project, arg, ...extra] = argv
  if (!project || project.split(/[\\/]/).includes('..') || extra.length)
    throw new UsageError('Expected a local game project.')
  const option =
    action === 'play'
      ? { mode: arg }
      : action === 'test'
        ? { platform: arg }
        : action === 'build'
          ? { target: arg }
          : arg === undefined
            ? {}
            : { unexpected: arg }
  const parsed = GameCommand.safeParse({ action, path: resolve(io.cwd, project), ...option })
  if (!parsed.success) throw new UsageError('Invalid game command or target.')
  const reply = await call(io, 'POST', '/game', GameReply, parsed.data, 1860000)
  io.out(reply.data + '\n')
  return reply.ok ? 0 : 1
}
