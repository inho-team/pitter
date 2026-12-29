// @vitest-environment jsdom
import React from 'react'
import { test, expect, vi } from 'vitest'
import { click, content, findButton, render, route } from './native'
import { connection, data } from './chat-native'
vi.mock('../src/ui/ask', () => ({ AskCard: ({ item }) => <span>{item.id}</span> }))
test('reply selects only the requested pending card and never substitutes another one', async () => {
  const { default: Reply } = await import('../app/reply/[host]/[id]')
  route.params = { host: 'host', id: 'session', askId: 'second-card' }
  data.talk = {
    phase: 'live',
    items: ['first-card', 'second-card'].map((id) => ({
      id,
      kind: 'question',
      revision: 1,
      ask: { state: 'pending', questions: [] },
    })),
  }
  await render(<Reply />)
  expect(content()).toContain('second-card')
  expect(content()).not.toContain('first-card')
  data.talk.items.pop()
  await render(<Reply />)
  expect(content()).toContain('ask.gone')
  expect(content()).toContain('ask.newerHelp')
  expect(content()).not.toContain('first-card')
})

test('a handoff marker closes the original reply even if its pending snapshot arrives late', async () => {
  const { default: Reply } = await import('../app/reply/[host]/[id]')
  route.params = { host: 'host', id: 'session', askId: 'approval' }
  const approval = { id: 'approval', kind: 'approval', revision: 1, approval: { state: 'pending', options: [] } }
  const marker = { kind: 'handoff', handoff: { from: { sessionId: 'source' }, to: { sessionId: 'session' } } }
  data.talk = { phase: 'live', items: [approval, marker] }
  await render(<Reply />)
  expect(content()).toContain('approval')
  data.talk.items.push({ kind: 'handoff', handoff: { from: { sessionId: 'session' }, to: { sessionId: 'next' } } })
  await render(<Reply />)
  expect(content()).toContain('ask.gone')
  expect(content()).not.toContain('approval')
})

test('a finished question stays on screen with its result', async () => {
  const { default: Reply } = await import('../app/reply/[host]/[id]')
  route.params = { host: 'host', id: 'session', askId: 'done-card' }
  data.talk = {
    phase: 'live',
    items: [{ id: 'done-card', kind: 'question', revision: 2, ask: { state: 'resolved', questions: [] } }],
  }
  await render(<Reply />)
  expect(content()).toContain('ask.gone')
  expect(content()).toContain('ask.goneHelp')
  expect(content()).toContain('done-card')
})

test('a waiting question shows what led to it and opens the changes of its own chat', async () => {
  const { default: Reply } = await import('../app/reply/[host]/[id]')
  const { openChanges } = await import('../src/ui/parts')
  route.params = { host: 'host', id: 'session', askId: 'ask' }
  const tool = (id, input) => ({ id, kind: 'tool', tool: { name: 'Bash', input, state: 'done', output: id + ' log' } })
  data.talk = {
    phase: 'live',
    items: [
      tool('old', 'earlier turn'),
      { id: 'u', kind: 'user', text: 'Ship it' },
      { id: 'a', kind: 'assistant', text: 'Tests **pass**. Ready to push.' },
      tool('t', 'pnpm test'),
      { id: 'ask', kind: 'approval', revision: 1, approval: { state: 'pending', options: [] } },
      tool('later', 'after the question'),
    ],
  }
  await render(<Reply />)
  expect(content()).toContain('Tests pass. Ready to push.')
  // Without a known project there is nothing to compare.
  expect(findButton('changes.open')).toBeUndefined()
  await click('talk.tools 1')
  expect(content()).toContain('t log')
  expect(content()).not.toMatch(/old log|later log/)
  const lists = connection.lists
  const worktree = { id: 'w', branch: 'main', terminals: [] }
  connection.lists = {
    ...lists,
    sessions: {
      host: [{ hostId: 'host', sessionId: 'session', worktreeId: 'w', agent: 'claude', status: 'attention' }],
    },
    trees: { host: { repos: [{ id: 'r', name: 'app', worktrees: [worktree] }] } },
  }
  await render(<Reply />)
  await click('changes.open')
  expect(openChanges).toHaveBeenCalledWith('host', 'w')
  connection.lists = lists
})

test('an old reply link returns to connection after unpairing', async () => {
  const { default: Reply } = await import('../app/reply/[host]/[id]')
  route.params = { host: 'host', id: 'session' }
  connection.session = { kind: 'unpaired' }
  const read = vi.spyOn(await import('../src/connection/provider'), 'useTalk')
  await render(<Reply />)
  expect(content()).toBe('/connect')
  expect(read).not.toHaveBeenCalled()
})
