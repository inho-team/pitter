import { voiceDefaults, type VoiceCommand } from '@pitter/protocol'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AgentPane } from '../src/agent/AgentPane.js'
import { createPitterStore, usePitter, type AgentTab } from '../src/api/store.js'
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
  fake.speech.setup = async () => ({ enabled: true, modelId: 'm', models: [model] })
  fake.speech.finish = async () => ({ text: 'reviewed speech' })
  const reply = vi.fn()
  let command!: (c: VoiceCommand) => void
  const dispose = listenGlobalVoice(
    {
      settings: vi.fn(),
      onCommand(cb) {
        command = cb
        return vi.fn()
      },
      reply,
    },
    fake.speech,
    'h1',
    'ko',
    store,
    async (onAudio) => {
      onAudio(new Float32Array(8000))
      return { stop: async () => undefined }
    },
  )
  try {
    const options = { ...voiceDefaults, enabled: true, host: 'h1', destination: 'assistant', mode: 'hold' } as const
    for (const op of ['cancel', 'draft'] as const) {
      const id = crypto.randomUUID()
      command({ op: 'start', id, options })
      await flush()
      command({ op: 'finish', id })
      await flush()
      expect(reply).toHaveBeenCalledWith({ op: 'result', id, text: 'reviewed speech' })
      expect(box().value).toBe('typed earlier')
      act(() => {
        command({ op, id })
        command({ op: 'draft', id })
      })
      await flush()
      if (op === 'cancel') expect(box().value).toBe('typed earlier')
    }
    expect(reply).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'drafted' }))
  } finally {
    dispose()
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
