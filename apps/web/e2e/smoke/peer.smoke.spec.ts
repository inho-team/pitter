import { expect } from '@playwright/test'
import { test } from './fixture.js'

test('computer QR round trip previews the destination, releases the camera and rejects self pairing', async ({
  page,
  app,
}) => {
  await app.local('remote', { enabled: true }, 'PATCH')
  await page.goto(app.url)
  await page.getByRole('button', { name: 'Phone access', exact: true }).first().click()
  const panel = page.locator('[data-setting="computerSync"]')
  await panel.getByRole('button', { name: 'Create invitation' }).click()
  const qr = panel.getByRole('img', { name: 'Computer invitation QR code' })
  await expect(qr).toBeVisible()
  const stopped = await qr.evaluateHandle(async (el) => {
    const image = el as HTMLImageElement
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = image.naturalWidth
    const ctx = canvas.getContext('2d')!
    const stream = canvas.captureStream(12)
    const timer = setInterval(() => ctx.drawImage(image, 0, 0), 70)
    navigator.mediaDevices.getUserMedia = async () => stream
    return () => {
      clearInterval(timer)
      return stream.getTracks().every((track) => track.readyState === 'ended')
    }
  })
  await panel.getByRole('button', { name: 'Scan QR code' }).click()
  await expect(panel.getByText(/Share data with mac.tail1.ts.net/)).toBeVisible()
  expect(await stopped.evaluate((check) => check())).toBe(true)
  expect((await app.local('peers', undefined, 'GET')).peers).toHaveLength(0)
  await panel.getByRole('button', { name: 'Connect and sync' }).click()
  await expect(panel.getByRole('alert')).toBeVisible()
  expect((await app.local('peers', undefined, 'GET')).peers).toHaveLength(0)
})
