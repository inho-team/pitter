import { resolve } from 'node:path'
import { StudioRequest, StudioResult } from '@pitter/protocol'
import { args, json, required, text, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'
import { serveStudio } from './studio-mcp.js'

function request(io: Io, input: unknown) {
  const parsed = StudioRequest.safeParse(input)
  if (!parsed.success)
    throw new UsageError(parsed.error.issues.map((i) => i.path.join('.') + ': ' + i.message).join('\n'))
  return call(io, 'POST', '/video/studio', StudioResult, parsed.data, 11 * 60_000)
}

const options = {
  open: { json },
  cursor: { json, revision: text, actor: text, at: text, target: text, index: text, field: text, value: text },
  poll: { json, since: text },
  preview: { json, revision: text, at: text, proposal: text },
  propose: { json, revision: text, actor: text, target: text, index: text, field: text, value: text },
}

function input(action: string, argv: string[], io: Io) {
  const path = (paths: string[]) => resolve(io.cwd, required('episode', paths[0]))
  switch (action) {
    case 'open': {
      const { values, positionals } = args(argv, options.open, 1)
      return { compact: values.json, body: { action, episode: path(positionals) } }
    }
    case 'poll': {
      const { values, positionals } = args(argv, options.poll, 1)
      const since = values.since === undefined ? undefined : Number(required('since', values.since))
      return { compact: values.json, body: { action, episode: path(positionals), since } }
    }
    case 'cursor': {
      const { values, positionals } = args(argv, options.cursor, 1)
      const { target, index, field, value } = values
      const editing = [target, index, field, value].some((v) => v !== undefined)
      return {
        compact: values.json,
        body: {
          action,
          episode: path(positionals),
          revision: values.revision,
          actor: values.actor,
          ...(editing ? { edit: { target, index: Number(required('index', index)), field, value } } : {}),
          at: Number(required('at', values.at)),
        },
      }
    }
    case 'preview': {
      const { values, positionals } = args(argv, options.preview, 1)
      const at = Number(required('at', values.at))
      return {
        compact: values.json,
        body: {
          action,
          episode: path(positionals),
          revision: values.revision,
          at,
          ...(values.proposal ? { proposal: values.proposal } : {}),
        },
      }
    }
    case 'propose': {
      const { values, positionals } = args(argv, options.propose, 1)
      const { revision, actor, target, field, value } = values
      const edit = { target, index: Number(required('index', values.index)), field, value }
      return { compact: values.json, body: { action, episode: path(positionals), revision, actor, edit } }
    }
    default:
      throw new UsageError('Expected studio open, poll, cursor, preview, propose or mcp.')
  }
}

export async function studio([action = '', ...argv]: string[], io: Io): Promise<0> {
  if (action === 'mcp') {
    args(argv, {}, 0)
    await serveStudio(io, (body) => request(io, body))
  } else {
    const { compact, body } = input(action, argv, io)
    const result = await request(io, body)
    io.out(JSON.stringify(result, null, compact ? undefined : 2) + '\n')
  }
  return 0
}
