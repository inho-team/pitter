/** Local calendar, independent of the device's language. Refresh after midnight or a zone change. */
export function messageCalendar(lang: string, now: number, zone?: string) {
  const locale = lang === 'ko' ? 'ko-KR' : 'en-US'
  const time: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }
  const dated: Intl.DateTimeFormatOptions = { ...time, month: 'short', day: 'numeric' }
  function format(options: Intl.DateTimeFormatOptions) {
    try {
      return new Intl.DateTimeFormat(locale, zone ? { ...options, timeZone: zone } : options)
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      return new Intl.DateTimeFormat(locale, options)
    }
  }
  const today = new Date(now)
  const yesterday = new Date(now)
  yesterday.setDate(today.getDate() - 1)
  const clock = format(time)
  const date = format(dated)
  const annual = format({ ...dated, year: 'numeric' })
  return {
    full: format({ dateStyle: 'full', timeStyle: 'long' }),
    label(at: number, style: 'dated' | 'message' | 'time' = 'message') {
      const value = new Date(at)
      if (!Number.isFinite(value.getTime())) return ''
      if (style === 'time') return clock.format(value)
      if (style === 'message') {
        if (value.toDateString() === today.toDateString()) return clock.format(value)
        if (value.toDateString() === yesterday.toDateString())
          return (lang === 'ko' ? '어제 ' : 'Yesterday ') + clock.format(value)
      }
      return (value.getFullYear() === today.getFullYear() ? date : annual).format(value)
    },
  }
}

// Lists format many rows in one locale. Rebuild only when the local calendar changes.
let cached: { key: string; calendar: ReturnType<typeof messageCalendar> } | undefined
export function formatDateTime(
  at: number,
  lang: string,
  style: 'dated' | 'message' | 'time' = 'dated',
  now = Date.now(),
) {
  const date = new Date(now)
  const key = lang + date.toDateString() + date.getTimezoneOffset()
  if (cached?.key !== key) cached = { key, calendar: messageCalendar(lang, now) }
  return cached.calendar.label(at, style)
}
