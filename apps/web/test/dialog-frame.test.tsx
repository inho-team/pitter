import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { DialogFrame } from '../src/theme/DialogFrame.js'
import { layers } from '../src/theme/layers.js'

test('a double click that opens the dialog does not close it again', () => {
  const onClose = vi.fn()
  render(
    <I18nProvider lang="en">
      <DialogFrame title="First connection" maxWidth={520} zIndex={layers.nested} onClose={onClose}>
        Check the key
      </DialogFrame>
    </I18nProvider>,
  )
  const backdrop = screen.getByRole('presentation')
  fireEvent.mouseDown(backdrop, { detail: 2 })
  expect(onClose).not.toHaveBeenCalled()
  fireEvent.mouseDown(backdrop, { detail: 1 })
  expect(onClose).toHaveBeenCalledOnce()
})
