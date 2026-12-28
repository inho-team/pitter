// @vitest-environment jsdom
import React, { act } from 'react'
import { beforeEach, test, expect, vi } from 'vitest'
import { render, advance, content, click, findButton, scrollToOffset, scrollToIndex } from './native'
import { session } from './chat-native'
import { SETTLE_MS } from '../src/state/press'

vi.mock('expo-clipboard', () => ({ setStringAsync: vi.fn() }))
vi.mock('../src/ui/visual', () => ({ Visual: () => null }))

let TalkList
beforeEach(async () => {
  ;({ TalkList } = await import('../src/ui/talk'))
  await advance(SETTLE_MS)
})
const list = (items, more = {}) =>
  render(<TalkList session={session} talk={{ phase: 'live', items, working: true, ...more }} />)
test('a streaming answer keeps its first paragraph mounted as lines wrap and new paragraphs arrive', async () => {
  const answer = { kind: 'assistant', id: 'answer', text: 'First line', revision: 1 }
  await list([answer])
  const first = document.querySelector('[data-row="0"] span')
  expect(first.textContent).toBe(answer.text)
  const text = answer.text + ' more words'.repeat(20) + '\n\nNext paragraph'
  await list([{ ...answer, text, revision: 2 }])
  expect(document.querySelector('[data-row="0"] span')).toBe(first)
  expect(first.textContent).toBe(text.split('\n')[0])
  expect(content()).toContain('Next paragraph')
})

test('response start and latest use distinct targets on the same inverted list', async () => {
  const items = [
    { kind: 'assistant', id: 'earlier', text: 'old' },
    { kind: 'assistant', id: 'last', text: 'new' },
  ]
  await list(items, { working: false })
  const earlier = document.querySelector('[data-row="1"]')
  const el = earlier.parentElement
  act(() => {
    el.scrollTop = 240
    el.dispatchEvent(new Event('scroll'))
  })
  await click('talk.messageActions', earlier)
  expect(findButton('talk.quote')).toBeUndefined()
  await click('talk.toTop', earlier)
  expect(scrollToIndex).toHaveBeenCalledExactlyOnceWith({ index: 1, viewPosition: 1, animated: false })
  expect(scrollToOffset).not.toHaveBeenCalled()
  await click('talk.latest')
  expect(scrollToOffset).toHaveBeenCalledExactlyOnceWith({ offset: 0, animated: false })
  expect(scrollToIndex).toHaveBeenCalledOnce()
  expect(findButton('talk.quote')).toBeUndefined()
})
