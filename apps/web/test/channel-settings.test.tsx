import { fireEvent, render, screen, within, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { DEFAULT_PERSONALITY } from '@pitter/protocol'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient } from './fake-client.js'

async function setup() {
  const fake = fakeClient()
  const ref = { hostId: 'h1', worktreeId: 'main' }
  for (const [id, role] of [
    ['Ann', 'Writer'],
    ['Kim', 'Developer'],
  ] as const)
    fake.teams.members.push({
      id,
      name: id,
      role,
      engine: 'claude',
      personality: DEFAULT_PERSONALITY,
      instructions: '',
      color: '#123456',
      createdAt: 1,
    })
  fake.teams.teams.push({
    id: 't',
    name: 'Docs',
    memberIds: ['Kim'],
    leadId: 'Kim',
    workflow: 'review',
    pickUp: 'label',
    defaultSpace: ref,
    color: 'purple',
    owns: '',
    createdAt: 1,
  })
  const data = await fake.client.channels.act({
    kind: 'room',
    room: {
      name: 'Project',
      teamIds: [],
      botIds: ['Ann'],
      leadId: 'Ann',
      participants: [{ memberId: 'Ann', ref: null }],
    },
  })
  const save = vi.spyOn(fake.client.channels, 'act')
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <App store={store} version="0" renderTab={() => null} />
    </I18nProvider>,
  )
  const settings = await screen.findByTitle('Channel settings')
  const bar = document.querySelector('.room-meta')
  expect(bar).toBeTruthy()
  expect(bar?.textContent).not.toContain('Worktree · 0')
  fireEvent.click(settings)
  return { fake, store, save, ref, id: data.rooms[0]!.id }
}

test('selected bots stay above the team list during search and team selection', async () => {
  await setup()
  const panel = within(document.querySelector<HTMLElement>('[data-region="right"]')!)
  const expectPinned = (names: string[]) => {
    const selected = panel.getByText(`Selected bots (${names.length})`).closest('details')!
    const team = panel.getByRole('checkbox', { name: 'Docs' })
    expect(selected.compareDocumentPosition(team) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const name of names) expect(within(selected).getByRole('checkbox', { name, checked: true })).toBeTruthy()
  }

  expectPinned(['Ann'])
  fireEvent.change(panel.getByRole('searchbox'), { target: { value: 'developer' } })
  expectPinned(['Ann'])
  fireEvent.click(panel.getByRole('checkbox', { name: 'Docs' }))
  expectPinned(['Ann', 'Kim'])
})

test('channel settings keep selection during search and save team locations from the right panel', async () => {
  const { save, ref, id } = await setup()
  const panel = within(document.querySelector<HTMLElement>('[data-region="right"]')!)
  const search = panel.getByRole('searchbox')
  fireEvent.change(search, { target: { value: 'writer' } })
  expect(panel.queryByRole('checkbox', { name: 'Kim' })).toBeNull()
  fireEvent.change(search, { target: { value: 'DEVel' } })
  fireEvent.click(panel.getByRole('checkbox', { name: 'Docs' }))
  expect(panel.getByRole<HTMLInputElement>('checkbox', { name: 'Kim' }).disabled).toBe(true)
  expect(panel.getByRole<HTMLInputElement>('checkbox', { name: 'Ann' }).checked).toBe(true)
  fireEvent.click(panel.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      kind: 'room',
      id,
      room: {
        name: 'Project',
        teamIds: ['t'],
        botIds: ['Ann'],
        leadId: 'Ann',
        participants: [
          { memberId: 'Ann', ref: null },
          { memberId: 'Kim', ref },
        ],
      },
    }),
  )
  await waitFor(() => expect(panel.queryByRole('searchbox')).toBeNull())
  fireEvent.click(screen.getByRole('button', { name: 'Work location · 1' }))
  expect(panel.getByText('Work locations and devices').closest('details')?.open).toBe(true)
  fireEvent.click(panel.getByRole('button', { name: 'Cancel' }))
  const message = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Message' })
  fireEvent.change(message, { target: { value: 'Unsent' } })
  fireEvent.click(screen.getByRole('tab', { name: 'Team settings' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull()
  fireEvent.change(screen.getByLabelText('Team name'), { target: { value: 'Editorial' } })
  fireEvent.click(screen.getByRole('tab', { name: 'Delegated work' }))
  expect(screen.getByRole('tabpanel', { name: 'Delegated work' })).toBeTruthy()
  fireEvent.click(screen.getByRole('tab', { name: 'Team settings' }))
  expect(screen.getByLabelText('Team name')).toHaveProperty('value', 'Editorial')
  fireEvent.click(screen.getByRole('tab', { name: 'Chat' }))
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveProperty('value', 'Unsent')
})

test('Escape restores the previous right tool and discards the channel draft', async () => {
  const { save } = await setup()
  const right = within(document.querySelector<HTMLElement>('[data-region="right"]')!)
  fireEvent.change(right.getByLabelText('Channel name'), { target: { value: 'Draft' } })
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(right.getByRole('tab', { selected: true })).toBeTruthy()
  fireEvent.click(screen.getByTitle('Channel settings'))
  expect(right.getByLabelText('Channel name')).toHaveProperty('value', 'Project')
  expect(save).not.toHaveBeenCalled()
})

test('narrow channel settings close with the right drawer', async () => {
  const initial = window.innerWidth
  try {
    window.innerWidth = 820
    await setup()
    const drawer = screen.getByRole('dialog', { name: 'Channel settings' })
    expect(drawer.getAttribute('data-region')).toBe('right')
    fireEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Channel settings' })).toBeNull()
  } finally {
    window.innerWidth = initial
  }
})
