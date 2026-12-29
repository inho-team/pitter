// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { advance, alert, click, content, findButton, render, transition, type } from './native'
import { connection } from './chat-native'
import Projects from '../app/remote-projects'

const credentials = { origin: 'https://example.com', token: 'unit' }
const grant = { id: 'one/two', name: 'Computer', project: 'Notes', role: 'caller' }
async function setup(capabilities, ...results) {
  connection.session = { kind: 'paired', credentials }
  const requests = []
  const replies = [{ grants: [{ ...grant, capabilities }] }, ...results]
  vi.stubGlobal('fetch', async (url, init) => {
    requests.push({ url, body: init.body && JSON.parse(init.body), auth: init.headers.authorization })
    const value = replies.shift()
    if (!value) throw Error('private details')
    return { ok: true, json: async () => value }
  })
  await render(<Projects />)
  return requests
}

test('a disconnected terminal resumes on demand without replaying a command', async () => {
  const open = { open: true, output: '\x1b[32mready\x1b[0m' }
  const requests = await setup(
    ['terminal'],
    { open: false, output: '' },
    open,
    null,
    { ...open, output: 'finished' },
    open,
  )
  expect(content()).toContain('Computer')
  expect(content()).toContain('Notes')
  expect(findButton('floor.chat')).toBeUndefined()
  await click('floor.terminal')
  await click('remote.startTerminal')
  expect(content()).toContain('ready')
  expect(content()).not.toContain('[32m')
  await type('remote.command', 'pwd')
  await click('remote.run')
  expect(content()).not.toContain('private details')
  await advance(5000)
  expect(requests).toHaveLength(4)
  await click('remote.reconnect')
  expect(content()).toContain('finished')
  expect(requests[3]).toMatchObject({
    auth: 'Bearer unit',
    url: 'https://example.com/api/v1/execution/one%2Ftwo/command',
    body: { op: 'terminal.input', data: 'pwd\r', requestId: expect.any(String) },
  })
  expect(requests[3].body.requestId).not.toBe(requests[2].body.requestId)
  expect(requests[4].body).toEqual({ op: 'terminal.read' })
  await transition('background')
  await advance(5000)
  expect(requests).toHaveLength(5)
  await transition('active')
  expect(requests[5].body).toEqual({ op: 'terminal.read' })
})

test('chat starts with the selected agent and asks before allowing a tool once', async () => {
  const item = {
    id: 'ask',
    kind: 'approval',
    revision: 3,
    approval: {
      state: 'pending',
      title: 'Open file',
      detail: 'notes.txt',
      options: [
        { id: 'always', intent: 'allow_always', label: 'Always' },
        { id: 'once', intent: 'allow_once', label: 'Once' },
      ],
    },
  }
  const chat = { open: true, working: true, items: [item] }
  const requests = await setup(
    ['chat'],
    { open: false, working: false, items: [] },
    chat,
    { ...chat, working: false, items: [{ id: 'reply', kind: 'assistant', text: 'Done' }] },
    chat,
  )
  expect(findButton('floor.terminal')).toBeUndefined()
  await click('floor.chat')
  await click('Antigravity')
  await type('remote.message', 'Review')
  await click('talk.send')
  expect(requests[2].body).toMatchObject({ op: 'chat.start', agent: 'antigravity', text: 'Review' })
  expect(content()).toContain('Open file')
  expect(content()).toContain('notes.txt')
  expect(content()).not.toContain('Always')
  await click('remote.allowOnce')
  expect(requests[3].body).toMatchObject({ op: 'chat.approve', itemId: 'ask', revision: 3, optionId: 'once' })
  expect(content()).toContain('Done')
  await type('remote.message', 'Continue')
  await click('talk.send')
  expect(requests[4].body).toMatchObject({ op: 'chat.send', text: 'Continue' })
})

test('revoking access removes the controls, and returning to the list stops polling', async () => {
  const requests = await setup(['chat'], { open: true, working: false, items: [] }, null, { grants: [] })
  await click('floor.chat')
  expect(findButton('talk.send')).toBeDefined()
  await advance(1600)
  expect(findButton('talk.send')).toBeUndefined()
  expect(content()).toContain('remote.offline')
  await click('remote.choose')
  expect(content()).toContain('remote.empty')
  await advance(5000)
  expect(requests).toHaveLength(4)
})

test('the terminal remains open until the user confirms closing it', async () => {
  const requests = await setup(['terminal'], { open: true, output: 'ready' })
  await click('floor.terminal')
  await click('term.end')
  expect(alert).toHaveBeenCalledWith('term.endTitle', 'term.endHelp', [
    expect.objectContaining({ style: 'cancel' }),
    expect.objectContaining({ style: 'destructive', onPress: expect.any(Function) }),
  ])
  expect(requests).toHaveLength(2)
})
