import { readDoctor } from './doctor.js'
import { readFileSync } from 'node:fs'
import {
  CliWorktree,
  DraftName,
  DraftScope,
  DraftLayers,
  StarterDraft,
  resolveDraft,
  starter,
  type DraftTarget,
} from '@pitter/protocol'
import * as z from 'zod'
import { args, json, text, UsageError } from './args.js'
import { call, CliError, connectionFile } from './client.js'
import { here } from './here.js'
import type { Io } from './io.js'
import { query } from './lookup.js'

async function targetFor(io: Io, scope?: DraftScope): Promise<DraftTarget> {
  if (scope === 'personal') return { personal: true }
  const { worktree } = await call(
    io,
    'GET',
    '/worktrees/current' + query(await here(io.cwd)),
    z.object({ worktree: CliWorktree }),
    undefined,
    2000,
  )
  return { host: worktree.hostId, worktree: worktree.id }
}

async function read(io: Io, scope?: DraftScope) {
  const target = await targetFor(io, scope)
  const layers = await call(io, 'POST', '/templates', DraftLayers, target, 2000)
  return { target, layers }
}

async function optional(io: Io) {
  if (connectionFile(io)) return {}
  return (
    (
      await read(io)
        .catch(() => read(io, 'personal'))
        .catch(() => undefined)
    )?.layers ?? {}
  )
}

export async function skillDrafts(io: Io) {
  const layers = await optional(io)
  return DraftName.options
    .filter((name) => !name.startsWith('starter_'))
    .map((name) => {
      const { draft, source } = resolveDraft(layers, name)
      const fence = '`'.repeat(Math.max(3, ...Array.from(draft.body.matchAll(/`+/g), (m) => m[0].length + 1)))
      return '### ' + name + ' (' + source + ')\n\n' + fence + 'markdown\n' + draft.body + '\n' + fence + '\n'
    })
    .join('\n')
}

function edited(name: DraftName, current: StarterDraft, file?: string, lang?: string, style?: string) {
  const language = StarterDraft.shape.language.safeParse(lang ?? current.language)
  const length = StarterDraft.shape.style.safeParse(style ?? current.style)
  if (!language.success || !length.success) throw new UsageError('Choose ko or en and brief or detailed.')
  if (file === undefined && lang === undefined && style === undefined)
    throw new UsageError('Supply --body-file or choose a starter with --lang or --style.')
  const draft = starter(name, language.data, length.data)
  if (file !== undefined) {
    try {
      draft.body = readFileSync(file, 'utf8')
    } catch {
      throw new CliError('Could not read the draft.')
    }
  }
  if (!StarterDraft.safeParse(draft).success) throw new UsageError('Keep drafts within 16000 characters.')
  return draft
}

export async function template(command: string | undefined, argv: string[], io: Io) {
  if (!z.enum(['list', 'show', 'edit', 'reset']).safeParse(command).success)
    throw new UsageError('Choose list, show, edit or reset.')
  const { values, positionals } = args(
    argv,
    { scope: text, json, 'body-file': text, lang: text, style: text },
    command === 'list' ? 0 : 1,
  )
  const scope = DraftScope.safeParse(values.scope ?? 'project')
  if (!scope.success) throw new UsageError('Choose personal, workspace or project.')
  if (command !== 'edit' && [values['body-file'], values.lang, values.style].some((v) => v !== undefined))
    throw new UsageError('Draft options require edit.')
  const name = DraftName.safeParse(positionals[0])
  if (command === 'list' || command === 'show')
    return display(io, command, positionals[0], values.scope === undefined ? undefined : scope.data, values.json)
  if (!name.success) throw new UsageError('Unknown draft.')
  const { target, layers } = await read(io, scope.data)
  const current = resolveDraft(layers, name.data, scope.data).draft
  const draft = command === 'reset' ? null : edited(name.data, current, values['body-file'], values.lang, values.style)
  io.err(JSON.stringify({ target, draft }) + '\n')
  if (!(await io.confirm?.([command, scope.data, name.data].join(' '))))
    throw new CliError('User approval required. No draft was changed.', 'waiting_approval')
  const saved = await call(io, 'PATCH', '/templates', DraftLayers, {
    target,
    scope: scope.data,
    name: name.data,
    previous: layers[scope.data]?.[name.data] ?? null,
    draft,
    approved: true,
  })
  io.out(values.json ? JSON.stringify(resolveDraft(saved, name.data, scope.data)) + '\n' : 'Saved.\n')
  return 0
}

async function display(
  io: Io,
  command: 'list' | 'show',
  asked: string | undefined,
  scope?: DraftScope,
  asJson?: boolean,
) {
  const layers = scope === undefined ? await optional(io) : (await read(io, scope)).layers
  if (command === 'list') {
    const ledger = asJson ? await readDoctor(io).catch(() => undefined) : undefined
    const rows = DraftName.options.map((name) => ({
      name,
      reviewed: ledger?.reviewed[name] ?? null,
      source: resolveDraft(layers, name, scope).source,
    }))
    io.out((asJson ? JSON.stringify(rows) : rows.map((r) => r.name + '  ' + r.source).join('\n')) + '\n')
  } else {
    const name = DraftName.safeParse(asked)
    if (!name.success) throw new UsageError('Unknown draft.')
    const row = resolveDraft(layers, name.data, scope)
    io.out(asJson ? JSON.stringify(row) + '\n' : row.draft.body)
  }
  return 0
}
