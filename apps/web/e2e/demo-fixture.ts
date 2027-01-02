import { expect, test as baseTest } from '@playwright/test'

export const base = new URL(process.env.PITTER_DEMO_URL!)

// Keep these checks active for navigation, reloads and interactions, including requests from child frames.
export const test = baseTest.extend({
  page: async ({ context, page }, runTest) => {
    const problems: string[] = []
    page.on('popup', () => problems.push('Unexpected popup'))
    page.on('pageerror', (error) => problems.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text())
    })
    context.on('serviceworker', () => problems.push('Unexpected service worker'))
    await context.routeWebSocket('**/*', (socket) => {
      problems.push('Unexpected WebSocket')
      return socket.close()
    })
    await context.route('**/*', (route) => {
      const request = route.request()
      const url = new URL(request.url())
      if (
        url.origin !== base.origin ||
        !url.pathname.startsWith(base.pathname) ||
        /\/(api|cli)(\/|$)/i.test(decodeURIComponent(url.pathname))
      ) {
        problems.push(request.method() + ' ' + url.origin + url.pathname)
        return route.abort()
      }
      return route.continue()
    })
    await runTest(page)
    expect(problems).toEqual([])
  },
})
