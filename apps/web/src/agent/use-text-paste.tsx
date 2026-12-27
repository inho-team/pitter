import {
  pastePreview,
  PASTE_AS_FILE_BYTES,
  pasteName,
  restorePaste,
  textBudget,
  utf8Bytes,
  type TextPaste,
} from '@pitter/protocol'
import { useState, type ClipboardEvent } from 'react'
import { useI18n } from '../i18n/index.js'
import { addFiles, filesOf } from './Attachments.js'
import type { ComposerProps, useComposerDraft } from './composer-draft.js'
import { editPrompt, imageNumbers, promptText, removeFile, type Prompt } from './image-references.js'
import { replyText } from './reply.js'

const pastes = new WeakMap<File, TextPaste & { id: symbol }>()

export function useTextPaste(
  p: ComposerProps,
  draft: ReturnType<typeof useComposerDraft>,
  sending: boolean,
  setNote: (message?: string) => void,
  attach: (files: File[]) => void,
) {
  const { t } = useI18n()
  const { files, prompt, reply, setFiles, setPrompt } = draft
  const [preview, setPreview] = useState<symbol>()
  function message(value: Prompt, list: File[]) {
    const plain = promptText(value, imageNumbers(list))
    const target = !list.length && /^\/\S/.test(plain.trim()) ? undefined : reply
    const body = replyText(plain.trim(), target, p.agentName)
    const budget = textBudget(p.terminalDraft ? '' : replyText(plain, target, p.agentName))
    return { body, target, budget }
  }
  const { body, target, budget } = message(prompt, files)
  function convert(text: string, at: number, clear: boolean) {
    if (sending) return
    const file = new File([text], pasteName(), { type: 'text/plain' })
    const result = addFiles(files, [file], t)
    setNote(result.error)
    if (result.error) return
    pastes.set(file, { text, at, id: Symbol() })
    setFiles(result.files)
    if (clear) setPrompt({ text: '', marks: [] })
    p.onDraftInput?.()
  }
  function paste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const text = e.clipboardData.getData('text/plain')
    if (text) {
      if (p.terminalDraft || utf8Bytes(text) <= PASTE_AS_FILE_BYTES) return
      e.preventDefault()
      convert(text, e.currentTarget.selectionStart, false)
      return
    }
    const more = filesOf(e.clipboardData)
    if (!more.length) return
    e.preventDefault()
    attach(more)
  }
  function remove(i: number, undo?: TextPaste) {
    if (sending) return
    const kept = files.filter((_, n) => n !== i)
    const next = removeFile(prompt, i, imageNumbers(kept), (n) => t('attach.number', { n }))
    let result = next
    if (undo) {
      const mark = next.marks.find((m) => m.start < undo.at && undo.at < m.end)
      const at = mark?.end ?? undo.at
      result = editPrompt(next, restorePaste(next.text, { ...undo, at }), at + undo.text.length)
      if (message(result, kept).budget.over) return setNote(t('attach.undoLimit', { limit: budget.limit }))
    }
    setPreview(undefined)
    setFiles(kept)
    setPrompt(result)
    setNote()
    p.onDraftInput?.()
  }
  const hasPastes = files.some((file) => pastes.has(file))
  const inline = !p.compact && !budget.warning && !budget.over && !hasPastes
  const notice = (budget.bytes > 0 || hasPastes) && (
    <div style={{ fontSize: 12, color: 'var(--muted)', maxHeight: '22vh', overflowY: 'auto' }}>
      {files.map((file, i) => {
        const saved = pastes.get(file)
        if (!saved) return null
        return (
          <div key={i} role="group" aria-label={file.name}>
            {t('attach.textFile', { size: Math.ceil(file.size / 1024) })}{' '}
            <button
              type="button"
              aria-expanded={preview === saved.id}
              onClick={() => setPreview(preview === saved.id ? undefined : saved.id)}
            >
              {t('attach.previewText')}
            </button>{' '}
            <button type="button" disabled={sending} onClick={() => remove(i, saved)}>
              {t('attach.restoreText')}
            </button>
            {preview === saved.id && (
              <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{pastePreview(saved.text)}</pre>
            )}
          </div>
        )
      })}
      {budget.bytes > 0 && (
        <div
          role={budget.warning ? 'alert' : undefined}
          style={{ color: budget.warning ? 'var(--redtext)' : undefined }}
        >
          {budget.over ? (
            <>
              {t('attach.overLimit', { limit: budget.limit })}{' '}
              <button
                type="button"
                disabled={sending}
                onClick={() => convert(promptText(prompt, imageNumbers(files)), 0, true)}
              >
                {t('attach.asFile')}
              </button>
            </>
          ) : (
            <>
              {budget.warning && t('attach.nearLimit')} {t('attach.usage', { used: budget.used, limit: budget.limit })}
            </>
          )}
        </div>
      )}
    </div>
  )
  return { body, target, over: budget.over, paste, remove, notice: !inline && notice, usage: inline && notice }
}
