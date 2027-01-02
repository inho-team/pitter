// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { starter } from '@pitter/protocol'
import { advance, click, content, findButton, input, render, route, type } from './native'
import { connection, live } from './chat-native'
import { hosts } from './fixture'

test('new task supports local presets and hints without a connected agent', async () => {
  const { default: New } = await import('../app/new')
  await render(<New />)
  await type('new.text', 'Fix this')
  expect(content()).toContain('starter.hint')
  expect(findButton('starter.refine')).toBeUndefined()
  await click('draft.starter_autonomy')
  expect(input('new.text').value).toBe('Fix this\n\n' + starter('starter_autonomy').body)
  await click('draft.starter_checkpoint')
  expect(input('new.text').value).toBe('Fix this\n\n' + starter('starter_checkpoint').body)
  // One line would shrink this text on narrow phones and at large text sizes, so the hint wraps.
  const gate = [...document.querySelectorAll('span')].find((x) => x.textContent === 'starter.gate')
  expect(gate?.hasAttribute('data-lines')).toBe(false)
  await click('draft.starter_checkpoint')
  expect(input('new.text').value).toBe('Fix this')
  await click('starter.dismiss')
  expect(content()).not.toContain('starter.hint')
  expect(live.post).not.toHaveBeenCalled()
})

test('mobile ticket refinement changes the editable body only', async () => {
  const { default: Ticket } = await import('../app/ticket/[id]')
  route.params = { id: 'new' }
  connection.session.credentials.origin = 'https://unit.invalid'
  connection.lists = { ...connection.lists, hosts, available: { laptop: ['codex'] } }
  const fetch = vi.fn(async (url) => Response.json(url.endsWith('/refine') ? 'Check login.ts with pnpm test' : {}))
  vi.stubGlobal('fetch', fetch)
  await render(<Ticket />)
  await type('ticket.title', 'Sample')
  await type('ticket.body', 'Improve this')
  await click('draft.starter_checkpoint')
  await click('starter.refine')
  expect(input('ticket.body').value).toBe('Check login.ts with pnpm test\n\n' + starter('starter_checkpoint').body)
  expect(input('ticket.title').value).toBe('Sample')
  expect(fetch.mock.calls.map(([url]) => url)).toEqual([
    'https://unit.invalid/api/v1/templates',
    'https://unit.invalid/api/v1/templates/refine',
  ])
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ text: 'Improve this', language: 'en' })
})

test('a maintenance review keeps its own draft, hidden folder and approval mode', async () => {
  const { default: New } = await import('../app/new')
  const { drafts } = await import('../src/state/device-drafts')
  drafts.set('new', 'unrelated')
  const place = { hostId: 'pc', worktreeId: 'hidden' }
  const reviewTarget = { id: 'memory', name: 'Test', agent: 'codex', model: 'm', place, lines: 100, changed: true }
  const create = vi.fn(async () => ({ hostId: 'pc', sessionId: 'review' }))
  const startOptions = async () => ({ models: [], permissionModes: ['ask', 'full-access'] })
  route.params = { review: reviewTarget.id }
  connection.lists = { ...connection.lists, hosts, available: { pc: ['codex'] } }
  connection.live = { ...live, reviewTarget, startOptions, create }
  try {
    await render(<New />)
    const text = input('new.text').value
    expect(text).toBe('maintenance.memoryRequest')
    expect(findButton('attach.photos')).toBeUndefined()
    expect(findButton('draft.starter_autonomy')).toBeUndefined()
    await type('new.text', 'edited')
    await click('talk.restore')
    expect(input('new.text').value).toBe(text)
    await advance(700)
    await click('new.start')
    expect(create).toHaveBeenCalledExactlyOnceWith({
      ...place,
      text,
      agent: 'codex',
      model: 'm',
      permissionMode: 'ask',
    })
    expect(drafts.get('new')).toBe('unrelated')
  } finally {
    connection.live = live
  }
})

test('assistant shortcut restores the new draft without consuming an existing chat quote', async () => {
  const { default: New } = await import('../app/new')
  const { drafts } = await import('../src/state/device-drafts')
  const { quoteDraft } = await import('../src/ui/composer')
  const quote = quoteDraft({ hostId: 'laptop', sessionId: 'existing' })
  drafts.set(quote, '> earlier')
  drafts.set('new', 'draft')
  route.params = { assistant: '1' }
  const startAssistant = vi.fn(async () => ({ hostId: 'laptop', sessionId: 'fresh' }))
  connection.live = { ...live, startAssistant }
  connection.lists = { ...connection.lists, hosts }
  try {
    await render(<New />)
    expect(input('new.text').value).toBe('draft')
    await advance(700)
    await click('new.start')
    expect(startAssistant).toHaveBeenCalledExactlyOnceWith('laptop', 'draft', [])
    expect(drafts.get('new')).toBe('')
    expect(drafts.get(quote)).toBe('> earlier')
    expect(drafts.pending).toBe(true)
  } finally {
    connection.live = live
  }
})
