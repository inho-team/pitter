// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, test, expect, vi } from 'vitest'
import { advance, button, click, content, findButton, input, pending, render, type } from './native'
import { files, RequestFailed } from '../src/connection/api'

const phase = { kind: 'connected' }
const store = { read: vi.fn(), write: vi.fn(), remove: vi.fn() }
const editDraft = vi.fn(() => store)
vi.mock('../src/state/device-drafts', () => ({ editDraft }))
vi.mock('../src/state/device-prefs', () => ({ codeFont: () => 13, codeWrap: () => true }))
vi.mock('../src/connection/provider', () => ({ useConnection: () => ({ phase }) }))
let FileEditor, source, draft
const path = 'docs/notes.md'
const field = 'edit.field notes.md'
const original = { content: 'one\ntwo\nthree\n', version: 'base' }
const mine = 'ONE\ntwo\nthree\n'
const changes = vi.fn()
const open = (server = false) =>
  render(
    <FileEditor
      path={path}
      source={source}
      draftKey="work/notes"
      subtitle="docs"
      server={server}
      onChanges={changes}
    />,
  )
beforeEach(async () => {
  ;({ FileEditor } = await import('../src/ui/file-editor'))
  phase.kind = 'connected'
  draft = undefined
  store.read.mockImplementation(() => draft)
  store.write.mockImplementation((value) => {
    draft = value
  })
  store.remove.mockImplementation(() => {
    draft = undefined
  })
  source = {
    read: vi.fn().mockResolvedValue(original),
    write: vi.fn().mockResolvedValue({ state: 'saved', version: 'saved-v' }),
    gone: (e) => e.code === 'not_found',
    problem: (e) => e.message,
  }
})
test('typing debounces draft writes for 500 ms after the latest input', async () => {
  await open()
  expect(editDraft).toHaveBeenCalledWith('work/notes')
  expect(input(field).value).toBe(original.content)
  expect(button('edit.save').disabled).toBe(true)
  await type(field, 'partial')
  await advance(499)
  await type(field, mine)
  await advance(499)
  expect(store.write).not.toHaveBeenCalled()
  await advance(1)
  expect(store.write).toHaveBeenCalledExactlyOnceWith({ base: original.content, version: 'base', text: mine })
  await type(field, original.content)
  await advance(500)
  expect(store.remove).toHaveBeenCalledOnce()
  expect(button('edit.save').disabled).toBe(true)
})
test('leaving immediately flushes text and reopening keeps the original version even if disk changed', async () => {
  await open()
  const signal = source.read.mock.calls[0][1]
  await type(field, mine)
  await render(null)
  expect(signal.aborted).toBe(true)
  expect(store.write).toHaveBeenCalledOnce()
  source.read.mockResolvedValueOnce({ content: 'new disk', version: 'newer' })
  await open()
  expect(content()).toContain('edit.resumed')
  expect(input(field).value).toBe(mine)
  await click('edit.save')
  expect(source.write).toHaveBeenCalledExactlyOnceWith({ path, content: mine, version: 'base' })
  expect(draft).toBeUndefined()
  expect(content()).toContain('edit.saved')
  await click('changes.open')
  expect(changes).toHaveBeenCalledOnce()
  await type(field, 'next')
  await click('edit.save')
  expect(source.write).toHaveBeenLastCalledWith({ path, content: 'next', version: 'saved-v' })
})
test('revert cancels the pending write and restores the original buffer', async () => {
  await open()
  await type(field, mine)
  await click('edit.revert')
  expect(input(field).value).toBe(original.content)
  expect(content()).toContain('edit.reverted')
  await advance(500)
  expect(store.write).not.toHaveBeenCalled()
  expect(store.remove).toHaveBeenCalledOnce()
  expect(findButton('edit.revert')).toBeUndefined()
})
test.each([
  [{ binary: true }, 'edit.blockBinary'],
  [{ truncated: true }, 'edit.blockLarge'],
  [{ content: 'a'.repeat(200001) }, 'edit.blockLarge'],
  [{ locked: 'encoding' }, 'edit.blockEncoding'],
  [{ version: undefined }, 'edit.blockUpdate'],
  [{ why: 'Read-only directory' }, 'Read-only directory'],
])('blocked file case %# reports its reason without presenting save controls', async (delta, why) => {
  source.read.mockResolvedValueOnce({ ...original, ...delta })
  await open()
  expect(content()).toContain(why)
  expect(document.querySelector('textarea')).toBeNull()
  expect(findButton('edit.save')).toBeUndefined()
  expect(store.read).not.toHaveBeenCalled()
})
test('the exact character limit remains editable', async () => {
  source.read.mockResolvedValueOnce({ ...original, content: '한'.repeat(200000) })
  await open()
  expect(input(field).value.length).toBe(200000)
  await type(field, 'shorter')
  expect(button('edit.save').disabled).toBe(false)
})
test('read failure allows retry and aborts the previous request', async () => {
  source.read.mockRejectedValueOnce(new Error('temporary'))
  await open()
  expect(content()).toContain('temporary')
  await click('files.retry')
  expect(source.read.mock.calls[0][1].aborted).toBe(true)
  expect(input(field).value).toBe(original.content)
  expect(content()).not.toContain('temporary')
})
test('an existing draft can recover a missing file, with explicit recreation only', async () => {
  draft = { text: mine, base: original.content, version: 'base' }
  source.read.mockRejectedValueOnce(new RequestFailed('refused', 'deleted', 'not_found'))
  source.write.mockResolvedValueOnce({ state: 'conflict', reason: 'missing' })
  await open()
  expect(input(field).value).toBe(mine)
  await click('edit.save')
  expect(content()).toContain('edit.missingTitle')
  expect(source.write).toHaveBeenCalledOnce()
  await click('edit.recreate')
  expect(source.write).toHaveBeenLastCalledWith({ path, content: mine, version: 'base', recreate: true })
  expect(draft).toBeUndefined()
})
test('a save answered without a version keeps the draft on the phone', async () => {
  const reply = vi.fn().mockResolvedValueOnce(Response.json({ state: 'saved' }))
  const c = { origin: 'https://unit.invalid', token: 'phone', deviceName: 'Test' }
  source.write = files(reply, c, { hostId: 'h', worktreeId: 'w' }).write
  await open()
  await type(field, mine)
  await advance(500)
  await click('edit.save')
  expect(reply).toHaveBeenCalledOnce()
  expect(draft).toEqual({ base: original.content, version: 'base', text: mine })
  expect(content()).toContain('edit.unknown')
  expect(content()).not.toContain('edit.saved')
})
test('a refused save asks for the reason of a save, not of a load, and keeps the text', async () => {
  source.problem = (e, action) => `${action ?? 'load'}: ${e.message}`
  source.write.mockRejectedValueOnce(new RequestFailed('refused', 'locked out', 'locked', 403))
  await open()
  await type(field, mine)
  await click('edit.save')
  expect(content()).toContain('save: locked out')
  expect(input(field).value).toBe(mine)
})
async function conflict(content, server = false) {
  await open(server)
  await type(field, mine)
  await advance(500)
  source.write.mockResolvedValueOnce({ state: 'conflict', reason: 'changed' })
  source.read.mockResolvedValueOnce({ content, version: 'disk' })
  await click('edit.save')
}
test('independent edits are previewed together and saved against the new disk version only on confirmation', async () => {
  await conflict('one\ntwo\nTHREE\n')
  expect(content()).toContain('edit.mergedTitle')
  expect(content()).toContain('ONE')
  expect(content()).toContain('THREE')
  expect(source.write).toHaveBeenCalledOnce()
  await click('edit.saveMerged')
  expect(source.write).toHaveBeenLastCalledWith({ path, version: 'disk', content: 'ONE\ntwo\nTHREE\n' })
  expect(input(field).value).toBe('ONE\ntwo\nTHREE\n')
  expect(draft).toBeUndefined()
})
test('backing out of merge review restores the local edit and its original version', async () => {
  await conflict('one\ntwo\nTHREE\n')
  await click('edit.back')
  expect(input(field).value).toBe(mine)
  expect(draft.version).toBe('base')
  expect(source.write).toHaveBeenCalledOnce()
})
test('discarding an overlapping change takes the latest server version and removes the draft', async () => {
  await conflict('other\ntwo\nthree\n', true)
  expect(content()).toContain('edit.server.clashTitle')
  await click('edit.server.takeDisk')
  expect(content()).toContain('edit.server.tookDisk')
  expect(input(field).value).toBe('other\ntwo\nthree\n')
  expect(draft).toBeUndefined()
  expect(button('edit.save').disabled).toBe(true)
  expect(source.write).toHaveBeenCalledOnce()
})
test('overwriting a clash requires a second confirmation and warns about lost lines', async () => {
  await conflict('other\ntwo\nthree\n')
  await click('edit.overwrite')
  expect(content()).toContain('edit.overwriteLost')
  expect(content()).toContain('other')
  await click('changes.cancel')
  expect(content()).toContain('edit.clashTitle')
  expect(source.write).toHaveBeenCalledOnce()
  await click('edit.overwrite')
  await click('edit.overwrite')
  expect(source.write).toHaveBeenLastCalledWith({ path, content: mine, version: 'disk' })
  expect(input(field).value).toBe(mine)
})
test('in-place overwriting requires explicit approval and retains the original version', async () => {
  source.write.mockResolvedValueOnce({ state: 'conflict', reason: 'in-place' })
  await open(true)
  await type(field, mine)
  await click('edit.save')
  expect(content()).toContain('rf.inPlaceTitle')
  await click('rf.inPlaceSave')
  expect(source.write).toHaveBeenLastCalledWith({ path, content: mine, version: 'base', inPlace: true })
  expect(content()).toContain('edit.server.saved')
})
test('offline, pending and unknown outcomes keep local changes recoverable', async () => {
  phase.kind = 'offline'
  await open()
  await type(field, mine)
  expect(button('edit.save').disabled).toBe(true)
  phase.kind = 'connected'
  await open()
  const reply = pending()
  source.write.mockReturnValueOnce(reply.promise)
  await click('edit.save')
  expect(button('edit.revert').disabled).toBe(true)
  expect(button('edit.save').disabled).toBe(true)
  await act(async () => reply.reject(new RequestFailed('unreachable')))
  expect(content()).toContain('edit.unknown')
  expect(button('edit.save').disabled).toBe(false)
  expect(input(field).value).toBe(mine)
  await advance(500)
  expect(draft.text).toBe(mine)
})
