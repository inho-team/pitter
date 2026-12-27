import { formatDateTime } from '@pitter/protocol'
import { lang, t } from '../i18n'
import { dayIn } from '../state/schedule'
import { fullDate } from './month'

export const stamp = (at: number, now: number) => formatDateTime(at, lang, 'message', now)

/** Date divider in a conversation. */
export function dayLabel(day: string, now: number): string {
  if (day === dayIn(now)) return t('cal.today')
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  return day === dayIn(yesterday.getTime()) ? t('time.yesterday') : fullDate(day)
}
