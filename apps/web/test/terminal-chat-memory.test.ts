import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore, type TerminalTab, usePitter } from '../src/api/store.js'
import { useTerminalChat } from '../src/terminal/TerminalChat.js'
import { mockTerminalId } from '../src/api/mock/terminal-ids.js'
import { connectedHost, fakeClient } from './fake-client.js'

const conversation = { agent: 'codex', sessionId: 's', incarnation: 'run', status: 'idle' } as const
function rig(readLine?: () => string | undefined) {
  const hosts = ['left', 'right'].map((id) => connectedHost({ id }))
  const fake = fakeClient({ hosts })
  const store = createPitterStore(fake.client)
  store.start()
  const request = vi.spyOn(store, 'terminalChat').mockResolvedValue(conversation)
  for (const host of hosts) store.attachTerminal(host.id, mockTerminalId(1), 'zsh')
  const mount = (index: number) =>
    renderHook(() => {
      const tab = usePitter(store, (s) => s.tabs[index]) as TerminalTab
      return useTerminalChat(store, tab.panes[0]!, true, false, readLine)
    })
  return { store, request, mount, fake }
}

test('keeps drafts apart when switching between two hosts with the same name and run ID, and clears only the closed pane', async () => {
  const { store, mount, fake } = rig()
  const left = mount(0)
  const right = mount(1)
  await waitFor(() => expect(left.result.current.target && right.result.current.target).toBeTruthy())
  for (let i = 0; i < 20; i++) {
    act(() => left.result.current.toggle())
    if (i === 0) act(() => left.result.current.draft.setText('left'))
    expect(right.result.current.open).toBe(false)
  }
  act(() => right.result.current.toggle())
  act(() => right.result.current.draft.setText('right'))
  left.result.current.memory.saveReading({ identity: conversation, source: undefined, top: 620 })
  expect(right.result.current.memory.reading).toBeUndefined()
  left.unmount()
  right.unmount()
  const pane = { hostId: 'left', terminalId: mockTerminalId(1), title: 'zsh' }
  expect(store.terminalMemory(pane).draft?.text).toBe('left')
  expect(store.terminalMemory(pane).reading?.top).toBe(620)
  expect(fake.sent).toHaveLength(0)
  store.closeTerminal(pane)
  store.attachTerminal('left', mockTerminalId(1), 'zsh')
  expect(store.terminalMemory(pane).draft).toBeUndefined()
  expect(store.terminalMemory(pane).reading).toBeUndefined()
  expect(store.terminalMemory({ ...pane, hostId: 'right' }).draft?.text).toBe('right')
})

test.each([true, false])(
  'reopening a pane while sending waits for the response and prevents a duplicate send (success %s)',
  async (success) => {
    const { mount, request } = rig()
    const first = mount(0)
    await waitFor(() => expect(first.result.current.target).toBeTruthy())
    act(() => first.result.current.toggle())
    await waitFor(() => expect(first.result.current.blocked).toBe(false))
    act(() => first.result.current.draft.setText('just once'))
    let finish!: () => void
    request.mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          finish = () => (success ? resolve(conversation) : reject(new Error()))
        }),
    )
    await act(async () => {
      void first.result.current.send('just once', [], true)
    })
    first.unmount()
    const next = mount(0)
    expect(next.result.current.blocked).toBe(true)
    await act(async () => finish())
    await waitFor(() => expect(next.result.current.view).toBeTruthy())
    expect(next.result.current.draft.text).toBe(success ? '' : 'just once')
    expect(next.result.current.failed).toBe(success ? false : 'delivery')
    expect(next.result.current.blocked).toBe(!success)
    expect(request.mock.calls.filter(([, a]) => a.kind === 'send')).toHaveLength(1)
    next.unmount()
  },
)

test('opening the chat carries a line once and undo restores the draft without submitting', async () => {
  const read = vi.fn(() => '이거 고쳐 줘')
  const { mount, request } = rig(read)
  const tab = mount(0)
  await waitFor(() => expect(tab.result.current.target).toBeTruthy())
  act(() => tab.result.current.draft.setText('saved'))
  act(() => tab.result.current.toggle())
  expect(tab.result.current.draft.text).toBe('saved\n이거 고쳐 줘')
  act(() => expect(tab.result.current.draft.undoCarry()).toBe(true))
  expect(tab.result.current.draft.text).toBe('saved')
  act(() => tab.result.current.toggle())
  expect(read).toHaveBeenCalledTimes(1)
  expect(request.mock.calls.some(([, cmd]) => cmd.kind === 'send')).toBe(false)
  tab.unmount()
})
