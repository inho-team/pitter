import { expect, test, vi } from 'vitest'
import { files, git, type Fetch } from '../src/connection/api'

const c = { origin: 'https://unit.invalid', token: 'phone', deviceName: 'Test' }
const at = { hostId: 'h', worktreeId: 'w' }
const request = vi.fn<Fetch>()
const reply = (body: unknown) => request.mockResolvedValueOnce(Response.json(body))
const unknown = { code: 'outcome_unknown', detail: undefined }

const write = () => files(request, c, at).write({ path: 'a.md', content: 'mine', version: 'v1' })
test('a save is done only with the version of the saved file', async () => {
  for (const body of [{}, null, { state: 'saved' }, { state: 'saved', version: 1 }, { state: 'conflict' }]) {
    reply(body)
    await expect(write()).rejects.toMatchObject(unknown)
  }
  reply({ state: 'saved', version: 'v2', later: 1 })
  expect(await write()).toEqual({ state: 'saved', version: 'v2' })
  for (const reason of ['changed', 'missing', 'not-utf8']) {
    reply({ state: 'conflict', reason })
    expect(await write()).toEqual({ state: 'conflict', reason })
  }
})

test('a commit is done only when the server says so', async () => {
  const commit = () => git(request, c, at).act({ op: 'commit', message: 'm' })
  for (const body of [{}, null, { ok: false }, { ok: 'true' }]) {
    reply(body)
    await expect(commit()).rejects.toMatchObject(unknown)
  }
  reply({ ok: true })
  expect(await commit()).toEqual({ ok: true })
  reply({ ok: true, note: 'brand-new', extra: [] })
  expect(await commit()).toEqual({ ok: true, note: 'brand-new' })
})

test('a restore without a checkpoint result is not a success, and one bad entry does not hide the others', async () => {
  const restore = () => git(request, c, at).checkpoints({ action: 'restore', id: 'a', token: 't' })
  const empty = { entries: [], files: [], token: '', commits: 0 }
  for (const body of [{}, null, { ...empty, entries: undefined }, { ...empty, files: [{ path: 'a.md' }] }]) {
    reply(body)
    await expect(restore()).rejects.toMatchObject(unknown)
  }
  reply({ ...empty, error: 'brand-new' })
  expect(await restore()).toMatchObject({ error: 'failed' })
  const entry = { id: 'a', at: 1, label: 'undo', baseOid: 'oid' }
  reply({ ...empty, entries: [null, entry, { ...entry, label: 'brand-new' }], extra: 1 })
  expect(await restore()).toEqual({ ...empty, entries: [entry, { ...entry, label: 'manual' }] })
})
