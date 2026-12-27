import { EffectiveProfile, PromptProfile, PromptProfileId, profileSection } from '@pitter/protocol'
import { args, json, required, text, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'

export async function profile(command: string | undefined, argv: string[], io: Io) {
  if (command === 'effective') {
    const { values } = args(argv, { member: text, json }, 0)
    const result = await call(
      io,
      'GET',
      '/profiles/effective?member=' + encodeURIComponent(required('member', values.member)),
      EffectiveProfile,
    )
    io.out((values.json ? JSON.stringify(result) : result.instructions) + '\n')
    return
  }
  if (command !== 'list' && command !== 'show') throw new UsageError('Choose list, show or effective.')
  const { values, positionals } = args(argv, { json }, command === 'show' ? 1 : 0)
  if (command === 'show') {
    const id = PromptProfileId.safeParse(positionals[0])
    if (!id.success) throw new UsageError('Unknown model profile.')
    const result = await call(io, 'GET', '/profiles/' + id.data, PromptProfile)
    io.out((values.json ? JSON.stringify(result) : profileSection(result) || 'Base instructions only.') + '\n')
    return
  }
  const result = await call(io, 'GET', '/profiles', PromptProfile.array())
  io.out(
    (values.json
      ? JSON.stringify(result)
      : result
          .map((p) =>
            [
              p.id,
              'v' + p.version,
              p.instructionFile,
              ...(p.match.engines ?? []),
              ...(p.match.modelPrefixes ?? []),
            ].join('  '),
          )
          .join('\n')) + '\n',
  )
}
