import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { WorkBoardPane, boardCards, dropOrder } from '../src/chrome/WorkBoardPane.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, fakeClient, sampleTree, summary } from './fake-client.js'

test('board keeps main and child cards, rolls up attention and moves by drag or select', async () => {
  const tree = structuredClone(sampleTree)
  tree[0]!.worktrees[1]!.parentId = 'wt-main'
  const fake = fakeClient({ hosts: [connectedHost()], trees: { h1: tree } })
  const move = vi.spyOn(fake.client.worktrees, 'move')
  const store = createPitterStore(fake.client)
  store.start()
  await store.refreshTree('h1')
  fake.emit({
    v: 1,
    type: 'agents.changed',
    hostId: 'h1',
    sessions: [summary({ worktreeId: 'wt-tabs', status: 'attention' })],
    available: [],
  })
  const view = render(
    <I18nProvider lang="en">
      <WorkBoardPane store={store} />
    </I18nProvider>,
  )
  expect(screen.getAllByRole('group')).toHaveLength(4)
  const cards = screen.getAllByRole('article')
  expect(cards).toHaveLength(2)
  expect(cards[0]?.querySelector('[data-status=attention]')).toBeTruthy()
  fireEvent.dragStart(cards[0]!)
  await act(async () => {
    fireEvent.drop(view.container.querySelector('[data-column=review]')!)
  })
  expect(move).toHaveBeenCalledWith('h1', { worktree: 'wt-main', status: 'review', order: 0 })
  await act(async () => {
    fireEvent.change(screen.getAllByRole('combobox')[1]!, { target: { value: 'done' } })
  })
  expect(move).toHaveBeenCalledWith('h1', { worktree: 'wt-tabs', status: 'done', order: 0 })
})
test('orders before the first card, between cards and across hosts with identical worktree IDs', () => {
  const cards = boardCards({ a: sampleTree, b: sampleTree })
  expect(new Set(cards.map((c) => c.id)).size).toBe(4)
  expect(dropOrder(cards, cards[3]!.id, 'todo', cards[0]!.id)).toBe(-1)
  expect(dropOrder(cards, cards[3]!.id, 'todo', cards[1]!.id)).toBe(0.5)
  expect(dropOrder(cards, cards[0]!.id, 'todo')).toBe(4)
})
