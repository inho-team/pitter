import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { SpacesTree } from '../src/chrome/SpacesTree.js'
import { HiddenProjects } from '../src/settings/HiddenProjects.js'
import { setProjectHidden } from '../src/settings/hidden-projects.js'
import { I18nProvider } from '../src/i18n/index.js'
import { connectedHost, sampleTree, summary } from './fake-client.js'

beforeEach(() => localStorage.clear())

test('hiding is local to one device, survives reconnect and restores the same sessions', () => {
  const repo = sampleTree[0]!
  const wt = repo.worktrees.find((w) => w.terminals.length)!
  const term = wt.terminals[0]!
  const trees = { h1: [repo], h2: structuredClone([repo]) }
  const agents = { h1: [summary({ hostId: 'h1', sessionId: 'live', worktreeId: wt.id, title: 'Running session' })] }
  const original = structuredClone({ trees, agents })
  const openAgent = vi.fn()
  const openTerminal = vi.fn()
  const menu = vi.fn()
  const view = (online = true) => {
    const hosts = [
      connectedHost({ id: 'h2', name: 'Second' }),
      ...(online ? [connectedHost({ id: 'h1', name: 'First' })] : []),
    ]
    return (
      <I18nProvider lang="en">
        <SpacesTree
          hosts={hosts}
          trees={trees}
          agents={agents}
          selected={undefined}
          onNewTerminal={vi.fn()}
          onSelectWorktree={vi.fn()}
          onProjectMenu={(project, x, y, keyboard) => {
            menu(project, keyboard)
            setProjectHidden(project, true)
          }}
          onOpenAgent={openAgent}
          onOpenTerminal={openTerminal}
        />
        <HiddenProjects hosts={hosts} />
      </I18nProvider>
    )
  }
  const first = render(view())
  fireEvent.keyDown(screen.getAllByText(repo.name)[1]!.closest('button')!, { key: 'F10', shiftKey: true })
  expect(menu).toHaveBeenCalledWith({ hostId: 'h1', hostName: 'First', repoId: repo.id, repoName: repo.name }, true)
  expect(screen.queryByText('Running session')).toBeNull()
  expect(screen.getAllByText(term.title)).toHaveLength(1)
  first.unmount()
  const second = render(view(false))
  expect(screen.getByRole('region', { name: 'Hidden projects' }).textContent).toContain('First')
  second.rerender(view())
  expect(screen.getAllByText(term.title)).toHaveLength(1)
  expect(screen.queryByText('Running session')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show ' + repo.name + ' on First again' }))
  expect(screen.getAllByText(term.title)).toHaveLength(2)
  fireEvent.click(screen.getByText('Running session'))
  fireEvent.click(screen.getAllByText(term.title)[1]!)
  expect(openAgent).toHaveBeenCalledWith('h1', 'live')
  expect(openTerminal).toHaveBeenCalledWith('h1', term.id, term.title)
  expect({ trees, agents }).toEqual(original)
})
