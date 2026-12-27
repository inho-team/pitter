// @vitest-environment jsdom
import React from 'react'
import { expect, test } from 'vitest'
import { content, render, route } from './native'
import { connection } from './chat-native'
import { tickets } from './fixture'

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
