import { useComposerDraft, type ComposerProps } from './composer-draft.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { useMarkdownKeys } from './use-markdown-keys.js'
import { useSendShortcut } from './use-send-shortcut.js'
import { imageNumbers, insertImages, promptText } from './image-references.js'
import type { Gallery } from './image-gallery.js'
import { useTextPaste } from './use-text-paste.js'
import { replyTarget } from './reply.js'
import { TERMINAL_ATTACHMENT_BYTES } from '@pitter/protocol'
import { useCommandPicker } from './CommandPicker.js'
import { onEdge, recallPrompt } from './prompt-recall.js'
import { spaceDictation } from '@pitter/protocol'
import { useEffect, useImperativeHandle, useRef, useState, type ClipboardEvent } from 'react'
import { useI18n } from '../i18n/index.js'
import { useDictation } from '../voice/use-dictation.js'
import { addFiles } from './Attachments.js'

export function appendQuote(draft: string, quote: string) {
  const current = draft.trimEnd()
  return current ? current + '\n\n' + quote : quote
}

function useComposerInput(p: ComposerProps) {
  const { t } = useI18n()
  const local = useComposerDraft(p.memory)
  const draft = p.terminalDraft ?? local
  const { reply, setReply, text, setText, prompt, setPrompt, files, setFiles } = draft
  const { settings } = usePitterSettings()
  const numbers = imageNumbers(files)
  const label = (n: number) => t('attach.number', { n })
  const maxBytes = p.terminalDraft ? TERMINAL_ATTACHMENT_BYTES : undefined
  const [view, setView] = useState<Gallery>()
  const [sending, setSending] = useState(false)
  const [note, setNote] = useState<string>()
  const [dragging, setDragging] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const commands = useCommandPicker(p, box, text, setText, !!p.busy || sending || !!prompt.recalled)
  const picker = useRef<HTMLInputElement>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  useImperativeHandle(
    p.ref,
    () => ({
      focus: () => box.current?.focus(),
      quote: (quote) => {
        if (sending || !box.current) return false
        setText((now) => appendQuote(now, quote))
        box.current.focus()
        return true
      },
      reply: (item) => {
        setReply(replyTarget(item))
        box.current?.focus()
      },
      view: setView,
      take: (said, more) => {
        setNote(said)
        if (more) setText((now) => (now.trim() ? `${now}\n${more}` : more))
      },
    }),
    [setReply, setText, sending],
  )

  const markdown = useMarkdownKeys(box, p.terminalDraft ?? local, !!commands.menu, p.onDraftInput)
  const { pendingCaretRef } = markdown

  const copySelection = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart: start, selectionEnd: end } = e.currentTarget
    if (!prompt.marks.some((m) => m.start >= start && m.end <= end)) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', promptText(prompt, numbers, start, end))
    if (e.type === 'cut' && !sending) {
      pendingCaretRef.current = start
      setText(text.slice(0, start) + text.slice(end), start)
      p.onDraftInput?.()
    }
  }
  const attach = (more: File[]) => {
    if (!more.length || sending) return
    const r = addFiles(files, more, t, maxBytes)
    setFiles(r.files)
    setNote(r.error)
    if (p.terminalDraft) return
    const field = box.current
    const added = insertImages(
      prompt,
      field?.selectionStart ?? text.length,
      field?.selectionEnd ?? text.length,
      imageNumbers(r.files),
      files.length,
      label,
    )
    if (!added) return
    p.onDraftInput?.()
    pendingCaretRef.current = added.caret
    setPrompt(added.prompt)
  }
  /** Dictated text goes in at the cursor, with a space so it does not join the neighboring words. */
  const insert = (said: string) => {
    const at = box.current?.selectionStart ?? text.length
    const end = box.current?.selectionEnd ?? at
    const [before, after] = [text.slice(0, at), text.slice(end)]
    const head = before + spaceDictation(before, said, after)
    setText(head + after)
    requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(head.length, head.length)
    })
  }
  const voice = useDictation(p.voice, insert, setNote)
  const listening = voice.state !== 'idle'

  return {
    p,
    t,
    draft,
    reply,
    setReply,
    text,
    setText,
    prompt,
    setPrompt,
    files,
    setFiles,
    settings,
    numbers,
    maxBytes,
    view,
    setView,
    sending,
    setSending,
    note,
    setNote,
    dragging,
    setDragging,
    box,
    commands,
    picker,
    alive,
    markdown,
    pendingCaretRef,
    copySelection,
    attach,
    voice,
    listening,
  }
}

