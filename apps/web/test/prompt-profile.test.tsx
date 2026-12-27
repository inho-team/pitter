import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { DEFAULT_ASSISTANT, type PromptProfile } from '@pitter/protocol'
import { I18nProvider } from '../src/i18n/index.js'
import { PromptProfileField } from '../src/team/PromptProfileField.js'

test('the assistant preview reflects shared edits and reset without private input', async () => {
  const profile: PromptProfile = {
    id: 'gpt',
    version: 1,
    adapter: 'Original',
    match: { engines: ['codex'] },
    instructionFile: 'AGENTS.md',
    hash: 'abc',
  }
  const client = {
    list: async () => [profile],
    save: vi.fn(async (_id: string, adapter: string | null) => ({ ...profile, adapter: adapter ?? profile.adapter })),
  }
  const d = { ...DEFAULT_ASSISTANT, model: null, teamIds: [], instructions: 'Short replies.' }
  const { container } = render(
    <I18nProvider lang="en">
      <PromptProfileField client={client} id="assistant" d={d} setD={() => {}} />
    </I18nProvider>,
  )
  fireEvent.click(await screen.findByText(/Model profile/))
  fireEvent.click(screen.getByText(/Preview next conversation/))
  const preview = () => container.querySelector('pre')?.textContent
  expect(preview()).toContain('Short replies.')
  expect(preview()).not.toContain('[Pitter memory JSON]')
  fireEvent.change(screen.getByLabelText(/Guidance shared/), { target: { value: 'Updated' } })
  fireEvent.click(screen.getByText('Save shared guidance'))
  await waitFor(() => expect(preview()).toContain('Updated'))
  fireEvent.click(screen.getByText('Restore default'))
  await waitFor(() => expect(preview()).toContain('Original'))
  expect(client.save).toHaveBeenLastCalledWith('gpt', null)
})
