import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { VoiceSetup } from '../src/voice/VoiceSetup.js'
import { fakeClient } from './fake-client.js'

test.each(['accepted', 'failed'])('a dismissed model picker ignores a late %s download', async (outcome) => {
  const { speech } = fakeClient()
  const pending = Promise.withResolvers<void>()
  speech.download = vi.fn(() => pending.promise)
  const refresh = vi.spyOn(speech, 'setup')
  const onChange = vi.fn()
  const onError = vi.fn()
  const ui = render(
    <I18nProvider lang="en">
      <VoiceSetup
        speech={speech}
        hostId="fixture"
        lang="en"
        setup={{
          enabled: false,
          models: [{ id: 'm', label: 'Local', where: 'device', state: 'none', recommended: false }],
        }}
        onChange={onChange}
        onError={onError}
        onDismiss={() => ui.unmount()}
      />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Local Download' }))
  expect(speech.download).toHaveBeenCalledExactlyOnceWith('fixture', 'm')
  fireEvent.mouseDown(document.body)
  expect(screen.queryByRole('dialog')).toBeNull()
  await act(async () => {
    if (outcome === 'accepted') pending.resolve()
    else pending.reject(new Error('offline'))
  })
  expect(refresh).not.toHaveBeenCalled()
  expect(onChange).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
})
