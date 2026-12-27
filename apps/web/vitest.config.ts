import { runtimeCoverage } from '../../scripts/runtime-coverage.js'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  test: { ...runtimeCoverage(), environment: 'jsdom', include: ['**/*.test.{ts,tsx}'], setupFiles: ['test/setup.ts'] },
})
