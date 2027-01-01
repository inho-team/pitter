import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { LinkDialog } from '../src/mail/LinkDialog.js'

const open = vi.fn()
beforeEach(() => {
  open.mockClear()
  vi.stubGlobal('open', open)
})
afterEach(() => vi.unstubAllGlobals())

const view = (url: string) =>
  render(
    <I18nProvider lang="en">
      <LinkDialog url={url} onClose={() => {}} />
    </I18nProvider>,
  )

test('offers to open a plain web link', () => {
  view('https://example.com/a')
  expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Open this link?')
  expect(screen.getByText('example.com')).toBeTruthy()
  expect(screen.getByText('https://example.com/a')).toBeTruthy()
  screen.getByText('Open in browser').click()
  expect(open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer')
})

test('does not offer to open an address that carries a name', () => {
  view('https://me@example.com/a')
  // It is still a web address, so it keeps the web wording and shows where it goes.
  expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Open this link?')
  expect(screen.getByText('example.com')).toBeTruthy()
  expect(screen.getByText('https://me@example.com/a')).toBeTruthy()
  expect(screen.getByText('Copy address')).toBeTruthy()
  expect(screen.queryByText('Open in browser')).toBeNull()
  expect(open).not.toHaveBeenCalled()
})

test('shows a mail address without an open button', () => {
  view('mailto:me@example.com')
  expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Mail address')
  expect(screen.queryByText('Open in browser')).toBeNull()
})
