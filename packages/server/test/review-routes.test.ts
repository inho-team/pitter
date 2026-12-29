import { Hono } from 'hono'
import { expect, test, vi } from 'vitest'
import { NotesService } from '../src/git/notes.js'
import { mountReviewRoutes } from '../src/git/review-routes.js'
import { fixture } from './project-fixture.js'

async function rig() {
  const t = await fixture()
  const { hostId, worktree } = t
  const notes = new NotesService(t.store)
  const sessions = {
    list: () => [
      {
        sessionId: 'chat',
        hostId,
        worktreeId: worktree,
        agent: 'fixture',
        title: 'Test',
        status: 'idle' as const,
        updatedAt: 0,
      },
    ],
    send: vi.fn(async () => {}),
    create: vi.fn(async () => 'new'),
  }
  const app = new Hono()
  mountReviewRoutes(app, { hosts: { ...t.hosts, localSessions: sessions }, notes })
  const call = (path: string, data?: object, method = 'POST') =>
    app.request('/api/v1/' + path, { method, body: JSON.stringify(data) })
  const note = {
    hostId,
    worktreeId: worktree,
    path: 'file',
    side: 'new',
    startLine: 1,
    endLine: 1,
    excerpt: 'first',
    text: 'change',
  }
  const send = (to: object) =>
    call('hosts/local/agent-message', {
      worktree,
      text: note.text,
      to,
      notes: notes.snapshot().notes.map(({ id, text }) => ({ id, text })),
    })
  return { ...t, notes, sessions, call, note, send }
}
test('updates notes in storage, notifies listeners and rejects unknown hosts', async () => {
  const { call, notes, note, store } = await rig()
  const changed = vi.fn()
  notes.on('notes', changed)
  expect((await call('notes', { ...note, hostId: 'unknown' })).status).toBe(400)
  expect((await call('notes', { ...note, startLine: 0 })).status).toBe(400)
  await call('notes', note)
  const path = 'notes/' + notes.snapshot().notes[0]!.id
  await call(path, { text: 'edited' }, 'PATCH')
  expect(new NotesService(store).snapshot().notes).toMatchObject([{ text: 'edited', state: 'draft' }])
  await call(path, undefined, 'DELETE')
  expect(notes.snapshot().notes).toEqual([])
  expect(changed).toHaveBeenCalledTimes(3)
})
test('keeps drafts on failed delivery or a mismatched conversation', async () => {
  const { call, note, send, notes, sessions } = await rig()
  await call('notes', note)
  expect((await send({ sessionId: 'other' })).status).toBe(400)
  expect(sessions.send).not.toHaveBeenCalled()
  sessions.send.mockRejectedValueOnce(new Error('failed'))
  expect((await send({ sessionId: 'chat' })).ok).toBe(false)
  expect(notes.snapshot().notes[0]?.state).toBe('draft')
  expect(await (await send({ sessionId: 'chat' })).json()).toEqual({ sessionId: 'chat' })
  expect(notes.snapshot().notes[0]?.state).toBe('sent')
})
test('preserves a draft edited while a new conversation opens', async () => {
  const { call, note, send, notes, sessions, worktree } = await rig()
  await call('notes', note)
  sessions.create.mockImplementationOnce(async () => {
    notes.edit(notes.snapshot().notes[0]!.id, 'edited')
    return 'new'
  })
  expect(await (await send({ agent: 'codex' })).json()).toEqual({ sessionId: 'new' })
  expect(sessions.create).toHaveBeenCalledWith(expect.objectContaining({ worktreeId: worktree, text: 'change' }))
  expect(notes.snapshot().notes[0]).toMatchObject({ text: 'edited', state: 'draft' })
  notes.keepHosts([])
  expect(notes.snapshot().notes).toEqual([])
})
