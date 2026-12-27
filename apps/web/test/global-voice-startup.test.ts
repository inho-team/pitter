import { afterEach, expect, test, vi } from 'vitest'
import { voiceDefaults, type VoiceCommand } from '@pitter/protocol'
import { listenGlobalVoice } from '../src/voice/global-voice.js'
import { saveInput } from '../src/voice/input-preferences.js'
import { fakeClient } from './fake-client.js'

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.removeItem('pitter.voice.input.v1')
})

test.each(['device', 'worklet', 'resume'])('cancel releases the selected input during %s startup', async (stage) => {
  const stop = vi.fn()
  const close = vi.fn(async () => {})
  const entered = Promise.withResolvers<void>()
  const pending = Promise.withResolvers<void>()
  const block = async (name: string) => {
    if (stage !== name) return
    entered.resolve()
    await pending.promise
  }
  const getUserMedia = vi.fn(async () => {
    await block('device')
    return { getTracks: () => [{ stop }] }
  })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal(
    'AudioContext',
    class {
      audioWorklet = { addModule: () => block('worklet') }
      resume = () => block('resume')
      close = close
    },
  )
  const node = vi.fn()
  vi.stubGlobal('AudioWorkletNode', node)
  saveInput({ deviceId: 'fixture', label: 'Fixture', silence: 'never', terminalConfirmBeforeInsert: true })
  const { speech, speechCalls } = fakeClient()
  speech.setup = async () => ({
    enabled: true,
    modelId: 'local',
    models: [{ id: 'local', where: 'device', label: 'Fixture', state: 'ready', recommended: false }],
  })
  let send!: (command: VoiceCommand) => void
  const reply = vi.fn()
  const dispose = listenGlobalVoice(
    {
      settings: vi.fn(),
      onCommand(cb) {
        send = cb
        return vi.fn()
      },
      reply,
    },
    speech,
    'h',
    'en',
    { draftAssistant: vi.fn() },
  )
  const id = crypto.randomUUID()
  try {
    send({ op: 'start', id, options: { ...voiceDefaults, enabled: true, host: 'h' } })
    await entered.promise
    expect(getUserMedia).toHaveBeenCalledWith({ audio: expect.objectContaining({ deviceId: { exact: 'fixture' } }) })
    send({ op: 'cancel', id })
    const acquired = stage === 'device' ? 0 : 1
    expect(stop).toHaveBeenCalledTimes(acquired)
    expect(close).toHaveBeenCalledTimes(acquired)
    pending.resolve()
    await new Promise<void>((resolve) => setImmediate(resolve))
    expect(close).toHaveBeenCalledTimes(acquired)
    expect(node).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalledOnce()
    expect(reply).not.toHaveBeenCalled()
    expect(speechCalls).toEqual([])
  } finally {
    pending.resolve()
    dispose()
  }
})
