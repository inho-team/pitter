import type { DesktopUpdate, ReleaseNote } from '@pitter/protocol'

type Offer = { next: string; notes: ReleaseNote[]; mandatory?: boolean }

/** What the app shows about a version on offer. */
export function offerNews(u: Offer, phase: DesktopUpdate['phase'], progress?: number) {
  return {
    version: u.next,
    ...(u.mandatory ? { mandatory: true } : {}),
    notes: u.notes,
    ready: phase === 'verified' || phase === 'installing',
    phase,
    ...(progress === undefined ? {} : { progress }),
  }
}
