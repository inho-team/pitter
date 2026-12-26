import { serverText } from '../i18n/server-text'
import {
  PASTE_AS_FILE_BYTES,
  utf8Bytes,
  pasteName,
  type TextPaste,
  ATTACH_MAX_BYTES,
  ATTACH_MAX_FILES,
  ATTACH_MAX_TOTAL_BYTES,
} from '@pitter/protocol'

/** A file chosen before sending. If the size is unknown, the computer checks it on receipt. */
export type Choice = { name: string; size?: number } & ({ uri: string; paste?: never } | { paste: TextPaste })
export type Picked = Choice & { key: string }

export type Refused = 'count' | 'size' | 'total'

/**
 * Adds chosen files within the limits. Those over are left out, and one reason is reported.
 * The limits are the same as orca's on the computer: 50MB each, 20 at a time, 64MB in total.
 */
export function addPicked(now: Picked[], more: Picked[]): { picked: Picked[]; refused?: Refused } {
  const picked = [...now]
  let total = picked.reduce((n, p) => n + (p.size ?? 0), 0)
  let refused: Refused | undefined
  for (const p of more) {
    const size = p.size ?? 0
    if (picked.length >= ATTACH_MAX_FILES) refused ??= 'count'
    else if (size > ATTACH_MAX_BYTES) refused ??= 'size'
    else if (total + size > ATTACH_MAX_TOTAL_BYTES) refused ??= 'total'
    else {
      picked.push(p)
      total += size
    }
  }
  return { picked, ...(refused ? { refused } : {}) }
}

/** Takes the id from the server's reply to an uploaded file. Otherwise it is the reason the server wrote. */
export function heldId(status: number, body: string): { id: string } | { why: string } {
  let v: unknown
  try {
    v = JSON.parse(body)
  } catch {
    v = undefined
  }
  const o = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {}
  if (status >= 200 && status < 300 && typeof o.id === 'string') return { id: o.id }
  return { why: typeof o.message === 'string' ? serverText(o.message) : '' }
}

export function textFile(paste: TextPaste) {
  return { paste, name: pasteName(), size: utf8Bytes(paste.text) }
}

// React Native reports the resulting value. Prefer the selection when repeated text
// makes the changed range ambiguous. Selection updates sometimes arrive first.
export function largeInsertion(
  old: string,
  next: string,
  selection?: { start: number; end: number },
): TextPaste | undefined {
  if (next.length * 3 <= PASTE_AS_FILE_BYTES || next === old) return
  let start = selection?.start ?? 0
  let end = selection?.end ?? 0
  if (
    !selection ||
    end > old.length ||
    next.length < start + old.length - end ||
    !next.startsWith(old.slice(0, start)) ||
    !next.endsWith(old.slice(end))
  ) {
    start = 0
    end = old.length
    while (start < old.length && old[start] === next[start]) start++
    if (/[\uDC00-\uDFFF]/.test(next.charAt(start))) start--
    while (
      end > start &&
      next.length - (old.length - end) > start &&
      old[end - 1] === next[next.length - (old.length - end) - 1]
    )
      end--
    if (/[\uDC00-\uDFFF]/.test(next.charAt(next.length - (old.length - end)))) end++
  }
  const text = next.slice(start, next.length - (old.length - end))
  if (utf8Bytes(text) > PASTE_AS_FILE_BYTES) return { text, at: start }
}

type HeldRoute = { uri: string; headers: Record<string, string> }
type UploadReply = { status: number; body: string }
export async function uploadPicked(
  p: Picked,
  route: HeldRoute,
  uploadFile: (path: string) => Promise<UploadReply>,
  request = fetch,
): Promise<UploadReply> {
  if (!p.paste) return uploadFile(p.uri)
  const response = await request(route.uri, {
    method: 'POST',
    headers: { ...route.headers, 'Content-Type': 'text/plain; charset=utf-8' },
    body: p.paste.text,
  })
  return { status: response.status, body: await response.text() }
}
