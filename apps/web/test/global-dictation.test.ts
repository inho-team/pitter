import { test, expect, vi } from 'vitest'
import { DictationStart, voiceDefaults, type VoiceCommand, type VoiceReply, type SpeechSetup } from '@pitter/protocol'
import { fakeClient } from './fake-client.js'
import { listenGlobalVoice, globalModel } from '../src/voice/global-voice.js'
import { createPitterStore } from '../src/api/store.js'
import { connectedHost } from './fake-client.js'

test('pins a model for a single utterance without changing the shared selection', () => {
  const start = { id: crypto.randomUUID(), modelId: 'zipformer-streaming-korean' }
  expect(DictationStart.safeParse(start).success).toBe(true)
  expect(DictationStart.safeParse({ ...start, modelId: '' }).success).toBe(false)
})

const setup: SpeechSetup = {
  enabled: true,
  modelId: 'local',
  models: [
    { id: 'local', label: 'Local', state: 'ready', where: 'device', recommended: false },
    { id: 'cloud', label: 'Cloud', state: 'ready', where: 'cloud', recommended: false },
    { id: 'zipformer-streaming-korean', label: 'Korean', state: 'ready', where: 'device', recommended: false },
  ],
}
const options = { ...voiceDefaults, enabled: true, host: 'h' }
const tick = () => new Promise((r) => setTimeout(r, 0))
function harness(destination: 'cursor' | 'assistant' = 'cursor', offer = vi.fn((_text: string) => true)) {
  const { speech, speechCalls } = fakeClient()
  speech.setup = async () => setup
  speech.finish = async () => ({ text: 'hello' })
  const replies: VoiceReply[] = []
  let send = (c: VoiceCommand) => {
    void c
  }
  let feed = (s: Float32Array) => {
    void s
  }
  const stop = vi.fn(async () => {})
  const record = vi.fn(async (cb: typeof feed) => {
    feed = cb
    return { stop }
  })
  const dispose = listenGlobalVoice(
    {
      settings: vi.fn(),
      onCommand(cb) {
        send = cb
        return vi.fn()
      },
      reply: (r) => replies.push(r),
    },
    speech,
    'h',
    'en',
    { draftAssistant: offer },
    record,
  )
  const id = crypto.randomUUID()
  return {
    record,
    stop,
    replies,
    speech,
    speechCalls,
    offer,
    dispose,
    start: (host = 'h') => send({ op: 'start', id, options: { ...options, host, destination } }),
    say: () => feed(new Float32Array(1600).fill(0.1)),
    command: (op: 'finish' | 'cancel' | 'inserted' | 'draft') => send({ op, id }),
  }
}
test('manual language is an installed local override and cannot fall back to cloud', () => {
  expect(globalModel(setup, { ...options, language: 'ko' })?.id).toBe('zipformer-streaming-korean')
  expect(globalModel(setup, { ...options, language: 'ja', cloud: true })).toBeUndefined()
  expect(globalModel({ ...setup, modelId: 'cloud' }, options)).toBeUndefined()
  expect(globalModel({ ...setup, modelId: 'cloud' }, { ...options, cloud: true })?.id).toBe('cloud')
})
test('stale host and cloud defaults never open a microphone or start speech', async () => {
  const h = harness()
  h.start('other')
  h.speech.setup = async () => ({ ...setup, modelId: 'cloud' })
  h.start()
  await tick()
  expect(h.record).not.toHaveBeenCalled()
  expect(h.speechCalls).toEqual([])
  expect(h.replies.map((r) => r.op)).toEqual(['setup', 'setup'])
  h.dispose()
})
test('release during engine startup stops the mic and preserves already buffered samples', async () => {
  const h = harness()
  const wait = Promise.withResolvers<void>()
  h.speech.start = () => wait.promise
  h.start()
  await tick()
  h.say()
  h.command('finish')
  await tick()
  expect(h.stop).toHaveBeenCalledTimes(1)
  wait.resolve()
  await tick()
  expect(h.speechCalls).toContain('chunk 0')
  expect(h.replies.at(-1)?.op).toBe('result')
  h.dispose()
})
test('escape while finishing discards late text and never offers a draft', async () => {
  const h = harness('assistant')
  const offer = h.offer
  const wait = Promise.withResolvers<{ text: string }>()
  h.speech.finish = () => wait.promise
  h.start()
  await tick()
  h.say()
  h.command('finish')
  await tick()
  h.command('cancel')
  wait.resolve({ text: 'ignored' })
  await tick()
  expect(h.replies.map((r) => r.op)).toEqual(['meter', 'finishing'])
  expect(offer).not.toHaveBeenCalled()
  h.dispose()
})
test('ordinary insertion never offers an assistant draft', async () => {
  const h = harness()
  const offer = h.offer
  const start = vi.spyOn(h.speech, 'start')
  h.start()
  await tick()
  h.say()
  h.command('finish')
  await tick()
  expect(start).toHaveBeenCalledWith('h', expect.objectContaining({ modelId: 'local' }))
  expect(offer).not.toHaveBeenCalled()
  h.command('inserted')
  h.command('inserted')
  expect(offer).not.toHaveBeenCalled()
  h.dispose()
})

test('a confirmed assistant destination appends once to the existing draft and never sends', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  f.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  expect(store.draftAssistant('earlier')).toBe(true)
  const h = harness('assistant', vi.fn(store.draftAssistant))
  h.start()
  await tick()
  h.command('finish')
  await tick()
  expect(h.offer).not.toHaveBeenCalled()
  h.command('draft')
  h.command('draft')
  expect(h.replies.at(-1)?.op).toBe('drafted')
  expect(h.offer).toHaveBeenCalledExactlyOnceWith('hello')
  const tab = store.get().tabs[0]!
  if (tab.kind !== 'agent' || !tab.assistant) throw new Error('Missing assistant tab')
  expect(store.takeAgentQuote(tab)).toBe('earlier\nhello')
  expect(f.sent.filter((m) => m.type.startsWith('agent.'))).toEqual([])
  h.dispose()
})
test.each(['rejected', 'threw'])('a %s draft reports failure without retry or fallback', async (reason) => {
  const h = harness(
    'assistant',
    vi.fn((_text: string) => {
      if (reason === 'threw') throw new Error('private')
      return false
    }),
  )
  h.start()
  await tick()
  h.command('finish')
  await tick()
  h.command('draft')
  expect(h.replies.at(-1)).toEqual({ op: 'draftFailed', id: expect.any(String) })
  expect(h.offer).toHaveBeenCalledTimes(1)
  h.dispose()
})
test('cursor destination refuses a draft command even before insertion', async () => {
  const h = harness()
  h.start()
  await tick()
  h.command('finish')
  await tick()
  h.command('draft')
  expect(h.offer).not.toHaveBeenCalled()
  h.dispose()
})

test('a pending assistant message is preserved if a reviewed draft is refused', async () => {
  const f = fakeClient()
  const store = createPitterStore(f.client)
  store.start()
  f.emit({ v: 1, type: 'hosts.changed', hosts: [connectedHost()] })
  store.openAssistant()
  const tabId = store.get().activeTabId!
  expect(store.sendAgent(tabId, 'already pending')).toBe(true)
  const before = f.sent.length
  const h = harness('assistant', vi.fn(store.draftAssistant))
  h.start()
  await tick()
  h.command('finish')
  await tick()
  h.command('draft')
  expect(h.replies.at(-1)?.op).toBe('draftFailed')
  expect(store.get().tabs[0]).toMatchObject({ pendingText: 'already pending' })
  expect(f.sent).toHaveLength(before)
  h.dispose()
})
