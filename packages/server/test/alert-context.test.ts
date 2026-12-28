import { EventEmitter } from 'node:events'
import { test, expect } from 'vitest'
import { setup, ses } from './alert-fixture.js'

test('observed tree and the current question or result identify a session without forwarding approval text', async () => {
  const { a, sent } = setup(
    {},
    {
      tail: async (s) =>
        s.sessionId === 'q'
          ? [
              {
                kind: 'question',
                id: 'ask',
                revision: 7,
                ask: {
                  questions: [{ id: 'q', text: 'Ship?\nTomorrow?', multi: false, skippable: false, options: [] }],
                  state: 'pending',
                },
              },
            ]
          : s.sessionId === 'a'
            ? [
                {
                  kind: 'approval',
                  id: 'approval',
                  revision: 1,
                  approval: { title: 'secret', detail: 'rm -rf secret', options: [], state: 'pending' },
                },
              ]
            : [{ kind: 'assistant', id: 'result', revision: 2, turnId: 'turn' }],
    },
  )
  const hosts = new EventEmitter()
  a.watchAgents(hosts, new EventEmitter())
  hosts.emit('observed', 'h1', [{ name: 'Demo', worktrees: [{ id: 'w', branch: 'topic' }] }])
  a.onAgents(
    'h1',
    ['q', 'a', 'done'].map((id) => ses(id, 'working')),
  )
  a.onAgents('h1', [
    ses('q', 'attention'),
    { ...ses('a', 'attention'), lastMessage: 'rm -rf secret' },
    { ...ses('done', 'idle'), lastMessage: '**[Tests](https://example.org) passed**', model: 'opus' },
  ])
  await new Promise((resolve) => setImmediate(resolve))
  expect(sent.find((x) => x.session?.sessionId === 'q')).toMatchObject({
    askId: 'ask',
    revision: 7,
    context: { project: 'Demo', branch: 'topic', summary: 'Ship?\nTomorrow?' },
  })
  expect(sent.find((x) => x.session?.sessionId === 'done')).toMatchObject({
    turnId: 'turn',
    context: { agent: 'claude', model: 'opus', summary: 'Tests passed' },
  })
  expect(JSON.stringify(sent)).not.toMatch(/secret|rm -rf/)
})

test('a slow older lookup cannot replace the latest session in a shared worktree', async () => {
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const { a, sent } = setup(
    {},
    {
      tail: async (s) => {
        if (s.sessionId === 'first') await wait
        return []
      },
    },
  )
  a.onAgents('h1', [ses('first', 'working'), ses('second', 'working')])
  a.onAgents('h1', [ses('first', 'idle'), ses('second', 'idle')])
  await new Promise((resolve) => setImmediate(resolve))
  release()
  await new Promise((resolve) => setImmediate(resolve))
  expect(sent.map((x) => x.session?.sessionId)).toEqual(['first', 'second'])
})
