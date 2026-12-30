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

/** Only error surfaces fall back. Logs, replies and command output keep their original text. */
export function errorText(message: string, translate: (text: string) => string = serverText) {
  if (!message) return uiText('errors.failed')
  const text = translate(message)
  // API failures and UI messages may already have been translated before reaching the caller.
  if (shown === 'ko' && text === message && !/\p{Script=Hangul}/u.test(text)) return uiText('errors.failed')
  return text
}
