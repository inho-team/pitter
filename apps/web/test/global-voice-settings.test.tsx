import { render, screen } from '@testing-library/react'
import { test, expect, vi, afterEach } from 'vitest'
import { voiceDefaults, type VoiceBridge } from '@pitter/protocol'
import { I18nProvider, loadLanguage } from '../src/i18n/index.js'
import { GlobalVoice } from '../src/settings/GlobalVoice.js'
import { pick, picker } from './fields.js'

afterEach(() => {
  vi.restoreAllMocks()
})
test.each(['ko', 'en'] as const)('assistant destination needs consent and keeps cloud disabled in %s', async (lang) => {
  const t = await loadLanguage(lang)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const settings = vi.fn<VoiceBridge['settings']>(async (action) => ({
    options: typeof action === 'object' ? action : voiceDefaults,
    access: true,
    microphone: 'granted',
    registered: false,
  }))
  render(
    <I18nProvider lang={lang}>
      <GlobalVoice
        api={{ settings, onCommand: vi.fn(), reply: vi.fn() }}
        host="h"
        setup={{ enabled: false, models: [] }}
      />
    </I18nProvider>,
  )
  await screen.findByText(t('settings.globalVoice'))
  const label = t('settings.globalDestination')
  const draft = t('settings.globalAssistant')
  expect(picker(label).dataset.value).toBe('cursor')
  pick(label, draft)
  expect(confirm).toHaveBeenCalledWith(t('settings.globalDraftConsent'))
  expect(settings).toHaveBeenCalledTimes(1)
  expect(picker(label).dataset.value).toBe('cursor')
  pick(label, draft)
  await screen.findByText(t('settings.globalDraftHint'))
  expect(settings).toHaveBeenLastCalledWith({ ...voiceDefaults, destination: 'assistant', host: 'h' })
  expect(picker(label).dataset.value).toBe('assistant')
  pick(label, t('settings.globalCursor'))
  await screen.findByText(t('settings.globalReview'))
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(settings).toHaveBeenLastCalledWith({ ...voiceDefaults, host: 'h' })
})
