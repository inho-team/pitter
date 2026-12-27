import { expect, test, vi } from 'vitest'
import type { HostRuntime, HostState, Page } from '../src/browser-host/contracts.js'
import { createLifecycle } from '../src/browser-host/lifecycle.js'

vi.mock('electron', () => ({}))

test('the memory saver unloads hidden kept pages, preserving history without saving personal logins', async () => {
  const url = 'https://example.org/'
  const wc = {
    isDestroyed: () => false,
    isLoading: () => false,
    isCurrentlyAudible: () => false,
    isBeingCaptured: () => false,
    getURL: () => url,
    executeJavaScriptInIsolatedWorld: async () => false,
    navigationHistory: { getActiveIndex: () => 0, getAllEntries: () => [{ url }], restore: vi.fn() },
    close: vi.fn(),
  }
  const pages = new Map<string, Page>()
  for (const id of ['kept', 'taken', 'visible', 'dirty', 'remote']) {
    pages.set(id, {
      id,
      spaceId: id,
      owner: 'agent',
      hidden: 0,
      placed: id === 'visible',
      dirty: id === 'dirty',
      view: { webContents: wc },
    } as unknown as Page)
  }
  const events = {
    restHours: () => 1,
    kept: (id: string) => id !== 'taken',
    linked: () => false,
    answered: () => false,
    napped: vi.fn(),
  }
  const runtime = {
    pages,
    vias: new Map(),
    held: new Map(),
    add: (p: Partial<Page>) => ({ ...p, view: { webContents: wc } }),
    taken: new Set(['kept', 'taken', 'visible', 'dirty']),
    seen: (p: Page) => p.placed,
    inspecting: new Set(),
    docks: { isOpen: () => false },
    origin: () => url,
    downloads: new Map(),
    note: vi.fn(),
    naps: new Map(),
    forget: (p: Page) => pages.delete(p.id),
    ext: { napped: vi.fn() },
    live: () => wc,
  }
  const lifecycle = createLifecycle({ events } as unknown as HostState, () => runtime as unknown as HostRuntime)
  await lifecycle.tick(1)
  expect(events.napped).not.toHaveBeenCalled()
  await lifecycle.tick(59)
  expect(events.napped.mock.calls).toEqual([['kept']])
  expect(runtime.note).not.toHaveBeenCalled()
  lifecycle.open({ pageId: 'kept', spaceId: 'kept', owner: 'agent', url })
  expect(wc.navigationHistory.restore).toHaveBeenCalledWith({ index: 0, entries: [{ url }] })
})
