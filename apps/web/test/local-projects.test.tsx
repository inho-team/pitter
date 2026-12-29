import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { App } from '../src/App.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { WorkspaceMode } from '../src/settings/WorkspaceMode.js'
import { connectedHost, fakeClient, sampleTree } from './fake-client.js'

afterEach(() => {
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
  fireEvent.click(await screen.findByRole('button', { name: 'Open folder' }))
  const project = await screen.findByRole('button', { name: /krill \/ main/ })
  expect(screen.getByRole('heading', { name: 'Projects' })).toBeTruthy()
  expect(screen.queryByText('Shared worktrees')).toBeNull()
  expect(screen.queryByRole('button', { name: /remote-project/ })).toBeNull()
  fireEvent.click(project)
  expect(project.getAttribute('aria-pressed')).toBe('true')
})

test('basic mode without a folder picker keeps local worktrees hidden', async () => {
  const fake = setup()
  await act(async () => {
    fake.state.trees.h1 = sampleTree
    fake.emit({ v: 1, type: 'tree.changed', hostId: 'h1' })
  })
  expect(screen.queryByRole('button', { name: /krill \/ main/ })).toBeNull()
})
