import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { WorkspaceMode } from '../src/settings/WorkspaceMode.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

afterEach(() => {
  localStorage.removeItem('pitter.workspace-list.v1')
  delete window.pitter
  localStorage.removeItem('pitter.advancedMode')
})

function setup() {
  const fake = fakeClient({
    hosts: [connectedHost(), connectedHost({ id: 'h2', name: 'Remote', isLocal: false })],
    trees: { h2: [{ ...sampleTree[0]!, name: 'remote-project' }] },
  })
  const store = createPitterStore(fake.client)
  render(
    <I18nProvider lang="en">
      <WorkspaceMode>
        <App store={store} version="0" renderTab={() => null} />
      </WorkspaceMode>
    </I18nProvider>,
  )
  return fake
}

test('opening a folder in basic mode lists the local project without a search', async () => {
  window.pitter = {
    sessionToken: 't',
    appVersion: '0',
    platform: 'darwin',
    openLocalProject: async () => {
      fake.state.trees.h1 = sampleTree
      fake.emit({ v: 1, type: 'tree.changed', hostId: 'h1' })
    },
  }
  const fake = setup()
  fireEvent.click(screen.getByRole('button', { name: 'Workspaces' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
  const project = await screen.findByRole('button', { name: /^krill \/ main/ })
  expect(screen.getByRole('heading', { name: 'Workspaces' })).toBeTruthy()
  expect(screen.queryByText('Shared worktrees')).toBeNull()
  expect(screen.queryByRole('button', { name: /remote-project/ })).toBeNull()
  fireEvent.click(project)
  expect(screen.getByRole('button', { name: 'Channels' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: /krill \/ main/ })).toBeTruthy()
})

test('basic mode without a folder picker keeps local worktrees hidden', async () => {
  const fake = setup()
  await act(async () => {
    fake.state.trees.h1 = sampleTree
    fake.emit({ v: 1, type: 'tree.changed', hostId: 'h1' })
  })
  expect(screen.queryByRole('button', { name: /krill \/ main/ })).toBeNull()
})

test('workspace registration, editing and removal preserve the original folder', async () => {
  const fake = setup()
  await act(async () => {
    fake.state.trees.h1 = sampleTree
    fake.emit({ v: 1, type: 'tree.changed', hostId: 'h1' })
  })
  const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  click('Workspaces')
  click('Register workspace')
  const folder = () => screen.getByRole('dialog').querySelector('.ui-pick')!
  const rename = (value: string) => {
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value } })
    click('Save')
  }
  rename('Sandbox')
  click('More: Sandbox')
  fireEvent.click(screen.getByText('Edit workspace'))
  rename('Scratch')
  click('More: Scratch')
  fireEvent.click(screen.getByText('Unregister workspace'))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Unregister workspace' }))
  expect(screen.queryByText('Scratch')).toBeNull()
  expect(fake.state.trees.h1).toEqual(sampleTree)
  click('Register workspace')
  expect(folder().getAttribute('data-value')).toContain('wt-tabs')
})
