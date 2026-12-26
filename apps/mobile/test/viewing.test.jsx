// @vitest-environment jsdom
import React from 'react'
import { expect, test, vi } from 'vitest'
import { advance, render, transition } from './native'
import { useViewing } from '../src/ui/use-viewing'

const live = { post: vi.fn() }
vi.mock('../src/connection/provider', () => ({ useConnection: () => ({ live, phase: { kind: 'connected' } }) }))

test('native viewing renews only in the foreground and stops when the screen closes', async () => {
  function Screen() {
    useViewing('h', 's')
    return null
  }
  await render(<Screen />)
  await advance(15000)
  await transition('background')
  await advance(60000)
  await transition('active')
  await render(null)
  expect(live.post.mock.calls.map(([m]) => m)).toEqual(
    [true, true, false, true, false].map((on) => ({ v: 1, type: 'screen.viewing', hostId: 'h', sessionId: 's', on })),
  )
})
