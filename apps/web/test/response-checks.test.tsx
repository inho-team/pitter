import { DEFAULT_SETTINGS, type GitStatus } from '@pitter/protocol'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createHttpClient } from '../src/api/client.js'
import { createPitterStore } from '../src/api/store.js'
import { CheckpointButton } from '../src/git/CheckpointButton.js'
import { useGit } from '../src/git/useGit.js'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsProvider, usePitterSettings } from '../src/settings/SettingsProvider.js'
import { rememberLook } from '../src/settings/look.js'

const REF = { hostId: 'h1', worktreeId: 'w1' }
const SECRET = 'private-response-text'
const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))

/** Answers by the end of the path, through the same client the app uses. */
let replies: Record<string, unknown>
beforeEach(() => {
  replies = {}
  vi.stubGlobal('WebSocket', class {})
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname
    const key = Object.keys(replies).find((k) => `${init?.method ?? 'GET'} ${path}`.endsWith(k))
    return key ? Response.json(replies[key]) : Response.json({ code: 'not_found', message: 'None' }, { status: 404 })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})
const client = () => createHttpClient('http://127.0.0.1:1', 't')

function editing() {
  const store = createPitterStore(client())
  store.openFile(REF, 'a.md')
  const { id } = store.get().tabs[0]!
  store.editFile(id, { path: 'a.md', content: 'old\n', truncated: false, size: 4, version: 'v1' })
  store.typeDraft(id, 'mine\n')
  return { store, id, draft: () => store.get().drafts[id] }
}

test.each([[{}], [null], [{ state: 'saved' }], [{ state: 'saved', version: 3, text: SECRET }], [{ state: 'later' }]])(
  'a save answered with %j keeps the unsaved text and its version',
  async (reply) => {
    const { store, id, draft } = editing()
    replies['files/write'] = reply
    expect(await store.saveDraft(id)).toBe(false)
    expect(draft()).toMatchObject({ text: 'mine\n', saved: 'old\n', version: 'v1', error: { unknown: true } })
    expect(draft()!.conflict).toBeUndefined()
    expect(JSON.stringify(draft())).not.toContain(SECRET)
    // Nothing is stuck: saving again works.
    replies['files/write'] = { state: 'saved', version: 'v2', later: 1 }
    expect(await store.saveDraft(id)).toBe(true)
    expect(draft()).toMatchObject({ saved: 'mine\n', version: 'v2' })
  },
)

test('a conflict from a released server is still a conflict', async () => {
  const { store, id, draft } = editing()
  replies['files/write'] = { state: 'conflict', reason: 'missing' }
  expect(await store.saveDraft(id)).toBe(false)
  expect(draft()!.conflict).toEqual({ reason: 'missing' })
})

test('a git action counts as done only when the server says so', async () => {
  const status: GitStatus = {
    branch: 'main',
    head: null,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    changes: [],
    operation: 'unknown',
  }
  replies['git/status'] = status
  const errors: unknown[] = []
  const api = client()
  const { result } = renderHook(() => useGit(api, REF, { poll: false, onError: (e) => errors.push(e) }))
  await flush()
  const commit = () => act(() => result.current.act({ op: 'commit', message: 'm' }))
  for (const reply of [{}, { ok: false }, { status: SECRET }]) {
    replies['git/action'] = reply
    expect(await commit()).toBe(false)
  }
  expect(errors).toHaveLength(3)
  expect(String(errors)).not.toContain(SECRET)
  // v0.4.0 and later answer like this. A note this client does not know stays readable.
  replies['git/action'] = { ok: true }
  expect(await commit()).toEqual({ ok: true })
  replies['git/action'] = { ok: true, note: 'brand-new', extra: [] }
  expect(await commit()).toEqual({ ok: true, note: 'brand-new' })
})

const entry = { id: 'snap', at: 1, label: 'manual', baseOid: 'oid' }
const empty = { entries: [], files: [], token: '', commits: 0 }
async function restore(reply: unknown) {
  replies['git/checkpoints'] = { ...empty, entries: [entry] }
  render(
    <I18nProvider lang="en">
      <CheckpointButton client={client()} at={REF} phone={false} />
    </I18nProvider>,
  )
  fireEvent.click(screen.getByText('Checkpoints'))
  const open = await screen.findByText(/^Manual ·/)
  const file = { path: 'a.md', kind: 'modified', added: 1, removed: 1, committed: false }
  replies['git/checkpoints'] = { ...empty, selected: 'snap', token: 'seen', files: [file] }
  fireEvent.click(open)
  const button = await screen.findByText('Restore files')
  replies['git/checkpoints'] = reply
  fireEvent.click(button)
  await flush()
}

