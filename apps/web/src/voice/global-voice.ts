import type { GlobalVoiceOptions, SpeechSetup, VoiceBridge, VoiceCommand } from '@pitter/protocol'
import type { PitterClient } from '../api/client.js'
import { dictate, type Dictation } from './dictation.js'
import { inputPreferences } from './input-preferences.js'
import { recordMic, type Record } from './recorder.js'
import { createSpellingPass, vocabulary } from './vocabulary.js'
import { offerDictationDraft, type DraftTarget } from './assistant-draft.js'

// Orca accepts a model override, not a language hint. Only single-language engines force recognition.
const engines = {
  ko: ['zipformer-streaming-korean'],
  en: ['zipformer-streaming-en-20m', 'parakeet-unified-en-0.6b', 'parakeet-tdt-0.6b-v2-int8'],
  ja: ['parakeet-tdt-ctc-0.6b-ja-int8'],
  zh: ['zipformer-streaming-zh-14m'],
}
export function globalModel(setup: SpeechSetup, options: GlobalVoiceOptions) {
  const language = options.language
  return setup.enabled
    ? setup.models.find(
        (m) =>
          m.state === 'ready' &&
          (language === 'auto'
            ? m.id === setup.modelId && (m.where === 'device' || options.cloud)
            : m.where === 'device' && engines[language].includes(m.id)),
      )
    : undefined
}

export function listenGlobalVoice(
  bridge: VoiceBridge,
  speech: PitterClient['speech'],
  hostId: string,
  lang: 'en' | 'ko',
  store: DraftTarget,
  record: Record = recordMic,
) {
  let active: ReturnType<typeof session> | undefined
  function session(id: string, options: GlobalVoiceOptions) {
    const controller = new AbortController()
    const { signal } = controller
    let stream: Dictation | undefined
    let stopEarly: (() => Promise<void>) | undefined
    let released = false
    let finishing = false
    let transcript = ''
    const cancel = () => {
      controller.abort()
      stream?.cancel()
      stream = undefined
      transcript = ''
    }
    const fail = (op: 'failed' | 'setup' = 'failed') => {
      if (signal.aborted) return
      cancel()
      bridge.reply({ op, id })
    }
    async function finish() {
      if (finishing || signal.aborted) return
      if (!stream) {
        if (!stopEarly) return fail()
        released = true
        await stopEarly().catch(() => fail())
        return
      }
      finishing = true
      bridge.reply({ op: 'finishing', id })
      try {
        const text = await stream.finish()
        stream = undefined
        if (signal.aborted) return
        transcript = correct(text).trim()
        if (!transcript) return fail()
        bridge.reply({ op: 'result', id, text: transcript })
      } catch {
        fail()
      }
    }
    let correct = (s: string) => s
    async function start() {
      if (!hostId || options.host !== hostId) return fail('setup')
      const setup = await speech.setup(hostId, lang)
      const model = globalModel(setup, options)
      if (!model) return fail('setup')
      const prefs = vocabulary(hostId)
      const terms = prefs.terms.length
        ? (await speech.manage(hostId, { op: 'vocabulary' }, lang).catch(() => undefined))?.terms
        : undefined
      if (signal.aborted) return
      correct = createSpellingPass(prefs, terms)
      const choice = inputPreferences().silence
      const silence =
        choice === 'host'
          ? setup.silence === undefined
            ? 60
            : setup.silence
          : choice === 'never'
            ? null
            : Number(choice)
      let preview = ''
      let last = -Infinity
      const d = await dictate({
        signal,
        speech,
        hostId,
        modelId: model.id,
        silence: options.mode === 'hold' ? null : silence,
        record: async (feed) => {
          const mic = await record((samples) => {
            if (signal.aborted) return
            feed(samples)
            if (finishing || released) return
            const now = performance.now()
            if (now - last < 100) return
            last = now
            const level = Math.min(1, Math.sqrt(samples.reduce((sum, n) => sum + n * n, 0) / samples.length) * 6)
            bridge.reply({ op: 'meter', id, level, preview })
          }, signal)
          let stopped: Promise<void> | undefined
          stopEarly = () => (stopped ??= mic.stop())
          return { stop: stopEarly }
        },
        heard: (text) => {
          preview = correct(text).slice(-120)
        },
        stopped: (error) => (error ? fail() : void finish()),
      })
      if (signal.aborted) d.cancel()
      else {
        stream = d
        if (released) void finish()
      }
    }
    void start().catch(() => fail())
    return {
      id,
      cancel,
      finish,
      draft: () => {
        if (signal.aborted || !transcript || options.destination !== 'assistant') return fail()
        const text = transcript
        transcript = ''
        bridge.reply({ op: offerDictationDraft(store, text) ? 'drafted' : 'draftFailed', id })
      },
    }
  }
  function handle(command: VoiceCommand) {
    if (command.op === 'start') {
      active?.cancel()
      active = session(command.id, command.options)
    } else if (active?.id === command.id) {
      if (command.op === 'finish') void active.finish()
      else {
        if (command.op === 'draft') active.draft()
        else if (command.op !== 'inserted') active.cancel()
        active = undefined
      }
    }
  }
  const off = bridge.onCommand(handle)
  return () => {
    off()
    if (active) {
      active.cancel()
      bridge.reply({ op: 'failed', id: active.id })
    }
  }
}
