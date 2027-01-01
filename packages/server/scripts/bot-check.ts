// Live check of bots and workers. Uses only a server with a temporary dataDir, a temporary bot folder, and a temporary project.
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChannelSnapshot, TeamsSnapshot, HostSummary, TreeRepo } from '@pitter/protocol'
import { startPitterServer } from '../src/index.js'

const MODEL = process.env.BOT_CHECK_MODEL
// A server that stops answering must fail the check instead of hanging it.
const REQUEST_TIMEOUT_MS = 30_000
const dataDir = mkdtempSync(join(tmpdir(), 'pitter-bot-'))
const botsDir = realpathSync(mkdtempSync(join(tmpdir(), 'pitter-bots-')))
const token = randomBytes(16).toString('hex')
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const path = join(dataDir, 'project')
mkdirSync(path)
const server = await startPitterServer({ dataDir, botsDir, sessionToken: token, port: 0, cliPort: 0 })
const api = async <T>(path: string, body?: unknown): Promise<T> => {
  const r = await fetch(`${server.url}/api/v1${path}`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  })
  if (!r.ok) throw new Error(`${path}: ${r.status} ${(await r.text()).slice(0, 200)}`)
  return (await r.json()) as T
}
const results: boolean[] = []
const check = (what: string, ok: boolean) => {
  results.push(ok)
  console.log(`${ok ? 'pass' : 'FAIL'}: ${what}`)
}
let snap: ChannelSnapshot | undefined
try {
  await server.openLocalProject!(path)
  const host = (await api<HostSummary[]>('/hosts')).find((h) => h.isLocal && h.state === 'connected')
  if (!host) throw new Error('Local device unavailable.')
  const trees = await api<TreeRepo[]>('/hosts/' + host.id + '/tree')
  const wt = trees.flatMap((r) => r.worktrees).find((w) => w.rootPath === realpathSync(path))
  if (!wt) throw new Error('Temporary project unavailable.')
  const { members } = await api<TeamsSnapshot>('/members', { name: 'TestBot', engine: 'claude', model: MODEL })
  const bot = members.find((m) => m.name === 'TestBot')!
  await api('/channels', { kind: 'profile', memberId: bot.id, effort: '', limit: 3, access: 'ask' })
  await api('/channels', {
    kind: 'post',
    id: randomUUID(),
    roomId: 'dm:' + bot.id,
    text: 'Create hello.txt with the single line PITTER-OK. Do not commit, and have the worker use only its file writing tool, no shell commands.',
    dmRef: { hostId: host.id, worktreeId: wt.id },
  })
  let last = ''
  const until = Date.now() + 120_000
  while (Date.now() < until) {
    snap = await api<ChannelSnapshot>('/channels')
    const [run] = snap.runs
    const line = `${run?.state} ${run?.phase ?? '-'} ${(run?.workers ?? []).map((w) => w.state + (w.asks ? '(asks)' : '')).join()}`
    if (line !== last) console.log(`[${new Date().toISOString().slice(14, 19)}] ${(last = line)} ${run?.reason ?? ''}`)
    if (run && ['done', 'failed', 'unknown', 'waiting'].includes(run.state)) break
    await sleep(500)
  }
  const [run] = snap!.runs
  const file = join(path, 'hello.txt')
  check('the bot chat opens in the bot folder', snap!.sessions[0]?.home === true)
  check('the bot hands the work to a worker', run?.workers?.length === 1 && run.workers[0]!.worktreeId === wt.id)
  check('the worker creates the file', existsSync(file) && readFileSync(file, 'utf8').trim() === 'PITTER-OK')
  check(
    'the bot posts its checked answer in the thread and finishes',
    run?.state === 'done' && snap!.messages.length >= 3,
  )
} finally {
  await server.close()
  console.log('Removing temporary test folders', dataDir, botsDir)
  rmSync(dataDir, { recursive: true, force: true })
  rmSync(botsDir, { recursive: true, force: true })
}
console.log(`\nresult: ${results.filter(Boolean).length}/${results.length} passed`)
process.exit(results.length === 4 && results.every(Boolean) ? 0 : 1)
