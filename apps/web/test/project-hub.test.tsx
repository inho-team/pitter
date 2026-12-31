import { fireEvent, render, screen } from '@testing-library/react'
import type { ProjectPreferences } from '@pitter/protocol'
import { expect, test, vi } from 'vitest'
import { I18nProvider } from '../src/i18n/index.js'
import { Projects } from '../src/settings/Projects.js'
import { fakeClient } from './fake-client.js'

function project(id: string, displayName: string, order: number): ProjectPreferences {
  return {
    id,
    git: false,
    groupId: 'apps',
    groupName: 'Studio',
    order,
    values: {
      displayName,
      badgeColor: '#737373',
      setupAgentStartupPolicy: 'start-immediately',
      issueSourcePreference: 'auto',
      forkSyncMode: 'ask',
      externalWorktreeVisibility: null,
      agentWorktreeVisibility: null,
    },
  }
}

function setup(rows: ProjectPreferences[]) {
  const { client } = fakeClient()
  client.settings.projects = async () => rows
  const save = vi.spyOn(client.settings, 'changeProject')
  render(
    <I18nProvider lang="en">
      <Projects client={client.settings} worktrees={client.worktrees} id="host" />
    </I18nProvider>,
  )
  return save
}

test('lists projects in group order and saves only the selected project', async () => {
  const save = setup([project('b', 'Notes', 2), project('a', 'Sketch', 1)])
  const notes = await screen.findByRole('button', { name: 'Notes' })
  expect(screen.getByRole('button', { name: 'Sketch' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByDisplayValue('Sketch')).toBeTruthy()
  fireEvent.click(notes)
  const input = screen.getByDisplayValue('Notes')
  fireEvent.change(input, { target: { value: 'Journal' } })
  save.mockResolvedValueOnce(project('b', 'Journal', 2))
  fireEvent.submit(input.closest('form')!)
  expect(notes.hasAttribute('disabled')).toBe(true)
  expect(save).toHaveBeenCalledWith('host', { id: 'b', updates: { displayName: 'Journal' } })
  expect((await screen.findByRole('button', { name: 'Journal' })).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText('Advanced').closest('details')?.open).toBe(false)
})

test('distinguishes projects with identical names without exposing their ids', async () => {
  setup([project('private-a', 'Notes', 1), project('private-b', 'Notes', 2)])
  const second = await screen.findByRole('button', { name: 'Notes · 2' })
  fireEvent.click(second)
  expect(second.getAttribute('aria-pressed')).toBe('true')
  expect(screen.queryByText(/private-/)).toBeNull()
})

test('does not offer edits when the selected computer has no projects', async () => {
  const save = setup([])
  expect(await screen.findByText('There are no available projects.')).toBeTruthy()
  expect(screen.queryByLabelText('Display name')).toBeNull()
  expect(save).not.toHaveBeenCalled()
})
