import { act, fireEvent, render, screen } from '@testing-library/react'
import { voiceDefaults, type VoiceBridge, type VoiceCommand } from '@pitter/protocol'
import { afterEach, expect, test, vi } from 'vitest'
import { AssistantVoiceSend } from '../src/agent/AssistantVoiceSend.js'
import { listenAssistantVoice } from '../src/agent/assistant-voice.js'
import { createPitterStore } from '../src/api/store.js'
import { I18nProvider } from '../src/i18n/index.js'
import { fakeClient, connectedHost } from './fake-client.js'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const advance = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })

function rig(text = 'Show my agenda') {
  vi.useFakeTimers()
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
  let command!: (c: VoiceCommand) => void
  const reply = vi.fn()
  const bridge: VoiceBridge = {
    onCommand(cb) {
      command = cb
      return vi.fn()
    },
    settings: vi.fn(),
    reply,
  }
  const unlock = vi.fn<() => number | null>(() => 1)
  vi.stubGlobal('pitter', { globalVoice: bridge, assistantUnlock: unlock })
  const fake = fakeClient({ hosts: [connectedHost()] })
  fake.speech.setup = async () => ({
    enabled: true,
    modelId: 'm',
    models: [{ id: 'm', label: 'Local', where: 'device', recommended: true, state: 'ready' }],
  })
  fake.speech.finish = async () => ({ text })
  const store = createPitterStore(fake.client)
  store.start()
  fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  store.openAssistant()
  const id = crypto.randomUUID()
  const stop = listenAssistantVoice(bridge, 'h1', 'en', store, async (feed) => {
    feed(new Float32Array(8000))
    return { stop: async () => undefined }
  })
  render(
    <I18nProvider lang="en">
      <AssistantVoiceSend store={store} busy={false} />
    </I18nProvider>,
  )
  const toggle = () => fireEvent.click(screen.getByRole('checkbox'))
  const review = async () => {
    command({
      op: 'start',
      id,
      options: { ...voiceDefaults, host: 'h1', enabled: true, destination: 'assistant', mode: 'hold' },
    })
    await advance()
    command({ op: 'finish', id })
    await advance()
  }
  const send = () =>
    act(() => {
      command({ op: 'draft', id })
    })
  const cancel = () =>
    act(() => {
      command({ op: 'cancel', id })
    })
  const messages = () => fake.sent.filter((m) => m.type.startsWith('agent.'))
  return { toggle, review, send, cancel, stop, messages, focus, unlock, store, fake, reply }
}

test('default and late opt-in keep the reviewed text as a manual draft', async () => {
  const r = rig()
  expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false)
  await r.review()
  r.toggle()
  r.send()
  await advance(6000)
  expect(r.messages()).toEqual([])
  expect(r.reply).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'drafted' }))
  r.stop()
})

test('only reviewed speech goes to the active assistant once after returning to the window', async () => {
  const r = rig()
  r.toggle()
  r.focus.mockReturnValue(false)
  await r.review()
  await advance(6000)
  expect(r.messages()).toEqual([])
  r.send()
  r.cancel() // Desktop cleanup after the draft acknowledgement
  r.send()
  expect(screen.getByText('Show my agenda')).toBeTruthy()
  await advance(6000)
  expect(r.messages()).toEqual([])
  r.focus.mockReturnValue(true)
  fireEvent.focus(window)
  await advance(4999)
  expect(r.messages()).toEqual([])
  await advance(1)
  r.send()
  await advance(6000)
  expect(r.messages()).toEqual([expect.objectContaining({ type: 'agent.assistant', text: 'Show my agenda' })])
  r.stop()
})

test('a reviewed follow-up uses the same assistant session and never sends an approval', async () => {
  const r = rig()
  r.fake.emit({
    v: 1,
    type: 'teams.changed',
    teams: [],
    members: [],
    assistant: { hostId: 'h1', sessionId: 'main', worktreeId: 'local' },
  })
  r.toggle()
  await r.review()
  r.send()
  await advance(5500)
  expect(r.messages()).toEqual([
    expect.objectContaining({ type: 'agent.send', sessionId: 'main', text: 'Show my agenda' }),
  ])
  r.stop()
})

test.each([
  'lock',
  'unlock cycle',
  'disconnect',
  'switch back',
  'renew',
  'cancel',
  'escape',
  'last second cancel',
  'typing',
  'off',
  'blur',
  'expired',
  'modal',
])('blocks %s', async (reason) => {
  const r = rig()
  r.toggle()
  await r.review()
  if (reason === 'cancel') r.cancel()
  if (reason === 'switch back') {
    r.store.startAgent({ hostId: 'h1', worktreeId: 'other' }, 'claude')
    r.store.openAssistant()
  }
  if (reason === 'expired') await advance(61000)
  r.send()
  if (reason === 'last second cancel') {
    await advance(4999)
    fireEvent.click(screen.getByRole('button', { name: /Cancel send/ }))
  }
  if (reason === 'typing') fireEvent.input(screen.getByRole('checkbox'))
  act(() => {
    if (reason === 'lock') r.unlock.mockReturnValue(null)
    if (reason === 'unlock cycle') r.unlock.mockReturnValue(2)
    if (reason === 'disconnect') {
      r.fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost({ state: 'disconnected' })] })
      r.fake.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
    }
    if (reason === 'renew')
      r.fake.emit({
        v: 1,
        type: 'teams.changed',
        teams: [],
        members: [],
        assistant: { hostId: 'h1', sessionId: 'changed', worktreeId: 'new' },
      })
    if (reason === 'escape') fireEvent.keyDown(window, { key: 'Escape' })
    if (reason === 'off') r.toggle()
    if (reason === 'blur') fireEvent.blur(window)
    if (reason === 'modal') render(<div role="dialog" />)
  })
  await advance(7000)
  expect(r.messages()).toEqual([])
  r.stop()
})

test.each(['', '  ', '...', '[inaudible]', 'remember: example', 'first\nsecond'])(
  'rejects invalid or command text %j',
  async (text) => {
    const r = rig(text)
    r.toggle()
    await r.review()
    r.send()
    await advance(6000)
    expect(r.messages()).toEqual([])
    r.stop()
  },
)
