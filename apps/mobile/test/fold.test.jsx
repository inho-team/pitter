// @vitest-environment jsdom
import React, { act } from 'react'
import { test, expect, vi } from 'vitest'
import { render, content } from './native'
const load = vi.fn()
vi.mock('expo', () => ({ requireOptionalNativeModule: load }))
const hinge = { x: 443, y: 0, width: 14, height: 800, vertical: true, separating: true, halfOpened: false }
test('both panes avoid the dividing feature and its eight point margins', async () => {
  const { splitAtHinge } = await import('../src/state/fold')
  expect(splitAtHinge(900, hinge)).toEqual({ left: 435, right: 435, gap: 30 })
  for (const feature of [null, { ...hinge, separating: false }, { ...hinge, vertical: false }, { ...hinge, x: 999 }])
    expect(splitAtHinge(900, feature)).toBeNull()
})
test('a missing module is safe and listeners are removed after unfolding', async () => {
  const { useHinge } = await import('../src/state/fold')
  function Read() {
    return <span>{useHinge()?.x ?? 'none'}</span>
  }
  load.mockReturnValueOnce(null)
  await render(<Read />)
  expect(content()).toBe('none')
  let publish
  const remove = vi.fn()
  load.mockReturnValueOnce({
    addListener: (_, fn) => {
      publish = fn
      return { remove }
    },
  })
  await render(<Read key="installed" />)
  act(() => publish({ hinge }))
  expect(content()).toBe('443')
  act(() => publish({ hinge: null }))
  expect(content()).toBe('none')
  await render(null)
  expect(remove).toHaveBeenCalledOnce()
})