test.each([[{}], [{ ok: true }], [{ ...empty, error: 'brand-new' }], [{ ...empty, files: [{ path: 'a.md' }] }]])(
  'a restore answered with %j is not shown as restored',
  async (reply) => {
    await restore(reply)
    expect(screen.getByRole('alert').textContent).toContain('Could not verify the result')
    expect(screen.queryByText(/Files restored/i)).toBeNull()
  },
)

test('a checkpoint list keeps the readable entries and ignores unknown fields', async () => {
  const entries = [null, { id: 4 }, entry, { ...entry, id: 'next', label: 'brand-new', size: 1 }]
  await restore({ ...empty, entries, extra: true })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.getAllByText(/^Manual ·/)).toHaveLength(2)
})

test('a broken answer does not replace the lists on screen', async () => {
  const store = createPitterStore(client())
  const before = store.get()
  const notices = () => store.get().notices.length
  const broken = { error: SECRET }
  for (const key of ['hosts', 'teams', 'tickets', 'workflows']) replies[`GET /api/v1/${key}`] = broken
  store.start()
  await flush()
  for (const key of ['hosts', 'teams', 'members', 'tickets', 'workflows', 'runs'] as const)
    expect(store.get()[key]).toBe(before[key])
  expect(notices()).toBeGreaterThan(0)
  replies['POST /api/v1/tickets'] = { tickets: null }
  await expect(store.deleteTicket('x')).rejects.toThrow()
  replies['POST /api/v1/notes'] = {}
  expect(
    await store.addNote({ ...REF, path: 'a.md', side: 'new', startLine: 1, endLine: 1, excerpt: '', text: 'n' }),
  ).toBe(false)
  expect(store.get().notes).toBe(before.notes)
  expect(JSON.stringify(store.get().notices)).not.toContain(SECRET)
})

test('lists from an older server are shown as they came', async () => {
  const store = createPitterStore(client())
  // v0.4.0 sent teams without assistantBot and assistantPast.
  const ticket = { id: 'k1', later: 'kept' }
  Object.assign(replies, {
    'GET /api/v1/hosts': [],
    'GET /api/v1/teams': { teams: [], members: [] },
    'GET /api/v1/tickets': { tickets: [ticket], extra: 1 },
    'GET /api/v1/workflows': { workflows: [], runs: [] },
  })
  store.start()
  await flush()
  expect(store.get().tickets).toEqual([ticket])
  expect(store.get().assistantBot).toBeDefined()
})

function settingsRig() {
  const notices: unknown[] = []
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider lang="en">
      <SettingsProvider client={client()} hosts={[]} notify={(e: unknown) => notices.push(e)}>
        {children}
      </SettingsProvider>
    </I18nProvider>
  )
  return { notices, ...renderHook(() => usePitterSettings(), { wrapper }) }
}

test.each([[{}], [[]], [{ theme: 'light' }], [{ settings: SECRET }]])(
  'settings answered with %j do not replace the saved look with defaults',
  async (reply) => {
    rememberLook({ ...DEFAULT_SETTINGS, theme: 'light', skin: 'blue' })
    const look = localStorage.getItem('pitter.look')
    replies['GET /api/v1/settings'] = reply
    const { result, notices } = settingsRig()
    await flush()
    expect(localStorage.getItem('pitter.look')).toBe(look)
    expect(result.current.settings).toMatchObject({ theme: 'light', skin: 'blue' })
    expect(notices).toHaveLength(1)
    expect(String(notices)).not.toContain(SECRET)
  },
)

test('a settings change with a broken answer reads the saved settings again', async () => {
  const saved = { ...DEFAULT_SETTINGS, theme: 'light', terminalSize: 20 }
  replies['GET /api/v1/settings'] = saved
  const { result, notices } = settingsRig()
  await flush()
  replies['PATCH /api/v1/settings'] = {}
  await act(() => result.current.patch({ cursorBlink: false }))
  expect(result.current.settings).toMatchObject({ theme: 'light', terminalSize: 20 })
  expect(notices).toHaveLength(1)
})

test('settings from v0.4.0, which had no skin, are accepted', async () => {
  replies['GET /api/v1/settings'] = {
    theme: 'light',
    accent: '#E8B86B',
    terminalFont: 'jetbrains',
    terminalSize: 13,
    notify: { needsYou: true, workDone: true, inbox: true, pushPr: false, dnd: false },
    usage: { alert80: true, handoff: true, stopAt50: false },
  }
  const { result, notices } = settingsRig()
  await flush()
  expect(result.current.settings).toMatchObject({ theme: 'light', terminalSize: 13 })
  expect(notices).toEqual([])
})
