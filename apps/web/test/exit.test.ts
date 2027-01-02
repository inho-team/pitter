import { afterEach, expect, test, vi } from 'vitest'
import { cancelExit, dismissAfterExit, isShowing } from '../src/theme/exit.js'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

test('a dialog stops counting as shown once it starts to close, and counts again when reopened', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  document.body.innerHTML = '<div id="root"><div role="dialog"></div></div>'
  const root = document.getElementById('root')!
  root.animate = () => ({ cancel: () => undefined, finished: new Promise(() => undefined) }) as unknown as Animation
  const dismiss = vi.fn()
  expect(isShowing('[role="dialog"]')).toBe(true)
  dismissAfterExit(root, dismiss)
  expect(dismiss).not.toHaveBeenCalled()
  expect(isShowing('[role="dialog"]')).toBe(false)
  cancelExit(root)
  expect(isShowing('[role="dialog"]')).toBe(true)
})
