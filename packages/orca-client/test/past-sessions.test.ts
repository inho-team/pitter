import { expect, test, vi } from 'vitest'
import { callOrca } from '../src/rpc.js'
import { deletePastSession, listPastSessions } from '../src/past-sessions.js'

vi.mock('../src/rpc.js', () => ({ callOrca: vi.fn() }))

test('scopes discovery to the selected workspace and discards foreign rows and previews', async () => {
  const row = {
    agent: 'claude',
    executionHostId: 'local',
    sessionId: 'one',
    title: 'Test',
    cwd: '/repo',
    filePath: '/store/one',
    modifiedAt: '2026-01-01T00:00:00Z',
    messageCount: 2,
  }
  const past = { ...row, agent: 'gemini', sessionId: 'old', filePath: '/store/old' }
  vi.mocked(callOrca).mockResolvedValueOnce({
    sessions: [
      past,
      { ...row, previewMessages: [{ text: 'private' }] },
      { ...row, executionHostId: 'runtime:other' },
      { ...row, cwd: '/repo-hidden' },
      { ...row, subagent: { parentSessionId: 'p' } },
    ],
  })
  const rows = await listPastSessions({}, '/repo', false)
  expect(rows).toEqual([past, row])
  expect(callOrca).toHaveBeenCalledWith(
    {},
    'aiVault.listSessions',
    { limit: 200, scopeOnly: true, scopePaths: ['/repo'], force: false },
    expect.anything(),
    expect.anything(),
  )
  vi.mocked(callOrca).mockResolvedValueOnce({ outcome: 'rejected' })
  expect(await deletePastSession({}, rows[1]!)).toBe(false)
  expect(callOrca).toHaveBeenLastCalledWith(
    {},
    'aiVault.deleteSession',
    { agent: 'claude', sessionId: 'one', filePath: '/store/one' },
    expect.anything(),
  )
})
