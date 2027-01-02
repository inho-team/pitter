// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { click, content, input, openURL, render, route, router, type } from './native'
import { connection } from './chat-native'
import { members, teams, tickets } from './fixture'

test.each([false, true])('ticket details never put raw text in a View (comments: %s)', async (hasComments) => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  const comments = hasComments ? [{ id: 'c1', body: 'Ready', authorName: 'Pitter', createdAt: 1 }] : []
  const ticket = { ...tickets[0], comments }
  route.params = { id: ticket.id }
  connection.lists = { ...connection.lists, tickets: [ticket] }
  await render(<Ticket />)

  const title = Array.from(document.querySelectorAll('[role="header"]')).find((el) => el.textContent === ticket.title)
  // The native test harness renders View as div and Text as span. Even a single space breaks a native View.
  expect(Array.from(title.parentNode.childNodes).some((node) => node.nodeType === Node.TEXT_NODE)).toBe(false)
  expect(content().includes('ticket.comments')).toBe(hasComments)
  expect(content().includes('Pitter · Ready')).toBe(hasComments)
})

test('an assigned ticket reopens its own thread without creating a draft', async () => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  const ticket = { ...tickets[0], thread: { roomId: 'dm:bot', threadId: 'root' } }
  route.params = { id: ticket.id }
  connection.lists = { ...connection.lists, tickets: [ticket] }
  await render(<Ticket />)
  await click('room.thread')
  expect(router.push).toHaveBeenCalledExactlyOnceWith({
    pathname: '/room/[id]',
    params: { id: 'dm:bot', thread: 'root' },
  })
})

test('an unlocked handoff opens the thread returned for this exact ticket', async () => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  const { unlock } = await import('../src/state/admin')
  const ticket = tickets[1]
  route.params = { id: ticket.id }
  connection.session.credentials.origin = 'https://host.test'
  connection.lists = { ...connection.lists, teams: { teams, members }, tickets: [ticket] }
  const thread = { roomId: 'dm:seoha', threadId: 'root' }
  const fetch = vi.fn(async () => Response.json({ tickets: [tickets[0], { ...ticket, thread }] }))
  vi.stubGlobal('fetch', fetch)
  unlock.put({ token: 'temporary', expiresAt: Date.now() + 600000 })
  try {
    await render(<Ticket />)
    await click('ticket.hand ' + members[0].name)
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'https://host.test/api/v1/tickets/' + ticket.id + '/start?delegate=1',
      expect.anything(),
    )
    expect(router.push).toHaveBeenCalledExactlyOnceWith({
      pathname: '/room/[id]',
      params: { id: thread.roomId, thread: thread.threadId },
    })
  } finally {
    unlock.clear()
    vi.unstubAllGlobals()
  }
})

test('a queued ticket cannot be handed off twice', async () => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  const ticket = { ...tickets[1], dispatch: 'waiting' }
  route.params = { id: ticket.id }
  connection.lists = { ...connection.lists, teams: { teams, members }, tickets: [ticket] }
  await render(<Ticket />)
  expect(content()).toContain('ticket.dispatch.waiting')
  expect(content()).not.toContain('ticket.hand')
})

test('only the first occurrence of each pull request gets a numbered button, keeping every comment', async () => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  const link = 'https://github.com/example/project/pull/514'
  const other = 'https://github.com/example/project/pull/635'
  const comments = [link, other, other, 'https://example.invalid/pull/88'].map((body, i) => ({
    id: String(i),
    body,
    createdAt: i,
    authorName: 'Reader ' + i,
  }))
  const ticket = { ...tickets[0], link, comments }
  route.params = { id: ticket.id }
  connection.lists = { ...connection.lists, tickets: [ticket] }
  await render(<Ticket />)
  for (const comment of comments) expect(content()).toContain(comment.authorName + ' · ' + comment.body)
  const labels = Array.from(document.querySelectorAll('button'), (b) => b.getAttribute('aria-label') ?? b.textContent)
  expect(labels.filter((label) => label.startsWith('ticket.openPr'))).toEqual([
    'ticket.openPr 514',
    'ticket.openPr 635',
  ])
  await click('ticket.openPr 514')
  await click('ticket.openPr 635')
  expect(openURL.mock.calls).toEqual([[link], [other]])
})

test.each([
  ['The linked ticket was deleted.', 'ticket.failed The linked ticket was deleted.'],
  ['Fixture unknown technical error EQA514', 'ticket.tryAgain'],
])('ticket edits keep the draft and show only recognized errors: %s', async (message, expected) => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  const ticket = tickets[0]
  route.params = { id: ticket.id }
  connection.session.credentials.origin = 'https://host.test'
  connection.lists = { ...connection.lists, tickets: [ticket] }
  vi.stubGlobal('fetch', async () => Response.json({ code: 'conflict', message }, { status: 409 }))
  await render(<Ticket />)
  await click('ticket.edit')
  await type('ticket.title', 'Changed title')
  await click('ticket.save')
  expect(content()).toContain(expected)
  expect(content()).not.toContain('EQA514')
  expect(input('ticket.title').value).toBe('Changed title')
})

test('a phone reply carries the open question ID and all selected options', async () => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  const question = {
    eventId: 'q',
    askedAt: 1,
    decisions: [{ prompt: 'Where?', options: [{ label: 'Here' }, { label: 'There' }], multi: true }],
  }
  const ticket = { ...tickets[0], status: 'needs_you', question, waitingAsk: 'q' }
  route.params = { id: ticket.id }
  connection.session.credentials.origin = 'https://host.test'
  connection.lists = { ...connection.lists, tickets: [ticket] }
  const fetch = vi.fn(async () => Response.json({ tickets }))
  vi.stubGlobal('fetch', fetch)
  try {
    await render(<Ticket />)
    await click('Here')
    await click('There')
    expect(fetch).not.toHaveBeenCalled()
    await click('ticket.sendAnswer')
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      'https://host.test/api/v1/tickets/' + ticket.id + '/comments',
      expect.anything(),
    )
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ body: 'Where? → Here, There', answerTo: 'q' })
  } finally {
    vi.unstubAllGlobals()
  }
})
