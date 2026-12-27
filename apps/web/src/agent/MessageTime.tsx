import { messageCalendar } from '@pitter/protocol'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useI18n } from '../i18n/index.js'
import { useNow } from '../settings/useNow.js'

const Calendar = createContext<ReturnType<typeof messageCalendar> | null>(null)

// Checks for a date change per conversation. Rows update only past midnight or when the time zone changes.
export function MessageCalendar({ children }: { children: ReactNode }) {
  const { lang } = useI18n()
  const tick = useNow(30_000)
  const { day, zone } = useMemo(
    () => ({ day: new Date(tick).setHours(0, 0, 0, 0), zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    [tick],
  )
  const calendar = useMemo(() => messageCalendar(lang, day, zone), [lang, day, zone])
  return <Calendar.Provider value={calendar}>{children}</Calendar.Provider>
}
export function MessageTime({ at }: { at: number }) {
  const formats = useContext(Calendar)!
  const date = new Date(at)
  if (!Number.isFinite(date.getTime())) return null
  const full = formats.full.format(date)
  const label = formats.label(at)
  return (
    <time dateTime={date.toISOString()} aria-label={full} title={full}>
      {label}
    </time>
  )
}
