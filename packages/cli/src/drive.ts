import { openAsBlob } from 'node:fs'
import { link, open, rm, stat } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { DriveQuery } from '@pitter/protocol'
import { args, json, text, UsageError } from './args.js'
import { CliError, connection } from './client.js'
import type { Io } from './io.js'

async function save(res: Response, path: string, io: Io) {
  const temp = path + '.' + io.uuid() + '.partial'
  const file = await open(temp, 'wx', 0o600)
  try {
    if (!res.body) throw new CliError('Google Drive did not return a file.')
    await pipeline(res.body, file.createWriteStream())
    await link(temp, path)
  } finally {
    await file.close()
    await rm(temp, { force: true })
  }
}
async function query(command: string | undefined, rest: string[], io: Io) {
  const count = command === 'ls' ? 0 : ['info', 'trash'].includes(command ?? '') ? 1 : 2
  const {
    positionals: [id, value],
    values: { page },
  } = args(rest, { json, page: text }, count, command === 'ls' ? 1 : count)
  switch (command) {
    case 'ls':
      return id ? { action: 'ls', id, page } : { action: 'roots' }
    case 'search':
      return { action: 'ls', id, search: value, page }
    case 'info':
    case 'trash':
      return { action: command, id }
    case 'move':
      return { action: command, id, to: value }
    case 'mkdir':
      return { action: command, id, name: value }
    case 'download':
      return { action: command, id, path: resolve(io.cwd, value!) }
    case 'upload':
    case 'replace': {
      const path = resolve(io.cwd, value!)
      const file = await stat(path)
      if (!file.isFile()) throw new UsageError('Choose a regular file to upload.')
      return { action: command, id, name: basename(path), size: file.size, path }
    }
    default:
      throw new UsageError('Use pitter drive ls to list allowed folders.')
  }
}

async function execute(command: string | undefined, rest: string[], io: Io) {
  const at = connection(io)
  if (at.away) throw new CliError('Drive commands work only on the Mac running Pitter.')
  const input = await query(command, rest, io)
  const parsed = DriveQuery.safeParse(input)
  if (!parsed.success) throw new UsageError('Check the Drive file or folder ID and try again.')
  const q = parsed.data
  const headers: Record<string, string> = { authorization: 'Bearer ' + at.token }
  const init: RequestInit = {
    method: 'POST',
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(600000),
  }
  if (q.action === 'upload' || q.action === 'replace') {
    headers['x-pitter-drive'] = encodeURIComponent(JSON.stringify(q))
    headers['content-length'] = String(q.size)
    init.body = await openAsBlob(input.path!)
  } else {
    headers['content-type'] = 'application/json'
    init.body = JSON.stringify(q)
  }
  const res = await io.fetch(at.url + '/cli/v1/drive', init)
  if (!res.ok) throw new CliError('Drive request failed. Check the folder grant and connection in Pitter.')
  if (q.action === 'download') {
    await save(res, input.path!, io)
    io.out(JSON.stringify({ saved: true }) + '\n')
  } else io.out(JSON.stringify(await res.json()) + '\n')
  return 0
}

export async function drive(command: string | undefined, rest: string[], io: Io) {
  try {
    return await execute(command, rest, io)
  } catch (error) {
    if (error instanceof UsageError || error instanceof CliError) throw error
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST')
      throw new CliError('This file already exists. Choose another download path.')
    throw new CliError('Could not complete the Drive request. Check the file and the connection in Pitter.')
  }
}
