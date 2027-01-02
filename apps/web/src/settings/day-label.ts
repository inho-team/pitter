/** A date without a time, worded like formatDateTime. A 'YYYY-MM-DD' string is a calendar day in the reader's own zone. */
export function dayLabel(day: string | number, lang: string, now = new Date()) {
  const date = new Date(typeof day === 'number' ? day : day + 'T12:00')
  if (!Number.isFinite(date.getTime())) return String(day)
  return new Intl.DateTimeFormat(lang === 'ko' ? 'ko-KR' : 'en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  }).format(date)
}
