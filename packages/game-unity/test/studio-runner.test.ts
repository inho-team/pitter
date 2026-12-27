import { it } from 'vitest'
import { runnerProbe } from './studio-probe.js'

it.skipIf(process.env.PITTER_UNITY_RUNNER_TEST !== '1' || !!process.env.CI)(
  'runs Edit Mode and Play Mode suites via the native Studio command handler',
  () => runnerProbe(),
  1250000,
)
