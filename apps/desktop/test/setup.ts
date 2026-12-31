import { _electron } from '@playwright/test'

// Playwright keeps the app's output to itself, so a failed start would only show up as a missing window.
const launch = _electron.launch.bind(_electron)
_electron.launch = async (options) => {
  const app = await launch(options)
  app.process().stderr?.on('data', (d: Buffer) => {
    const text = d.toString()
    if (text.includes('[pitter] Could not start')) process.stderr.write(text)
  })
  return app
}
