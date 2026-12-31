import { fileURLToPath } from 'node:url'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))

export const BASELINES = path('./baselines')
export const KNOWN = path('./known-findings.json')
export const REGRESSIONS = path('./regressions')
export const RESULTS = path('../../test-results/qa')
/** Outside RESULTS, which Playwright empties when a run starts. */
export const BUNDLE = path('../../test-results/qa-bundle')
/** One bundle for each persona, and the issue candidates of all of them. */
export const PERSONA_BUNDLES = path('../../test-results/qa-personas')
