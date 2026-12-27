import { calendarDay, type BriefingCounts, type CalendarClient, type MailBriefing } from '@pitter/protocol'

export type BriefingSources = {
  signal?: AbortSignal
  calendar?: (Pick<CalendarClient, 'list'> & { status(): { connected: boolean } }) | undefined
  mail?: { briefing(limit: number): Promise<MailBriefing[]> } | undefined
}

async function events(day: string, calendar: BriefingSources['calendar']) {
  if (!calendar?.status().connected) return
  return calendarDay(await calendar.list(day.slice(0, 7)), day).length
}
async function unread(mail: BriefingSources['mail']) {
  if (!mail) return
  const boxes = await mail.briefing(0)
  if (!boxes.length || boxes.some((b) => b.unread === null)) return
  return { accounts: boxes.length, unread: boxes.reduce((n, b) => n + (b.unread ?? 0), 0) }
}

/** Called only after alert policy has reserved a slot. No titles or addresses reach push. */
export async function briefingCounts(day: string, pitter: number, sources: BriefingSources): Promise<BriefingCounts> {
  const [calendar, mail] = await Promise.all([
    events(day, sources.calendar).catch(() => undefined),
    unread(sources.mail).catch(() => undefined),
  ])
  return { pitter, ...(calendar === undefined ? {} : { calendar }), ...(mail ? { mail } : {}) }
}
