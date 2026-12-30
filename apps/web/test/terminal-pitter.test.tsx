import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createMockClient } from '../src/api/mock/index.js'
import { mockTerminalId } from '../src/api/mock/terminal-ids.js'
import { createPitterStore, type Pane, type TerminalTab } from '../src/api/store.js'
import { renamable } from '../src/chrome/tab-menu.js'
import { useTitleEditor } from '../src/terminal/PaneDialogs.js'
import { useChatFeed } from '../src/terminal/use-chat-feed.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient } from './fake-client.js'

const main: Pane = { hostId: 'mac', terminalId: mockTerminalId(1), title: 'zsh · st', worktreeId: 'k-main' }
const wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider lang="en">{children}</I18nProvider>
const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

test('an agent terminal probes its bound session and reads it on switching to chat', async () => {
  const client = createMockClient(false, {
    working: false,
    items: [{ kind: 'user', id: 'a', revision: 0, text: 'hello' }],
  })
  const store = createPitterStore(client)
  store.start()
  await flush()
  const send = vi.spyOn(client, 'send')
  const { result, rerender } = renderHook((pane: Pane) => useChatFeed(store, pane, true, false), {
    initialProps: main,
    wrapper,
  })
  await waitFor(() => expect(result.current.target?.agent).toBe('codex'))
  const { sessionId, incarnation, agent } = result.current.target!
  rerender({ ...main, chat: { sessionId, incarnation, agent } })
  await waitFor(() => expect(result.current.view?.items).toMatchObject([{ text: 'hello' }]))
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'terminal.chat', terminalId: main.terminalId, action: { kind: 'probe' } }),
  )
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'terminal.chat',
      action: expect.objectContaining({ kind: 'read', binding: { sessionId, incarnation } }),
    }),
  )
})

test.each([
  ['krill:shell', true, true],
  ['krill:agent-invalid', true, true],
  ['legacy', true, false],
  ['ssh:session', true, false],
  [main.terminalId, false, false],
] as const)(
  'terminal %s (local %s) has no chat and only local Pitter titles are editable',
  async (terminalId, isLocal, editable) => {
    const fake = fakeClient({ hosts: [connectedHost({ id: 'mac', isLocal })] })
    const store = createPitterStore(fake.client)
    store.start()
    await flush()
    store.attachTerminal('mac', terminalId, 'shell')
    const pane = { ...main, terminalId }
    const tab = store.get().tabs[0] as TerminalTab
    const { result } = renderHook(
      () => {
        useChatFeed(store, pane, true, false)
        return useTitleEditor(store, pane, tab, true, true, vi.fn(), vi.fn())
      },
      { wrapper },
    )
    await flush()
    expect(fake.sent.some((m) => m.type === 'terminal.chat')).toBe(false)
    expect(result.current.canEdit).toBe(editable)
    expect(renamable(store, tab)).toBe(editable)
    if (!editable) {
      await expect(store.renameTerminal(pane, 'bad')).rejects.toThrow()
      await expect(store.setPaneTitle(pane, 'bad')).rejects.toThrow()
      expect(fake.renamed).toEqual([])
      expect(fake.sent.some((m) => m.type === 'terminal.setPaneTitle')).toBe(false)
    }
  },
)

test('tab and pane titles save independently and clearing each restores automatic naming', async () => {
  const client = createMockClient()
  const store = createPitterStore(client)
  store.start()
  await flush()
  store.attachTerminal(main.hostId, main.terminalId, main.title, main.worktreeId)
  const current = () => (store.get().tabs.find((t) => t.kind === 'terminal') as TerminalTab).panes[0]!
  await store.renameTerminal(main, 'Tests')
  expect(current().title).toBe('Tests')
  await store.setPaneTitle(main, 'Output')
  expect(current()).toMatchObject({ title: 'Tests', paneTitle: 'Output' })
  await store.setPaneTitle(main, '')
  expect(current().paneTitle).toBeUndefined()
  await store.renameTerminal(main, '')
  expect(current().title).toBe(main.title)
})
