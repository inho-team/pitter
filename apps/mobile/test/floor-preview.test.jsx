// @vitest-environment jsdom
import React, { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Platform } from 'react-native'
import { previewTarget } from '../src/state/floor-preview'
import { useFloorPreview } from '../src/ui/floor-preview'

let locked, focused, connection, root, streams, peak
const events = {}
vi.mock('expo-router', () => ({ useIsFocused: () => focused }))
vi.mock('react-native', () => ({
  View: ({ children }) => <div>{children}</div>,
  Platform: { OS: 'ios' },
  AppState: {
    currentState: 'active',
    addEventListener: (k, cb) => {
      events[k] = cb
      return { remove: () => delete events[k] }
    },
  },
}))
vi.mock('../src/connection/provider', () => ({ useConnection: () => connection }))
vi.mock('../src/ui/app-lock', () => ({ appLock: { locked: () => locked, subscribe: () => () => {} } }))
vi.mock('../src/ui/browser-view', () => ({
  useBrowser: (page, mode) => {
    expect(mode).toBe('preview')
    useEffect(() => {
      streams.add(page)
      peak = Math.max(peak, streams.size)
      return () => {
        streams.delete(page)
      }
    }, [page])
    return { view: { state: 'live' } }
  },
}))
vi.mock('../src/ui/device-view', () => ({ DeviceView: () => null }))
vi.mock('../src/ui/theme', () => ({ Text: ({ children }) => <span>{children}</span> }))
vi.mock('../src/ui/parts', () => ({ Button: ({ label, onPress }) => <button onClick={onPress}>{label}</button> }))
vi.mock('../src/i18n', () => ({ t: (key) => key }))

const rows = ['a', 'b'].map((key) => ({ key, state: 'working', space: key, chat: { hostId: 'host', sessionId: key } }))
function Cards() {
  const render = useFloorPreview(rows)
  return rows.map((row) => <div key={row.key}>{render(row)}</div>)
}
const show = () => act(async () => root.render(<Cards />))
const click = (i) => act(async () => document.querySelectorAll('button')[i].click())
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true
  Platform.OS = 'ios'
  locked = false
  focused = true
  streams = new Set()
  peak = 0
  const spaces = rows.map((r) => ({
    id: r.space,
    state: 'agent',
    session: r.chat,
    last: { pageId: r.key },
    pages: [{ id: r.key }],
  }))
  connection = {
    session: { kind: 'paired' },
    phase: { kind: 'connected' },
    lists: { browser: { available: true, spaces } },
  }
  root = createRoot(document.body.appendChild(document.createElement('section')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.body.replaceChildren()
  delete globalThis.IS_REACT_ACT_ENVIRONMENT
})

test.each(['ios', 'android'])('subscribes only to events supported on %s', async (os) => {
  Platform.OS = os
  await show()
  expect(typeof events.change).toBe('function')
  expect(typeof events.blur).toBe(os === 'android' ? 'function' : 'undefined')
  if (os === 'android') {
    await click(0)
    await act(async () => events.blur())
    expect(streams.size).toBe(0)
  }
})

test('only the selected card watches, and backgrounding forgets the selection', async () => {
  await show()
  expect(streams.size).toBe(0)
  await click(0)
  expect([...streams]).toEqual(['a'])
  await click(1)
  expect([...streams]).toEqual(['b'])
  expect(peak).toBe(1)
  await act(async () => events.change('background'))
  expect(streams.size).toBe(0)
  await act(async () => events.change('active'))
  expect(streams.size).toBe(0)
  await click(0)
  await click(0)
  expect(streams.size).toBe(0)
})
test.each(['offline', 'locked', 'blur', 'unpaired', 'waiting', 'user', 'unavailable', 'page closed'])(
  'stops on %s',
  async (reason) => {
    await show()
    await click(0)
    const browser = connection.lists.browser
    if (reason === 'offline') connection.phase.kind = 'offline'
    if (reason === 'locked') locked = true
    if (reason === 'blur') focused = false
    if (reason === 'unpaired') connection.session.kind = 'unpaired'
    if (reason === 'unavailable') browser.available = false
    if (reason === 'page closed') browser.spaces[0].pages = []
    if (['waiting', 'user'].includes(reason)) browser.spaces[0].state = reason
    await show()
    expect(streams.size).toBe(0)
  },
)
test('never guesses a page or point, and uses only the matching session', () => {
  const space = connection.lists.browser.spaces[0]
  expect(previewTarget(rows[0], space).point).toBeUndefined()
  expect(previewTarget(rows[0], { ...space, session: rows[1].chat })).toBeUndefined()
  expect(previewTarget(rows[0], { ...space, last: { pageId: 'gone' } })).toBeUndefined()
  // Recorded order-form click from the isolated browser fixture.
  space.last.point = { x: 128, y: 152.875 }
  expect(previewTarget(rows[0], space).point).toEqual({ x: 0.1, y: 152.875 / 800 })
  space.pages[0].passkey = { id: 'request' }
  expect(previewTarget(rows[0], space)).toBeUndefined()
})
