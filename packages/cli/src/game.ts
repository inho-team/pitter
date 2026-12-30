import { resolve } from 'node:path'
import { GameCommand, GameReply } from '@pitter/protocol'
import { UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'
export async function game(action: string | undefined, argv: string[], io: Io): Promise<0 | 1> {
  if (action === 'inspect') action = 'detect'
  const [project, arg, ...extra] = argv
  if (!project || project.split(/[\\/]/).includes('..')) throw new UsageError('Expected a local game project.')
  const option = gameOptions(action, arg, extra)
  const parsed = GameCommand.safeParse({ action, path: resolve(io.cwd, project), ...option })
  if (!parsed.success) throw new UsageError('Invalid game command or target.')
  const reply = await call(io, 'POST', '/game', GameReply, parsed.data, 1860000)
  io.out(reply.data + '\n')
  return reply.ok ? 0 : 1
}

function gameOptions(action: string | undefined, arg: string | undefined, extra: string[]) {
  const [first, second, third, fourth, fifth] = extra
  const xyz = (v?: string) => v?.split(',').map((n) => (n.trim() ? Number(n) : NaN))
  const target = { actor: arg, id: Number(first), expected: second }
  const arity = (count: number) => {
    if (extra.length !== count) throw new UsageError('Invalid game arguments.')
  }
  switch (action) {
    case 'readAsset':
      arity(0)
      return { asset: arg }
    case 'patchAsset':
      arity(2)
      return { asset: arg, patch: { before: first, after: second } }
    case 'create':
      arity(3)
      return { actor: arg, shape: first, objectName: second, to: xyz(third) }
    case 'delete':
      arity(2)
      return target
    case 'material':
      arity(fourth === undefined ? 3 : 4)
      return { ...target, color: third, finish: xyz(fourth) }
    case 'animation':
      arity(5)
      return {
        ...target,
        track: third,
        time: fourth?.trim() ? Number(fourth) : NaN,
        to: fifth === 'remove' ? null : xyz(fifth),
      }
    case 'transform':
      arity(4)
      return { actor: arg, id: Number(first), field: second, before: xyz(third), after: xyz(fourth) }
  }
  arity(0)
  if (action === 'play') return { mode: arg }
  if (action === 'test') return { platform: arg }
  if (action === 'build') return { target: arg }
  return arg === undefined ? {} : { unexpected: arg }
}
