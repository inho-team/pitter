import type { ProjectTerms } from './project-preferences.js'
import * as z from 'zod'

/** How much the agent may do without asking, ordered from narrow to wide. */
export const PermissionMode = z.enum(['ask', 'accept-edits', 'auto', 'full-access'])
export type PermissionMode = z.infer<typeof PermissionMode>

/** Whether the format can be given to an agent directly as an image. Other images are given as files. */
export const isInlineImage = (name: string) => /\.(gif|jpe?g|png|webp)$/i.test(name)

/** Attachment limits (same as orca): 50MB per file, 20 at once, 64MB in total. */
export const ATTACH_MAX_BYTES = 50 * 1024 * 1024
export const ATTACH_MAX_FILES = 20
export const ATTACH_MAX_TOTAL_BYTES = 64 * 1024 * 1024

/** Id of a file held by the server for a while. Carried in the send message. */
export const FileIds = z.array(z.string().uuid()).max(ATTACH_MAX_FILES)
export type HeldFile = { id: string }

/** One dictation model. */
export type SpeechModel = {
  id: string
  label: string
  /** cloud sends the sound to an outside service. */
  where: 'device' | 'cloud'
  sizeBytes?: number
  recommended: boolean
  state: 'none' | 'downloading' | 'ready' | 'failed'
  unpacking?: true
  /** Ratio downloaded (0–1). */
  progress?: number
}
export const SpeechChange = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('mode'), mode: z.enum(['auto', 'hold', 'toggle']) }),
  z.strictObject({ op: z.literal('enabled'), enabled: z.boolean() }),
  z.strictObject({ op: z.literal('delete'), modelId: z.string().min(1).max(200), selected: z.boolean() }),
  z.strictObject({ op: z.literal('vocabulary'), worktreeId: z.string().min(1).max(4096).optional() }),
  z.strictObject({ op: z.literal('keyStatus') }),
  z.strictObject({
    op: z.literal('keySet'),
    apiKey: z
      .string()
      .trim()
      .min(1)
      .max(1024)
      .regex(/^[!-~]+$/),
    configured: z.boolean(),
  }),
  z.strictObject({ op: z.literal('keyClear') }),
])
export type SpeechChange = z.infer<typeof SpeechChange>
export type SpeechChangeResult = {
  terms?: ProjectTerms
  setup?: SpeechSetup
  key?: { configured: boolean; protection: 'sealed' | 'plaintext' | null }
}
export type SpeechSetup = {
  mode?: 'hold' | 'toggle' | 'auto'
  silence?: 30 | 60 | 120 | null
  removeFillerWords?: boolean
  enabled: boolean
  modelId?: string
  models: SpeechModel[]
}

const DictationId = z.string().uuid()
export const SpeechModelPick = z.object({ modelId: z.string().min(1).max(200) }).strict()
export const DictationStart = z
  .object({ id: DictationId, modelId: SpeechModelPick.shape.modelId.optional(), worktreeId: z.string().optional() })
  .strict()
export const DictationHandle = z.object({ id: DictationId }).strict()
/** 16kHz mono PCM16LE. Up to 5 seconds (160,000 bytes) at once. */
export const DICTATION_RATE = 16_000
export const DictationChunk = z
  .object({
    id: DictationId,
    seq: z.number().int().nonnegative(),
    audio: z.string().min(1).max(213_336),
  })
  .strict()
/** text: the text heard so far (only when it changed). full: no more can be accepted, so it has to end. */
export type DictationHeard = { text?: string; full?: true }

export const AGENT_TEXT_MAX_BYTES = 256 * 1024
export const PASTE_AS_FILE_BYTES = 32 * 1024
export const utf8Bytes = (text: string) => new TextEncoder().encode(text).length

export function textBudget(text: string) {
  const bytes = utf8Bytes(text)
  return {
    bytes,
    warning: bytes >= AGENT_TEXT_MAX_BYTES * 0.9,
    over: bytes > AGENT_TEXT_MAX_BYTES,
    used: Math.ceil(bytes / 1024),
    limit: AGENT_TEXT_MAX_BYTES / 1024,
  }
}

export function pasteName(now = new Date()) {
  const two = (v: number) => String(v).padStart(2, '0')
  const date = now.getFullYear() + two(now.getMonth() + 1) + two(now.getDate())
  return 'paste-' + date + '-' + two(now.getHours()) + two(now.getMinutes()) + two(now.getSeconds()) + '.txt'
}

export type TextPaste = { text: string; at: number }

/** Insert without replacing the selection or edits made since attaching. */
export function restorePaste(draft: string, paste: TextPaste) {
  let at = Math.min(draft.length, paste.at)
  if (/[\uDC00-\uDFFF]/.test(draft.charAt(at))) at++
  return draft.slice(0, at) + paste.text + draft.slice(at)
}

/** Keep previews bounded even when the attachment approaches the file size limit. */
export function pastePreview(text: string) {
  const end = 64 * 1024
  if (text.length <= end) return text
  return text.slice(0, /[\uDC00-\uDFFF]/.test(text.charAt(end)) ? end - 1 : end) + '…'
}
