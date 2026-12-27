import { editPrompt, type Prompt } from './image-references.js'
import type { Gallery } from './image-gallery.js'
import type { ReplyTarget } from './reply.js'
import type { AgentItem, PromptSuggestion } from '@pitter/protocol'
import type { CommandSource } from './CommandPicker.js'
import { useCallback, useState, type ReactNode, type Ref } from 'react'
import type { VoiceSource } from '../voice/use-dictation.js'

/** Receives messages to announce from outside the input, and text that was being written elsewhere. */
export type ComposerHandle = {
  focus(): void
  quote(text: string): boolean
  reply(item: AgentItem): void
  view(gallery: Gallery): void
  take(note: string, text?: string): void
}

export type ComposerProps = CommandSource & {
  details?: string | undefined
  terminalDraft?: ReturnType<typeof useComposerDraft> & { undoCarry?(): boolean }
  onReveal?(id: string): void
  ref?: Ref<ComposerHandle>
  recallItems?: readonly AgentItem[] | undefined
  suggestion?: PromptSuggestion | undefined
  onDraftInput?(): void
  /** The engine name shown on screen (Claude Code and so on). */
  agentName: string
  working: boolean
  escapeStops?: boolean
  /** The session is being created, so nothing can be sent. */
  busy?: boolean
  contextPercent?: number
  terminalPermissions?: boolean
  fixedModel?: boolean
  modelLabel?: string
  effortLabel?: string
  effortShort?: string
  /** The menu above the model button (null when closed). */
  modelMenu: ReactNode
  onModelClick(): void
  /** The current permission. Absent while unknown or when it is the device default. */
  permission?: string
  /** The menu above the permission button (null when closed). */
  permissionMenu: ReactNode
  onPermissionClick(): void
  voice: VoiceSource
  /** Widens the touch area on narrow screens. */
  compact?: boolean
  /** true or undefined when sent. On false, the text and files stay as they are. */
  onSend(text: string, files: File[], queue: boolean): void | boolean | Promise<boolean>
  onStop(): void
  onSendHead?(): void
}

/** Keeps the text and attachments while the pane is alive, even after returning to the terminal. */
export function useComposerDraft() {
  const [reply, setReply] = useState<ReplyTarget>()
  const [prompt, setPrompt] = useState<Prompt & { recalled?: string | undefined }>({ text: '', marks: [] })
  const setText = useCallback((value: string | ((old: string) => string), caret?: number) => {
    setPrompt((old) => editPrompt(old, typeof value === 'string' ? value : value(old.text), caret))
  }, [])
  const [files, setFiles] = useState<File[]>([])
  return { reply, setReply, text: prompt.text, setText, prompt, setPrompt, files, setFiles }
}

export function undoTransfer(e: React.KeyboardEvent, draft: ComposerProps['terminalDraft']) {
  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z' && draft?.undoCarry?.()) {
    e.preventDefault()
    return true
  }
  return false
}
