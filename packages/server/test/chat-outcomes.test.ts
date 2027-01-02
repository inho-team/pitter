import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { ApprovalPreview, ChannelSnapshot, PaperTradeList, TeamsSnapshot } from '@pitter/protocol'
import { expect, onTestFinished, test, vi } from 'vitest'
import { openStore } from '../src/storage/store.js'
import type { EngineChild } from '../src/video/video.js'
import { start, pair, setPhoneRestriction } from './external-fixture.js'
import { FakeChild, outputs } from './fake-video.js'
import { screen } from './helpers.js'
import { phoneFetch } from './socket-ticket.js'

vi.mock('../src/channels/channel-chat.js', () => ({ chat: vi.fn(async () => 'No action') }))

async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'pitter-chat-outcome-'))
  const engine = join(dataDir, 'vengine')
  const episode = join(dataDir, 'bookshop', 'episode.json')
  mkdirSync(join(dataDir, 'bookshop'))
  writeFileSync(episode, '{}')
  writeFileSync(engine, '')
  writeFileSync(join(dataDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'), '')
  const db = openStore(dataDir)
  db.videoJobs.save('old', { id: 'old', kind: 'render', episode, status: 'done', createdAt: 1 }, 1)
  db.close()
  const children: FakeChild[] = []
  const videoSpawn = (_bin: string, args: string[], env: NodeJS.ProcessEnv) => {
    const child = new FakeChild(args, env)
    children.push(child)
    return child as unknown as EngineChild
  }
  vi.stubEnv('PATH', [dataDir, process.env.PATH].join(delimiter))
  const run = vi.fn(async () => {})
  const localProviders = [{ id: 'codex', available: async () => true, run }]
  const t = await start('ok', undefined, { dataDir, localProviders, videoEngine: engine, videoSpawn }).finally(() =>
    vi.unstubAllEnvs(),
  )
  const ext = 'http://127.0.0.1:' + (await t.enable()).port
  const { cookie } = await pair(t, ext)
  await setPhoneRestriction(t, false)
  const phone = (path: string, body?: object) =>
    phoneFetch(ext + '/api/v1/approvals/' + path, {
      headers: { cookie, 'content-type': 'application/json' },
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
  const json = async <T>(path: string, body?: object) => {
    const response = await t.local('/api/v1/' + path, body ? { method: 'POST', body: JSON.stringify(body) } : {})
    expect(response.status).toBe(200)
    return (await response.json()) as T
  }
  const { members } = await json<TeamsSnapshot>('members', { name: 'Reviewer', engine: 'codex' })
  const roomId = 'dm:' + members.find((m) => m.name === 'Reviewer')!.id
  const channels = () => json<ChannelSnapshot>('channels')
  const post = async (text: string, id = randomUUID()) => {
    await json('channels', { kind: 'post', id, roomId, text })
    return id
  }
  let client = await screen(ext, cookie)
  const reconnect = async () => {
    client.ws.close()
    client = await screen(ext, cookie)
  }
  onTestFinished(async () => {
    client.ws.close()
    await t.stop()
    rmSync(dataDir, { recursive: true, force: true })
  })
  const pending = async (count: number) => {
    const latest = () =>
      client
        .ofType('approvals.changed')
        .at(-1)
        ?.requests.filter((r) => r.state === 'pending')
    await vi.waitFor(() => expect(latest()).toHaveLength(count))
    return latest()!
  }
  const decision = async (id: string) => {
    const { token, digest } = (await (await phone(id)).json()) as ApprovalPreview
    return { token, digest, decision: 'approve' }
  }
  const decide = (id: string, body: object) => phone(id + '/decision', body)
  return {
    channels,
    post,
    pending,
    reconnect,
    decision,
    decide,
    preview: async (id: string) => (await (await phone(id)).json()) as ApprovalPreview,
    children,
    episode,
    json,
    hold: () => json('paper-trades', { id: randomUUID(), side: 'buy', symbol: 'DEMO', quantity: 10, price: '1' }),
    run,
    events: () => client.ofType('video.changed'),
  }
}

test('a reconnected phone approves only its paper trade, then renders and downloads a separate review', async () => {
  const t = await setup()
  const paper = await t.post('/paper-trade buy DEMO 3 12.30')
  await t.post('/paper-trade buy DEMO 3 12.30', paper)
  const video = await t.post('/render-video bookshop')
  const initial = await t.pending(2)
  const preview = await t.decision(initial.find((r) => r.target === 'DEMO')!.id)
  await t.reconnect()
  const approvals = await t.pending(2)
  const trade = approvals.find((r) => r.target === 'DEMO')!
  const render = approvals.find((r) => r.target === 'bookshop')!
  expect(render.quick || trade.quick).toBe(false)
  expect(trade.impact).toContain('36.90')
  expect(t.children).toHaveLength(0)
  const answer = await t.decision(trade.id)
  expect(answer).toEqual(preview)
  expect(trade.channelRunId).toBe((await t.channels()).runs.find((r) => r.messageId === paper)?.id)
  expect((await t.decide(render.id, answer)).status).toBe(409)
  expect((await t.decide(trade.id, answer)).status).toBe(200)
  expect((await t.decide(trade.id, answer)).status).toBe(409)
  expect(t.children).toHaveLength(0)
  const replies = async (id: string) => (await t.channels()).messages.filter((m) => m.threadId === id && m.author)
  await vi.waitFor(async () => expect(await replies(paper)).toHaveLength(1))
  expect((await replies(paper))[0]!.text).toContain('36.90')
  expect((await t.json<PaperTradeList>('paper-trades')).trades).toMatchObject([{ symbol: 'DEMO', total: '36.90' }])
  expect((await t.decide(render.id, await t.decision(render.id))).status).toBe(200)
  await vi.waitFor(() => expect(t.children).toHaveLength(1))
  const child = t.children[0]!
  child.err('{"type":"progress","frame":10,"total":40}\n')
  await vi.waitFor(() => expect(t.events().at(-1)?.jobs.at(-1)?.progress?.frame).toBe(10))
  const job = t.events().at(-1)!.jobs.at(-1)!
  expect((await t.channels()).runs.find((r) => r.messageId === video)).toMatchObject({ videoJobId: job.id })
  outputs(child.args[child.args.indexOf('--out') + 1]!)
  await child.exit(0)
  await vi.waitFor(async () => expect(await replies(video)).toHaveLength(1))
  const link = await t.json<{ url: string }>('video/jobs/' + job.id + '/link', { name: 'out.mp4' })
  expect(link.url).toMatch(/^\/video-file\//)
  expect(JSON.stringify(await t.channels())).not.toContain(link.url)
  expect(t.run).not.toHaveBeenCalled()
})

test('canceling the linked render stops its engine and leaves no success reply', async () => {
  const t = await setup()
  await t.post('/render-video bookshop')
  const [request] = await t.pending(1)
  const id = request!.id
  expect((await t.decide(id, await t.decision(id))).status).toBe(200)
  await vi.waitFor(() => expect(t.children).toHaveLength(1))
  const job = (await t.channels()).runs[0]!.videoJobId
  await t.json('video/jobs/' + job + '/cancel', {})
  expect(t.children[0]!.signals).toContain('SIGTERM')
  await t.children[0]!.exit(null, 'SIGTERM')
  await vi.waitFor(async () =>
    expect((await t.channels()).runs[0]).toMatchObject({ state: 'failed', reason: 'The render was canceled.' }),
  )
  expect((await t.channels()).messages).toHaveLength(1)
})

test('stale projects and expired trades cannot run, malformed orders never reach a bot', async () => {
  const t = await setup()
  await t.post('/paper-trade live DEMO 3 12.30')
  await t.post('/render-video bookshop')
  const project = (await t.pending(1))[0]!.id
  const answer = await t.decision(project)
  writeFileSync(t.episode, '{"changed":true}')
  expect((await t.decide(project, answer)).status).toBe(409)
  await t.hold()
  await t.post('/paper-trade sell DEMO 3 12.30')
  const request = (await t.pending(1))[0]!
  const order = await t.decision(request.id)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(request.expiresAt + 1)
    expect((await t.decide(request.id, order)).status).toBe(409)
  } finally {
    vi.useRealTimers()
  }
  await vi.waitFor(async () =>
    expect((await t.channels()).runs.map((r) => r.state)).toEqual(['failed', 'failed', 'failed']),
  )
  expect(t.children).toHaveLength(0)
  expect(t.run).not.toHaveBeenCalled()
  expect((await t.channels()).messages).toHaveLength(3)
})

test('identical simulated orders in different threads require separate decisions', async () => {
  const t = await setup()
  const text = '/paper-trade sell DEMO 6 0.10'
  await t.hold()
  const first = await t.post(text)
  const second = await t.post(text)
  const requests = await t.pending(2)
  const { runs } = await t.channels()
  const forMessage = (id: string) =>
    requests.find((r) => r.channelRunId === runs.find((run) => run.messageId === id)?.id)!
  const a = forMessage(first),
    b = forMessage(second)
  expect(a.digest).not.toBe(b.digest)
  const answer = await t.decision(a.id)
  const other = await t.decision(b.id)
  expect((await t.decide(b.id, { ...other, digest: answer.digest })).status).toBe(409)
  expect((await t.decide(a.id, { ...answer, decision: 'deny' })).status).toBe(200)
  expect((await t.decide(a.id, answer)).status).toBe(409)
  expect((await t.decide(b.id, other)).status).toBe(200)
  await vi.waitFor(async () => expect((await t.channels()).runs.map((r) => r.state)).toEqual(['failed', 'done']))
  const replies = (await t.channels()).messages.filter((m) => m.author)
  expect(replies).toHaveLength(1)
  expect(replies[0]).toMatchObject({ threadId: second, text: expect.stringContaining('0.60') })
})

test('a chat sale beyond the holdings is refused before approval and again if holdings changed meanwhile', async () => {
  const t = await setup()
  await t.post('/paper-trade sell DEMO 6 1')
  await vi.waitFor(async () => expect((await t.channels()).runs[0]?.state).toBe('failed'))
  expect((await t.channels()).runs[0]!.reason).toContain('You can sell only what you hold')
  await t.hold()
  await t.post('/paper-trade sell DEMO 6 1')
  const { id } = (await t.pending(1))[0]!
  await t.json('paper-trades', { id: randomUUID(), side: 'sell', symbol: 'DEMO', quantity: 5, price: '1' })
  expect((await t.decide(id, await t.decision(id))).status).toBe(200)
  await vi.waitFor(async () => expect((await t.channels()).runs[1]?.state).toBe('failed'))
  expect((await t.json<PaperTradeList>('paper-trades')).holdings).toMatchObject([{ symbol: 'DEMO', quantity: 5 }])
})

test('a paired phone reconnects after duplicate approvals with one render and no reusable grant', async () => {
  const t = await setup()
  const message = await t.post('/render-video bookshop')
  const { id } = (await t.pending(1))[0]!
  const answer = await t.decision(id)
  await t.reconnect()
  expect((await t.pending(1))[0]!.id).toBe(id)
  const decisions = await Promise.all([t.decide(id, answer), t.decide(id, answer)])
  expect(decisions.map((r) => r.status).sort()).toEqual([200, 409])
  await vi.waitFor(() => expect(t.children).toHaveLength(1))
  await t.reconnect()
  await t.pending(0)
  const resolved = await t.preview(id)
  expect(resolved.state).toBe('approved')
  expect(resolved.token).toBeUndefined()
  expect((await t.decide(id, answer)).status).toBe(409)
  const child = t.children[0]!
  outputs(child.args[child.args.indexOf('--out') + 1]!)
  await child.exit(0)
  await vi.waitFor(async () => expect((await t.channels()).runs[0]?.state).toBe('done'))
  await t.post('/render-video bookshop', message)
  await t.reconnect()
  await t.pending(0)
  const result = await t.channels()
  expect(result.runs).toHaveLength(1)
  expect(result.messages.filter((m) => m.threadId === message && m.author)).toHaveLength(1)
  expect(t.children).toHaveLength(1)
  expect(JSON.stringify(result)).not.toContain(answer.token!)
})