export function useComposer(props: ComposerProps) {
  const base = useComposerInput(props)
  const {
    p,
    t,
    draft,
    reply,
    setReply,
    text,
    setText,
    prompt,
    setPrompt,
    files,
    setFiles,
    view,
    sending,
    setSending,
    setNote,
    dragging,
    box,
    commands,
    alive,
    pendingCaretRef,
    attach,
    voice,
    listening,
  } = base
  const [accepted, setAccepted] = useState<string>()
  const suggestion =
    !reply &&
    !p.working &&
    !p.busy &&
    !text &&
    !files.length &&
    !sending &&
    !dragging &&
    !listening &&
    p.suggestion?.id !== accepted
      ? p.suggestion
      : undefined
  const accept = () => {
    if (!suggestion) return
    p.onDraftInput?.()
    setAccepted(suggestion.id)
    setText(suggestion.text)
    box.current?.focus()
  }
  const hasDraft = !!text.trim() || files.length > 0
  const escape = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    if (view || p.modelMenu || p.permissionMenu || voice.setup || listening || sending) return
    if (!reply && !(p.escapeStops && p.working && !p.busy)) return
    e.preventDefault()
    e.stopPropagation()
    if (e.repeat) return
    if (reply) setReply(undefined)
    else p.onStop()
  }
  const input = useTextPaste(p, draft, sending, setNote, attach)
  const ready = hasDraft && !(p.waitForTurn && p.working) && !p.busy && !sending && !input.over
  const send = (queue: boolean) => {
    if (!ready) return
    setNote(undefined)
    const { body, target } = input
    if (p.terminalDraft && body.length > 64000) {
      setNote(t('agent.quoteLimit'))
      return
    }
    const done = p.onSend(body, files, queue)
    const clear = () => {
      setText('')
      setFiles([])
      setReply((now) => (now === target ? undefined : now))
    }
    if (done === false) return
    if (!(done instanceof Promise)) {
      clear()
      return
    }
    // Large files take a while. Cleared only after everything is sent, so a failure can be sent again.
    setSending(true)
    void done.then((ok) => {
      if (!alive.current) return
      setSending(false)
      if (!ok) return
      clear()
    })
  }
  const removeReference = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const field = e.currentTarget
    if (
      !sending &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      prompt.marks.length &&
      field.selectionStart === field.selectionEnd
    ) {
      const pos = field.selectionStart
      const back = e.key === 'Backspace'
      const mark = prompt.marks.find((m) =>
        back ? pos === m.end || (pos === m.end + 1 && text[m.end] === ' ') : e.key === 'Delete' && pos === m.start,
      )
      if (mark) {
        e.preventDefault()
        const end = mark.end + (text[mark.end] === ' ' ? 1 : 0)
        setText(text.slice(0, mark.start) + text.slice(end), mark.start)
        pendingCaretRef.current = mark.start
        return true
      }
    }
    return false
  }
  const controls = useSendShortcut(box, p, hasDraft, sending, send, !!commands.menu)
  const recall = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const field = e.currentTarget
    if (
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      !sending &&
      !p.busy &&
      !reply &&
      !files.length &&
      p.recallItems &&
      (!text || prompt.recalled)
    ) {
      const back = e.key === 'ArrowUp'
      if (!onEdge(field, back)) return
      const next = recallPrompt(p.recallItems, prompt.recalled, text, back)
      if (!next) return
      e.preventDefault()
      commands.dismiss()
      p.onDraftInput?.()
      pendingCaretRef.current = next.text.length
      setPrompt({ text: next.text, marks: [], recalled: next.id })
      return
    }
  }

  return { ...base, suggestion, accept, hasDraft, escape, input, ready, removeReference, controls, recall }
}

export type ComposerModel = ReturnType<typeof useComposer>
