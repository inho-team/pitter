import { memoryCommand, type VoiceBridge } from '@pitter/protocol'
import type { PitterStore } from '../api/store.js'
import { listenGlobalVoice } from '../voice/global-voice.js'

export type VoicePreview = { text: string; cancel(): void; send(): void }
type Choice = { preview(value?: VoicePreview): void; busy: boolean }
const choices = new WeakMap<PitterStore, Choice>()

export function enableVoiceSend(store: PitterStore, choice: Choice) {
  choices.set(store, choice)
  return () => {
    if (choices.get(store) === choice) choices.delete(store)
  }
}

function unlocked() {
  try {
    const value = window.pitter?.assistantUnlock?.()
    return typeof value === 'number' && Number.isSafeInteger(value) ? value : null
  } catch {
    return null
  }
}

function recognizable(text: string) {
  return (
    /[\p{L}\p{N}]/u.test(text) && !/[\r\n\u2028\u2029]|\[[^\]]*\]|<[^>]*>|^\(.*\)$/.test(text) && !memoryCommand(text)
  )
}

function capture(store: PitterStore, host: string, choice: Choice) {
  const { activeTabId: tabId, assistant, shows } = store.get()
  const session = assistant?.sessionId
  const generation = unlocked()
  let expires = Date.now() + 60000
  function sameConversation() {
    const s = store.get()
    const tab = s.tabs.find((t) => t.id === tabId)
    return (
      !choice.busy &&
      choices.get(store) === choice &&
      !s.disconnected &&
      s.shows === shows &&
      s.activeTabId === tabId &&
      tab?.kind === 'agent' &&
      tab.assistant &&
      tab.hostId === host &&
      tab.sessionId === session &&
      s.assistant?.sessionId === session &&
      (!tab.permissionMode || tab.permissionMode === 'ask') &&
      tab.pendingText === undefined &&
      s.hosts.some((h) => h.id === host && h.isLocal && h.state === 'connected')
    )
  }
  let valid = generation !== null && sameConversation()
  let pending = false
  const unsubscribe = store.subscribe(() => {
    if (!sameConversation()) cancel()
  })
  let timeout = setTimeout(cancel, 60000)
  function cancel() {
    valid = false
    clearTimeout(timeout)
    unsubscribe()
    if (pending) choice.preview()
    pending = false
  }
  const ready = () => valid && Date.now() < expires && sameConversation() && unlocked() === generation
  function offer(text: string) {
    if (!ready() || !tabId || pending || !recognizable(text)) {
      cancel()
      return false
    }
    pending = true
    clearTimeout(timeout)
    expires = Date.now() + 65000
    timeout = setTimeout(cancel, 65000)
    choice.preview({
      text,
      cancel,
      send() {
        const allowed =
          pending && ready() && document.hasFocus() && !document.hidden && !document.querySelector('[role="dialog"]')
        cancel()
        if (allowed) void store.sendAgent(tabId, text)
      },
    })
    return true
  }
  return { offer, cancel }
}

// Only the existing, reviewed assistant draft command can offer a message.
// Capture consent and identity before recognition, never from the transcript.
export function listenAssistantVoice(
  bridge: VoiceBridge,
  host: string,
  lang: 'ko' | 'en',
  store: PitterStore,
  record?: Parameters<typeof listenGlobalVoice>[5],
) {
  let turn: ReturnType<typeof capture> | undefined
  let reviewed = ''
  let id = ''
  let accepted = false
  const stop = listenGlobalVoice(
    {
      settings: bridge.settings,
      onCommand: (handle) =>
        bridge.onCommand((command) => {
          if (command.op === 'start') {
            if (command.id === id) return
            turn?.cancel()
            accepted = false
            id = command.id
            reviewed = ''
            const choice = choices.get(store)
            turn = choice && command.options.destination === 'assistant' ? capture(store, host, choice) : undefined
          }
          // The desktop also emits cancel as cleanup after acknowledging a draft.
          if (command.id === id && command.op === 'cancel') {
            reviewed = ''
            if (!accepted) turn?.cancel()
          }
          handle(command)
        }),
      reply(event) {
        if (turn && event.id === id && event.op === 'result') reviewed = event.text
        bridge.reply(event)
      },
    },
    store.client.speech,
    host,
    lang,
    {
      draftAssistant(text) {
        if (!turn) return store.draftAssistant(text)
        const exact = reviewed === text
        reviewed = ''
        accepted = exact && turn.offer(text)
        return accepted
      },
    },
    record,
  )
  return () => {
    turn?.cancel()
    stop()
  }
}
