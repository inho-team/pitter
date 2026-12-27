import { starter } from '@pitter/protocol'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { TemplateEditor } from '../src/settings/TemplateEditor.js'
import { DraftButton } from '../src/git/DraftButton.js'
import { fakeClient } from './fake-client.js'

test('line changes stay local until Save, reset removes only the project override', async () => {
  const { settings } = fakeClient().client
  const draft = { ...starter('task_request'), body: 'one\ntwo' }
  settings.templates = async () => ({ personal: { task_request: draft } })
  const save = vi
    .spyOn(settings, 'saveTemplate')
    .mockImplementation(async (e) =>
      e.draft ? { project: { task_request: e.draft } } : { personal: { task_request: draft } },
    )
  render(<TemplateEditor host="h" project={{ id: 'a' }} client={settings} />)
  fireEvent.click(screen.getByText('Load drafts'))
  const area = await screen.findByDisplayValue('one two')
  fireEvent.click(screen.getByText('Move line down'))
  expect(screen.getByDisplayValue('two one')).toBe(area)
  fireEvent.change(area, { target: { value: '' } })
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Save'))
  await screen.findByText('Saved')
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ approved: true, scope: 'project', draft: { ...draft, body: '' }, previous: null }),
  )
  fireEvent.click(screen.getByText('Reset scope'))
  await screen.findByDisplayValue('one two')
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ draft: null, previous: { ...draft, body: '' } }))
})
test('a PR starter is inserted only by a click', async () => {
  const { settings } = fakeClient().client
  settings.templates = async () => ({ workspace: { pr_body: { ...starter('pr_body'), body: 'custom' } } })
  const insert = vi.fn()
  render(<DraftButton client={settings} host="h" worktree="w" disabled={false} insert={insert} />)
  const button = await screen.findByText('Append PR draft')
  expect(insert).not.toHaveBeenCalled()
  fireEvent.click(button)
  expect(insert).toHaveBeenCalledWith('custom')
})

test('the draft picker starts on Task request and offers both document presets', async () => {
  const { settings } = fakeClient().client
  settings.templates = async () => ({})
  render(<TemplateEditor host="h" project={{ id: 'a' }} client={settings} />)
  fireEvent.click(screen.getByText('Load drafts'))
  fireEvent.click(await screen.findByRole('button', { name: /Task request/ }))
  expect(await screen.findByRole('option', { name: 'Brief share' })).toBeTruthy()
  fireEvent.click(screen.getByRole('option', { name: 'Structured report' }))
  expect(screen.getByRole('textbox', { name: 'Draft' })).toHaveProperty('value', starter('structured_report').body)
})
