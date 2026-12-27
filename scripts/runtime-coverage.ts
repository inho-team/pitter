// Leave ordinary Vitest runs and local --coverage flags alone.
export function runtimeCoverage(mobile = false) {
  if (process.env.PITTER_COVERAGE !== '1') return {}
  return {
    coverage: {
      enabled: true,
      include: mobile ? ['src/**/*.{ts,tsx}', 'app/**/*.{ts,tsx}'] : ['src/**/*.{ts,tsx}'],
      reporter: ['text-summary', 'json-summary'],
    },
  }
}
