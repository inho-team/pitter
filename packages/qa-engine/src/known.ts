import * as z from 'zod'
import { fingerprint, QaNewFinding } from './contract.js'

/** An existing problem that is accepted until its issue is fixed. The readable fields must produce the fingerprint. */
export const KnownFinding = QaNewFinding.pick({ view: true, category: true, rule: true, where: true })
  .extend({ fingerprint: z.string(), issue: z.int().positive() })
  .strict()
  .refine((known) => known.fingerprint === fingerprint(known), {
    path: ['fingerprint'],
    error: 'Does not match the finding',
  })
export type KnownFinding = z.infer<typeof KnownFinding>
export const KnownFindings = z.array(KnownFinding)

/** Compares what one checked view reported with the accepted list. `gone` entries no longer occur there. */
export function compareKnown(view: string, found: readonly QaNewFinding[], known: readonly KnownFinding[]) {
  const accepted = known.filter((entry) => entry.view === view)
  const seen = new Set(found.map(fingerprint))
  const listed = new Set(accepted.map((entry) => entry.fingerprint))
  return {
    fresh: found.filter((finding) => !listed.has(fingerprint(finding))),
    gone: accepted.filter((entry) => !seen.has(entry.fingerprint)),
  }
}
