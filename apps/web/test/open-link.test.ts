import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { openLink } from '../src/open-link.js'
import { browserUrl, openBrowserUrl } from '../src/terminal/terminal-links.js'

const open = vi.fn()
beforeEach(() => {
  open.mockClear()
  vi.stubGlobal('open', open)
})
afterEach(() => vi.unstubAllGlobals())

test('opens a web address in a new tab', () => {
  expect(openLink('https://example.com/a')).toBe(true)
  expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer')
})

test('drops anything that is not a web address', () => {
  for (const value of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    ' https://example.com',
    'java\nscript:alert(1)',
    'https://me:secret@example.com/a',
    'ms-settings:privacy-microphone',
    undefined,
  ])
    expect(openLink(value), String(value)).toBe(false)
  expect(open).not.toHaveBeenCalled()
})

test('the terminal keeps reading links the same way', () => {
  expect(browserUrl('https://example.com/a')).toBe('https://example.com/a')
  expect(browserUrl('javascript:alert(1)')).toBeUndefined()
  openBrowserUrl('https://example.com/a')
  openBrowserUrl('javascript:alert(1)')
  expect(open).toHaveBeenCalledTimes(1)
})
