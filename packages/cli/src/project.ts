import { resolve } from 'node:path'
import * as z from 'zod'
import { args, json, UsageError } from './args.js'
import { call } from './client.js'
import type { Io } from './io.js'
import { print, row } from './lookup.js'

const projectInfo = z.object({ id: z.string(), path: z.string() })
export async function project(command: string | undefined, argv: string[], io: Io) {
  if (command === 'add') {
    const { values, positionals } = args(argv, { json }, 1)
    if (!positionals[0]?.trim()) throw new UsageError('Choose a project folder.')
    const path = resolve(io.cwd, positionals[0]!)
    const result = await call(
      io,
      'POST',
      '/git/projects',
      projectInfo.extend({ worktree: z.string() }),
      { path },
      120000,
    )
    print(io, values.json, result, () => row([result.path, result.worktree]))
  } else if (command === 'list') {
    const { values } = args(argv, { json }, 0)
    const result = await call(
      io,
      'GET',
      '/git/projects',
      z.object({ projects: z.array(projectInfo.extend({ name: z.string() })) }),
    )
    print(
      io,
      values.json,
      result,
      () =>
        result.projects.map((r) => row([r.name, r.path, r.id])).join('') ||
        'No projects. Run pitter project add <folder>.\n',
    )
  } else throw new UsageError('Use pitter project add <folder> or pitter project list.')
  return 0
}
