import { runtimeCoverage } from '../../scripts/runtime-coverage.js'
import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { setupFiles: ['./test/mock-proof.ts'], ...runtimeCoverage(true) } })
