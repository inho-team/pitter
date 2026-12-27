// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { click, content, render, Empty, route } from './native'
import { connection } from './chat-native'
import { tickets } from './fixture'

const source = { branches: vi.fn() }
const git = { problem: '', loading: false, run: vi.fn() }
vi.mock('../src/ui/use-git', () => ({ useGit: () => source, useChanges: () => git }))
vi.mock('../src/ui/conflicts', () => ({ Conflicts: Empty }))
const cells = () => document.querySelectorAll('[data-row]')

test('ticket sections have separate cells for every ticket and keep the empty state', async () => {
  const { default: Tickets } = await import('../app/tickets')
  connection.lists = { ...connection.lists, tickets }
  await render(<Tickets />)
  expect(cells()).toHaveLength(tickets.length + new Set(tickets.map((ticket) => ticket.status)).size)
  connection.lists = { ...connection.lists, tickets: [] }
  await render(<Tickets />)
  expect(cells()).toHaveLength(0)
  expect(content()).toContain('tickets.empty')
})
test('branch confirmation replaces the list and creation footer until cancelled', async () => {
  const { default: Branches } = await import('../app/branches/[host]/[id]')
  route.params = { host: 'pc', id: 'tree' }
  source.branches.mockResolvedValue([
    { kind: 'local', name: 'main', current: true },
    { kind: 'remote', name: 'origin/main' },
  ])
  await render(<Branches />)
  expect(cells()).toHaveLength(4)
  await click('origin/main')
  expect(cells()).toHaveLength(0)
  expect(content()).not.toContain('branches.create')
  await click('changes.cancel')
  expect(cells()).toHaveLength(4)
  expect(content()).toContain('branches.create')
})
test('a partially staged file exposes both actions in distinct rows', async () => {
  const { default: Changes } = await import('../app/changes/[host]/[id]')
  route.params = { host: 'pc', id: 'tree' }
  git.status = {
    branch: 'main',
    changes: ['staged', 'unstaged'].map((area) => ({ path: 'a.txt', area, status: 'modified' })),
  }
  await render(<Changes />)
  expect(cells()).toHaveLength(4)
  await click('changes.unstageOne a.txt')
  await click('changes.stageOne a.txt')
  expect(git.run.mock.calls).toEqual([[{ op: 'unstage', paths: ['a.txt'] }], [{ op: 'stage', paths: ['a.txt'] }]])
  expect(content()).toContain('changes.commit')
})
