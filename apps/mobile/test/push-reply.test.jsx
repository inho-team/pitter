// @vitest-environment jsdom
import React from 'react'
import { test, expect, vi } from 'vitest'
import { content, render, route } from './native'
import { data } from './chat-native'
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
