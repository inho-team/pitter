import type { ElectronApplication } from '@playwright/test'

// Records what the app saw while an element is picked, so that a missing note card tells where the pick stopped.
type Traced = typeof globalThis & { pickTrace?: string[] }

/** Starts recording on the page whose address ends with path. */
export const tracePick = (app: ElectronApplication, path: string) =>
  app.evaluate(({ webContents }, path) => {
    const from = Date.now()
    const seen: string[] = ((globalThis as Traced).pickTrace = [])
    const say = (what: string) => void seen.push(`${Date.now() - from} ms ${what}`)
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith(path))!
    // Listen before the picker, which may block the event.
    wc.prependListener('before-mouse-event', (_e, m) => say(`${m.type} ${m.x},${m.y} ${m.button ?? ''}`))
    wc.debugger.on('detach', (_e, reason) => say(`debugger detached: ${reason}`))
    wc.debugger.on('message', (_e, method) => {
      if (/^Overlay\.inspect|^Target\./.test(method)) say(method)
    })
    const send = wc.debugger.sendCommand.bind(wc.debugger)
    wc.debugger.sendCommand = async (method, params, sessionId) => {
      const sent = send(method, params, sessionId)
      if (!/^(DOM\.getNodeForLocation|Overlay\.setInspectMode|Input\.)/.test(method)) return sent
      const name = `${method} ${JSON.stringify(params)}${sessionId ? ' in an iframe' : ''}`
      say(`sent ${name}`)
      try {
        const reply: unknown = await sent
        say(`answered ${method} ${JSON.stringify(reply)}`)
        return reply
      } catch (e) {
        say(`failed ${method}: ${String(e)}`)
        throw e
      }
    }
    const capture = wc.capturePage.bind(wc)
    wc.capturePage = async (...args) => {
      say('capture started')
      try {
        const image = await capture(...args)
        say(`capture ended, empty: ${image.isEmpty()}`)
        return image
      } catch (e) {
        say(`capture failed: ${String(e)}`)
        throw e
      }
    }
  }, path)

/** What was recorded since tracePick. */
export const pickTrace = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as Traced).pickTrace?.join('\n') ?? 'nothing recorded')
