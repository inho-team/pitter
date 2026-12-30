import { koreanText } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import type { LocalProvider } from '../src/agents/local-provider.js'
import { create, open } from './agent-socket.js'

const chat = { ...create, agent: 'codex' }
function fixture() {
  const t = open()
  const { store, providers } = t.options
  const codex: LocalProvider = providers.find((p) => p.id === 'codex')!
  const models = codex.models!
  codex.models = async () =>
    (await models()).map((m) => ({
      ...m,
      efforts: ['low', 'high'].map((value) => ({ value, label: value })),
    }))
  const enable = (rememberCodexChatPicks: boolean) => store.setSetting('pitter.settings', { rememberCodexChatPicks })
  const edit = async (sessionId: string, key: 'model' | 'effort', value: string) => {
    await vi.waitFor(() => expect(t.sessions.state('h', sessionId).working).toBe(false))
    await t.send({ v: 1, type: 'agent.setOption', hostId: 'h', sessionId, key, value, reqId: key })
  }
  const next = async (reqId: string) => {
    const id = await t.created({ ...chat, reqId, model: undefined, effort: undefined })
    await vi.waitFor(() => expect(t.calls.mock.calls.some(([turn]) => turn.sessionId === id)).toBe(true))
    return t.calls.mock.calls.find(([turn]) => turn.sessionId === id)![0]
  }
  return { ...t, store, enable, edit, next }
}

test('ordinary Codex picks survive option edits and yield to launch defaults', async () => {
  const { created, enable, edit, next, send, viewer, store } = fixture()
  await created({ ...chat, reqId: 'off', model: 'next' })
  expect((await next('untouched')).model).toBeUndefined()
  enable(true)
  const id = await created({ ...chat, model: 'next', effort: 'high' })
  expect(await next('saved')).toMatchObject({ model: 'next', effort: 'high' })
  await edit(id, 'model', 'first')
  expect(await next('model')).toMatchObject({ model: 'first', effort: undefined })
  await edit(id, 'effort', 'low')
  await send({ v: 1, type: 'agent.options', hostId: 'h', agent: 'codex', reqId: 'menu' })
  expect(viewer.got.at(-1)).toMatchObject({ current: { model: 'first', effort: 'low' } })
  enable(false)
  await edit(id, 'model', 'next')
  expect(await next('disabled')).toMatchObject({ model: 'first', effort: 'low' })
  store.setSetting('localLaunch', { agents: [{ id: 'codex', enabled: true, model: 'next', effort: 'high' }] })
  expect(await next('launch')).toMatchObject({ model: 'next', effort: 'high' })
})

test('member and assistant choices cannot change ordinary Codex defaults', async () => {
  const { teams, created, enable, edit, next } = fixture()
  enable(true)
  await created({ ...chat, model: 'first', effort: 'low' })
  const memberId = teams.createMember({ name: 'Member', engine: 'codex' }).members[0]!.id
  const member = await created({ ...chat, reqId: 'member', model: 'next', memberId })
  await edit(member, 'effort', 'high')
  const assistant = await created({ ...chat, reqId: 'assistant' })
  await teams.assistant.start(async () => ({ hostId: 'h', worktreeId: 'w', sessionId: assistant }))
  await edit(assistant, 'model', 'next')
  expect(await next('ordinary')).toMatchObject({ model: 'first', effort: 'low' })
})

test('the new chat menu and the provider agree when a saved model disappears', async () => {
  const { created, enable, options, next, send, viewer } = fixture()
  enable(true)
  await created({ ...chat, model: 'next', effort: 'high' })
  await send({ v: 1, type: 'agent.options', hostId: 'h', agent: 'codex', reqId: 'menu' })
  expect(viewer.got.at(-1)).toMatchObject({
    models: [
      { id: 'first', isDefault: false },
      { id: 'next', isDefault: true, defaultEffort: 'high' },
    ],
  })
  const codex = options.providers.find((p) => p.id === 'codex')!
  const models = codex.models
  codex.models = async () => (await models()).filter((m) => m.id !== 'next')
  expect((await next('fallback')).model).toBeUndefined()
})

test('another host and a rejected edit cannot replace a local choice', async () => {
  const { created, enable, edit, next } = fixture()
  enable(true)
  const id = await created({ ...chat, model: 'next', effort: 'high' })
  await expect(created({ ...chat, hostId: 'remote', model: 'first' })).rejects.toThrow()
  await expect(edit(id, 'model', 'removed')).rejects.toThrow()
  expect(await next('ordinary')).toMatchObject({ model: 'next', effort: 'high' })
  expect((await fixture().next('other')).model).toBeUndefined()
})

test('a failed preference write still acknowledges the chat and explains how to retry', async () => {
  const { created, store, enable, viewer, watcher } = fixture()
  enable(true)
  const write = store.setSetting
  vi.spyOn(store, 'setSetting').mockImplementation((key, value) => {
    if (key === 'localCodexChatPicks') throw Error('disk full')
    write(key, value)
  })
  const id = await created({ ...chat, model: 'next' })
  expect(watcher.find('h', id)?.model).toBe('next')
  const error = viewer.got.find((m) => m.type === 'error')
  expect(error?.code).toBe('settings_write_failed')
  expect(koreanText(error!.message)).toContain('다시 선택해')
})
