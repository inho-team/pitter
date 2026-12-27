import { act, renderHook } from '@testing-library/react'
import { test, expect } from 'vitest'
import { createPitterStore, type Tab } from '../src/api/store.js'
import { panelTarget } from '../src/chrome/panel-routing.js'
import { usePanelState } from '../src/chrome/usePanelState.js'
import { fakeClient, sampleTree } from './fake-client.js'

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
