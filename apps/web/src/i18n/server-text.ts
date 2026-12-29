import { translator, type Translate } from './tables.js'
import { koreanReviewLabel, koreanText, koreanVideoText } from '@pitter/protocol'

let shown: 'ko' | 'en' = 'en'
/** Sets the language of the screen. Errors made outside React use it too. */
export const showServerTextIn = (lang: 'ko' | 'en'): void => {
  shown = lang
}
/** Text the server worded in English, in the language of the screen. Unknown text stays as it is. */
export function serverText<T extends string | undefined>(text: T): T {
  return (shown === 'ko' && text ? koreanText(text) : text) as T
}
/** An agent's reply. Only the label the server puts before it is translated. */
export const reviewReply = (text: string) => (shown === 'ko' ? koreanReviewLabel(text) : text)
/** What the video engine said about an episode or a render, in the language of the screen. */
export const videoText = (text: string) => (shown === 'ko' ? koreanVideoText(text) : text)

export const uiText: Translate = (key, vars) => translator(shown)(key, vars)

// Connection errors orca gives only in English. Shown as is, they do not make clear what to do.
const LINK_ERRORS = [
  [
    /could not connect to the remote orca runtime|timed out connecting to the remote orca runtime/i,
    'error.link.connect',
  ],
  [/remote orca runtime rejected the pairing token/i, 'error.link.pairing'],
  [/timed out waiting for the remote orca runtime|remote orca runtime stopped/i, 'error.link.timeout'],
  [/remote orca runtime closed the connection|remote runtime connection closed/i, 'error.link.closed'],
] as const

/** The text for a notice. Known connection errors are put in the UI language; the rest stay as received. */
export function noticeText(message: string, t: Translate): string {
  const known = LINK_ERRORS.find(([pattern]) => pattern.test(message))
  return known ? t(known[1]) : message
}

/** Only error surfaces fall back. Logs, replies and command output keep their original text. */
export function errorText(message: string, translate: (text: string) => string = serverText) {
  if (!message) return uiText('errors.failed')
  const text = noticeText(translate(message), uiText)
  // API failures and UI messages may already have been translated before reaching the caller.
  if (shown === 'ko' && text === message && !/\p{Script=Hangul}/u.test(text)) return uiText('errors.failed')
  return text
}
