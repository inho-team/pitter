import { fileURLToPath } from 'node:url'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))

export const WEB = path('../../')
export const KNOWN = path('./known-findings.json')
export const RESULTS = path('../../test-results/stress')
/** Outside RESULTS, which Playwright empties when a run starts. */
export const BUNDLE = path('../../test-results/stress-bundle')
