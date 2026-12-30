import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, vi } from 'vitest'
import { run } from '../../cli/src/run.js'
import { rig as command, TOKEN } from '../../cli/test/helpers.js'
import { localCli } from '../src/app/cli-git.js'
import type { CliServices } from '../src/cli/cli-access.js'
import type { ReviewDeps } from '../src/git/review-routes.js'
import type { WorktreeService } from '../src/git/worktree-service.js'
import { agent, down, rig } from './cli-fixture.js'

test('exports through the local CLI, retries after reconnection and verifies offline', async () => {
  const devices = [
    { name: 'one', agents: [agent()] },
    { name: 'two', agents: [agent()], state: down },
  ]
  const f = await rig(devices)
  const r = command()

  const app = localCli(
    { lookup: f.lookup } as CliServices,
    TOKEN,
    { hosts: f.hosts } as ReviewDeps,
    {} as WorktreeService,
  )
  r.io.cwd = r.dir
  r.io.fetch = async (input, init) => app.request(new URL(String(input)).pathname.replace('/cli/v1', ''), init)
  const page = vi.spyOn(f.sessions, 'snapshot').mockImplementation((hostId, sessionId) => ({
    type: 'agent.snapshot',
    v: 1,
    hostId,
    sessionId,
    working: false,
    items: [
      { kind: 'user', revision: 1, id: 'a', text: 'test', files: ['a.png'], images: 1 },
      { kind: 'assistant', revision: 1, id: 'answer', text: 'Generated', images: 1 },
    ],
  }))
  f.sessions.providerId = () => 'p'
  let missingImage = false
  f.sessions.image = async (_host, _session, id) =>
    missingImage && id === 'answer'
      ? { ok: false, reason: 'missing' }
      : {
          ok: true,
          data: Buffer.from('example').toString('base64'),
          mimeType: 'image/png',
        }
  try {
    expect(await run(['export', 'chats', 'first'], r.io)).toBe(1)
    const records = (name: string) =>
      readFileSync(join(r.dir, name), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
    const first = records('first')
    expect(first.at(-1)).toMatchObject({ complete: false, chats: 1, gaps: 1 })
    expect(page).toHaveBeenCalledTimes(1)
    delete devices[1]!.state

    expect(await run(['export', 'chats', 'second'], r.io)).toBe(0)
    const second = records('second')
    expect(second.at(-1)).toMatchObject({ complete: true, chats: 2, gaps: 0, attachments: 4 })
    expect(
      second
        .filter((row) => row.type === 'chat')
        .map((row) => row.hostId)
        .sort(),
    ).toEqual([...f.ids].sort())
    expect(second).toContainEqual(first.find((row) => row.type === 'attachment'))
    const offline = command({ noFile: true })
    expect(await run(['export', 'verify', join(r.dir, 'second')], offline.io)).toBe(0)
    expect(offline.calls).toEqual([])
    missingImage = true
    expect(await run(['export', 'chats', 'missing'], r.io)).toBe(1)
    const missing = records('missing')
    expect(missing.at(-1)).toMatchObject({ complete: false, attachments: 2, gaps: 2 })
    expect(missing).toContainEqual(expect.objectContaining({ type: 'gap', reason: 'attachment', itemId: 'answer' }))
    expect(await run(['export', 'verify', join(r.dir, 'missing')], offline.io)).toBe(1)
  } finally {
    page.mockRestore()
  }
})
