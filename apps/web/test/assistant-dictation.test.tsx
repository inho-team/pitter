import { voiceSession } from '../../desktop/src/voice-session.js'
import { voiceDefaults, type VoiceCommand } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { createPitterStore, usePitter, type AgentTab, type PitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { SettingsProvider } from '../src/settings/SettingsProvider.js'
import { listenGlobalVoice } from '../src/voice/global-voice.js'
import { connectedHost, fakeClient } from './fake-client.js'

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)))
const box = () => screen.getByRole<HTMLTextAreaElement>('textbox')
const model = { id: 'm', label: 'Sense', where: 'device', recommended: true, state: 'ready' } as const

test('reviewed assistant dictation preserves typed text and waits for a separate send', async () => {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  expect(store.openAssistant()).toBe(true)
  function Pane() {
    const tab = usePitter(store, (s) => s.tabs[0]) as AgentTab
    return (
      <I18nProvider lang="ko">
        <AgentPane store={store} tab={tab} active />
      </I18nProvider>
    )
  }
  render(
    <SettingsProvider client={fake.client} hosts={[]} notify={() => undefined}>
      <Pane />
    </SettingsProvider>,
  )
  await flush()
  fireEvent.change(box(), { target: { value: 'typed earlier' } })
  for (const decision of ['cancel', 'confirm'] as const) {
    const result = await dictate(store, decision, () => expect(box().value).toBe('typed earlier'))
    if (decision === 'cancel') expect(box().value).toBe('typed earlier')
    else expect(result).toBe('drafted')
  }
  expect(box().value).toBe('typed earlier\n\nreviewed speech')
  expect(fake.sent.some((m) => m.type === 'agent.assistant' || m.type === 'agent.send')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: '보내기' }))
  await flush()
  const requests = fake.sent.filter((m) => m.type === 'agent.assistant')
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ text: 'typed earlier\n\nreviewed speech' })
  const assistant = { hostId: 'h1', sessionId: 'main', worktreeId: 'private' }
  await act(async () => {
    fake.emit({ v: 1, type: 'agent.created', reqId: requests[0]!.reqId, hostId: 'h1', sessionId: 'main' })
    fake.emit({ v: 1, type: 'teams.changed', members: [], teams: [], assistant })
  })
  await flush()
  await act(async () => {
    fake.emit({
      v: 1,
      type: 'agent.snapshot',
      hostId: 'h1',
      sessionId: 'main',
      items: [
        { kind: 'assistant', id: 'reply', revision: 1, text: 'Reviewed reply' },
        {
          kind: 'approval',
          id: 'review',
          revision: 1,
          approval: {
            title: 'Confirm example action?',
            detail: 'Example action',
            state: 'pending',
            options: [
              { id: 'allow', label: 'Allow', intent: 'allow' },
              { id: 'reject', label: 'Reject', intent: 'reject' },
            ],
          },
        },
      ],
      working: false,
    })
  })
  expect(screen.getByText('Reviewed reply')).toBeTruthy()
  // Decisions belong in the approval inbox, outside the dictation composer.
  expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull()
  expect(fake.sent.some((m) => m.type === 'agent.approve')).toBe(false)
  expect(fake.sent.some((m) => m.type === 'agent.send')).toBe(false)
})

test('the shortcut reports failure if the assistant host disconnects during review', async () => {
  const fake = fakeClient({ hosts: [connectedHost()] })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  const result = await dictate(store, 'confirm', () => {
    expect(store.get().tabs).toHaveLength(0)
    fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost({ state: 'disconnected' })] })
  })
  expect(result).toBe('draftFailed')
  expect(store.get().tabs).toHaveLength(0)
  expect(fake.sent.some((m) => m.type.startsWith('agent.'))).toBe(false)
})

async function dictate(store: PitterStore, decision: 'confirm' | 'cancel', review: () => void) {
  const { speech } = store.client
  speech.setup = async () => ({ enabled: true, modelId: 'm', models: [model] })
  speech.finish = async () => ({ text: 'reviewed speech' })
  let command!: (c: VoiceCommand) => void
  let id = ''
  const display = vi.fn()
  const insert = vi.fn(async () => true)
  const copy = vi.fn(async () => true)
  const key = Promise.withResolvers<void>()
  const shortcut = voiceSession(
    { ...voiceDefaults, enabled: true, host: 'h1', destination: 'assistant', mode: 'hold', review: false },
    {
      native: { release: () => key.promise, insert, close: vi.fn() },
      focused: () => false,
      allowed: () => true,
      send: (c) => {
        id = c.id
        command(c)
      },
      escape: () => true,
      display,
      copy,
    },
  )
  const dispose = listenGlobalVoice(
    {
      settings: vi.fn(),
      onCommand(cb) {
        command = cb
        return vi.fn()
      },
      reply: shortcut.reply,
    },
    speech,
    'h1',
    'ko',
    store,
    async (feed) => {
      feed(new Float32Array(8000))
      return { stop: async () => undefined }
    },
  )
  try {
    shortcut.press()
    await flush()
    key.resolve()
    await flush()
    expect(display).toHaveBeenLastCalledWith('draftReview', 'reviewed speech')
    review()
    act(() => {
      if (decision === 'cancel') shortcut.cancel()
      else shortcut.press()
      // A stale or repeated draft command must not append the text again.
      command({ op: 'draft', id })
    })
    await flush()
    expect(insert).not.toHaveBeenCalled()
    expect(copy).not.toHaveBeenCalled()
    return display.mock.calls.at(-1)?.[0]
  } finally {
    shortcut.dispose()
    dispose()
  }
}
