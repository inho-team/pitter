import { messageCalendar } from '@pitter/protocol'

export const dayCodes = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU']
export const presets = ['autoHourly', 'autoDaily', 'autoWeekdays', 'autoWeekly', 'autoCustom'] as const
export type Repeat = { preset: (typeof presets)[number]; time: string; days: string[]; raw: string }
export function parseRepeat(raw: string): Repeat {
  const custom: Repeat = { preset: 'autoCustom', time: '09:00', days: ['MO'], raw }
  const match = /^FREQ=(HOURLY|DAILY|WEEKLY)(?:;BYDAY=([A-Z,]+))?(?:;BYHOUR=(\d{1,2}))?(?:;BYMINUTE=(\d{1,2}))?$/.exec(
    raw,
  )
  if (!match) return custom
  const [, frequency, byDay, h, m] = match
  if ((frequency === 'WEEKLY') !== !!byDay || (frequency === 'HOURLY' && h)) return custom
  const days = byDay?.split(',') ?? ['MO']
  if (days.some((d) => !dayCodes.includes(d)) || Number(h) > 23 || Number(m) > 59) return custom
  const preset =
    frequency === 'HOURLY'
      ? 'autoHourly'
      : frequency === 'DAILY'
        ? 'autoDaily'
        : byDay === 'MO,TU,WE,TH,FR'
          ? 'autoWeekdays'
          : 'autoWeekly'
  return { preset, days, time: (h ?? '9').padStart(2, '0') + ':' + (m ?? '0').padStart(2, '0'), raw }
}
export function repeatRule(r: Repeat) {
  if (r.preset === 'autoCustom') return r.raw.trim()
  if (!r.time) return ''
  const [hour, minute] = r.time.split(':').map(Number)
  if (r.preset === 'autoHourly') return 'FREQ=HOURLY;BYMINUTE=' + minute
  const time = ';BYHOUR=' + hour + ';BYMINUTE=' + minute
  if (r.preset === 'autoDaily') return 'FREQ=DAILY' + time
  const days = r.preset === 'autoWeekdays' ? dayCodes.slice(0, 5) : r.days
  return days.length ? 'FREQ=WEEKLY;BYDAY=' + days.join(',') + time : ''
}
export function scheduleTime(timestamp: number, zone: string, lang: string, now = Date.now()) {
  let known = zone
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
  } catch {
    known = 'UTC'
  }
  return messageCalendar(lang, now, known).label(timestamp, 'dated') + ' (' + known + ')'
}
/** The time people read at a glance. The full time with its zone stays in `scheduleTime`, for a tooltip. */
export function shortScheduleTime(timestamp: number, zone: string, lang: string) {
  try {
    return new Date(timestamp).toLocaleString(lang, {
      timeZone: zone,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    })
  } catch {
    return scheduleTime(timestamp, zone, lang)
  }
}
export function localStart(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
