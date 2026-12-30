import { expect, test, vi } from 'vitest'
import { terminalHost } from './local-host-fixture.js'

test('a Pitter terminal keeps its own title and rejects pane title writes, including stale targets', async () => {
  const { client, daemon, req, ref } = await terminalHost()
  const read = async () => (await req('/api/v1/hosts/' + ref.hostId + '/tree')).json()
  for (const [reqId, terminalId, title] of [
    ['rename', ref.terminalId, 'private title'],
    ['clear', ref.terminalId, ''],
    ['unknown', 'term-1', 'wrong target'],
  ] as const) {
    client.send({ type: 'terminal.setPaneTitle', hostId: ref.hostId, terminalId, title, reqId })
    await vi.waitFor(() =>
      expect(client.ofType('error')).toContainEqual(expect.objectContaining({ reqId, code: 'bad_request' })),
    )
  }
  expect(client.ofType('terminal.paneTitle')).toEqual([])
  expect(JSON.stringify(daemon.got)).not.toContain('private title')
  daemon.state.sessions[0]!.title = 'new shell title'
  daemon.send({ type: 'sessions', sessions: daemon.state.sessions })
  await vi.waitFor(async () =>
    expect(await read()).toMatchObject([
      { worktrees: [{ terminals: [{ id: ref.terminalId, title: 'new shell title' }] }] },
    ]),
  )
  expect(JSON.stringify(await read())).not.toContain('paneTitle')
})
