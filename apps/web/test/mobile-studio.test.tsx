import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { MobileApp } from '../src/mobile/MobileApp.js'
import { MobileView } from '../src/mobile/MobileView.js'
import { fakeClient } from './fake-client.js'

afterEach(() => void vi.unstubAllGlobals())

test('a paired phone opens Studio without a worktree and can return from Renders', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const { client } = fakeClient()
  client.video.studio = async (q) => {
    if (q.action !== 'open') return {}
    return {
      project: {
        episode: q.episode,
        revision: 'v1',
        seq: 0,
        canUndo: false,
        fps: 24,
        totalSecs: 4,
        draft: false,
        lines: [],
        pending: [],
        history: [],
        scenes: [
          { kind: 'title', heading: 'Opening', start: 0, end: 2 },
          { kind: 'title', heading: 'Closing', start: 2, end: 4 },
        ],
      },
    }
  }
  const store = createPitterStore(client)
  render(
    <I18nProvider lang="en">
      <MobileApp
        store={store}
        who={{ kind: 'device' }}
        lang="en"
        onLang={() => {}}
        renderTab={(tab, active) => tab.kind === 'view' && <MobileView store={store} tab={tab} active={active} />}
      />
    </I18nProvider>,
  )
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }))
  press('Spaces')
  press('Studio')
  const path = await screen.findByLabelText('Episode path')
  fireEvent.change(path, { target: { value: '/demo/episode.json' } })
  press('Renders')
  fireEvent.click(screen.getByRole('tab', { name: 'Studio' }))
  expect(screen.getByDisplayValue('/demo/episode.json')).toBeTruthy()
  press('Open')
  const toggle = await screen.findByRole('button', { name: /Show all/ })
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(screen.getByTitle('Closing'))
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(screen.getByRole('textbox', { name: 'heading' })).toHaveProperty('value', 'Closing')
  press('Back')
  expect(screen.getByRole('heading', { name: 'Spaces' })).toBeTruthy()
})
