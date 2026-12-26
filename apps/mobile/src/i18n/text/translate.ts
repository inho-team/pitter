import { ko, type TextKey } from './ko'
import { en } from './en'

export type Language = 'ko' | 'en'
export type Translate = (key: TextKey, values?: Record<string, string | number>) => string

export function translator(language: Language): Translate {
  const table = language === 'ko' ? ko : en
  return (key, values) => table[key].replace(/\{(\w+)\}/g, (_all, name: string) => String(values?.[name] ?? ''))
}

/** Particle after a name. Uses `other` when the name does not end in Hangul, because its sound is unknown. */
export function josa(name: string, final: string, open: string, other = ''): string {
  const code = name.trim().at(-1)?.charCodeAt(0) ?? 0
  if (code < 0xac00 || code > 0xd7a3) return other
  return (code - 0xac00) % 28 ? final : open
}

/** Names who is waiting in one sentence. */
export function asking(t: Translate, names: string[]): string {
  const [a = '', b = ''] = names
  if (names.length > 2) return t('home.askMore', { a, n: names.length - 1 })
  if (names.length === 2) return t('home.ask2', { a, b, w: josa(a, '과', '와', ','), s: josa(b, '이', '가') })
  return t('home.ask1', { a, s: josa(a, '이', '가') })
}

/** 지난 시간을 짧게 적는다. */
export function ago(t: Translate, at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return t('time.now')
  if (minutes < 60) return t('time.minutes', { n: minutes })
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? t('time.hours', { n: hours }) : t('time.days', { n: Math.floor(hours / 24) })
}
