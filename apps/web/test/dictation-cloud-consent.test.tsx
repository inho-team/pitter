import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { SpeechSetup } from '@pitter/protocol'
import { I18nProvider, loadLanguage } from '../src/i18n/index.js'
import { Dictation } from '../src/settings/Dictation.js'
import { fakeClient } from './fake-client.js'

afterEach(() => {
  vi.restoreAllMocks()
})

test.each(['cloud', 'device'] as const)(
  're-enabling a selected %s model respects external audio consent',
  async (where) => {
    const api = fakeClient().client
    const t = await loadLanguage('en')
    const setup: SpeechSetup = {
      enabled: false,
      modelId: 'selected',
      models: [{ id: 'selected', label: 'Selected', where, state: 'ready', recommended: false }],
    }
    api.speech.setup = async () => setup
    const enabled = vi.fn()
    api.speech.manage = async (_, edit) => {
      if (edit.op !== 'enabled') return {}
      enabled(edit.enabled)
      return { setup: { ...setup, enabled: edit.enabled } }
    }
    const consent = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      <I18nProvider lang="en">
        <Dictation id="fixture" api={api} />
      </I18nProvider>,
    )
    const toggle = await screen.findByLabelText<HTMLInputElement>(t('settings.voiceEnabled'))
    const click = async () => {
      await act(async () => {
        fireEvent.click(toggle)
      })
    }
    expect(toggle.checked).toBe(false)
    if (where === 'cloud') {
      await click()
      expect(consent).toHaveBeenCalledWith(t('settings.globalCloud'))
      expect(enabled).not.toHaveBeenCalled()
      expect(toggle.checked).toBe(false)
      consent.mockReturnValue(true)
    }
    await click()
    expect(toggle.checked).toBe(true)
    await click()
    expect(enabled.mock.calls).toEqual([[true], [false]])
    expect(consent).toHaveBeenCalledTimes(where === 'cloud' ? 2 : 0)
  },
)
