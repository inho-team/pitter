import type { Page } from '@playwright/test'

export type Conditions = {
  /** Milliseconds before the first byte. */
  latency: number
  /** Bytes per second. */
  download: number
  upload: number
}

/** The values behind `Slow 3G` in Chrome DevTools. */
export const SLOW_3G: Conditions = { latency: 2000, download: 50_000, upload: 50_000 }

/** Slows down every HTTP request of a Chromium page. WebSocket messages are not slowed. Returns how to end it. */
export async function throttle(page: Page, { latency, download, upload }: Conditions): Promise<() => Promise<void>> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency,
    downloadThroughput: download,
    uploadThroughput: upload,
  })
  return () => cdp.detach()
}
