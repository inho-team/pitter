import { act, renderHook } from '@testing-library/react'
import { test, expect, vi } from 'vitest'
import { createPitterStore, type Tab } from '../src/api/store.js'
import { useFiles } from '../src/chrome/app/useFiles.js'
import { useWorkspace } from '../src/chrome/app/useWorkspace.js'
import { panelTarget, panelWorkspace } from '../src/chrome/panel-routing.js'
import { usePanelState } from '../src/chrome/usePanelState.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

const ref = { hostId: 'h1', worktreeId: 'wt-main' }
test('workspace tools follow the active tab without changing the selected worktree', () => {
  const state = createPitterStore(fakeClient().client).get()
  const from = (tab: Tab) =>
    panelTarget(
      { ...state, selectedWorktree: ref, trees: { h1: sampleTree }, tabs: [tab], activeTabId: tab.id },
      false,
      'threads',
    )
  const id = 't'
  expect(from({ kind: 'file', id, ...ref, path: 'a' })).toEqual(ref)
  expect(from({ kind: 'agent', id, ...ref, agent: 'codex', title: 'chat' })).toEqual(ref)
  expect(
    from({ kind: 'terminal', id, panes: [{ hostId: 'h1', terminalId: 'term-1', title: 'zsh' }], sizes: [1] }),
  ).toEqual(ref)
  for (const roomId of ['channel', 'dm:m1']) expect(from({ kind: 'room', id, roomId, title: 'room' })).toBeUndefined()
  expect(panelTarget({ ...state, selectedWorktree: ref }, true, 'room')).toBeUndefined()
  expect(panelTarget({ ...state, selectedWorktree: ref }, true, 'threads')).toEqual(ref)
})
test('tickets in a room do not replace the worktree preference', () => {
  const owner = {}
  const { result, rerender } = renderHook((room: boolean) => usePanelState(owner, room ? undefined : ref), {
    initialProps: false,
  })
  act(() => result.current.pick('git'))
  rerender(true)
  expect(result.current.rightTab).toBe('tickets')
  act(() => result.current.pick('tickets'))
  rerender(false)
  expect(result.current.rightTab).toBe('git')
})

test('a linked channel and DM stop all Git reads without losing the previous workspace', async ({ onTestFinished }) => {
  vi.useFakeTimers()
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const { client } = fakeClient({ hosts: [connectedHost()], trees: { h1: sampleTree } })
  const store = createPitterStore(client)
  onTestFinished(store.start())
  await vi.advanceTimersByTimeAsync(0)
  store.selectWorktree(ref)
  store.attachTerminal('h1', 'term-1', 'zsh')
  const reads = [vi.spyOn(client.git, 'status'), vi.spyOn(client.git, 'history'), vi.spyOn(client.git, 'branches')]
  const { result } = renderHook(() => useFiles(useWorkspace({ store, version: '0', lang: 'en' })))
  await act(() => vi.advanceTimersByTimeAsync(0))
  for (const read of reads) expect(read).toHaveBeenCalledTimes(1)
  const rooms = ['dev', 'dm:m1'].map((id) => ({ id, name: id, leadId: 'm1', participants: [{ memberId: 'm1', ref }] }))
  act(() => store.syncRooms(rooms))
  for (const room of rooms) {
    act(() => store.openRoom(room.id))
    await act(() => vi.advanceTimersByTimeAsync(15000))
    expect(result.current.rightTab).toBe('tickets')
    expect(result.current.panelRef).toBeUndefined()
    expect(store.get().selectedWorktree).toEqual(ref)
    for (const read of reads) expect(read).toHaveBeenCalledTimes(1)
  }
  expect(panelWorkspace({ h1: [] }, ref).supportsGit).toBe(false)
})

test('without advanced mode the ticket panel starts closed and keeps the choice made here', () => {
  localStorage.removeItem('pitter.panels.v1')
  const view = () => renderHook(() => usePanelState({}, undefined, true, false)).result
  const first = view()
  expect(first.current.collapsed.right).toBe(true)
  act(() => first.current.fold('right', false))
  expect(first.current.collapsed.right).toBe(false)
  expect(view().current.collapsed.right).toBe(false)
  localStorage.removeItem('pitter.panels.v1')
  expect(renderHook(() => usePanelState({}, undefined, true, true)).result.current.collapsed.right).toBe(false)
})
