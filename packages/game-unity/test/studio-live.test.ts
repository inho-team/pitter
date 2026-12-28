import { it } from 'vitest'
import { liveProbe } from './studio-probe.js'

it.skipIf(process.env.PITTER_UNITY_STUDIO_TEST !== '1' || !!process.env.CI)(
  'drives a real editor through Studio, captures a camera and confirms both play transitions',
  () => liveProbe(),
  360000,
)
