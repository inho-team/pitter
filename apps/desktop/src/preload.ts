import { deviceFetch } from '@pitter/app-core/device-proof'
// Passes Pitter info to the screen. With contextIsolation and sandbox, no Node features are passed.
import type {
  DesktopUpdateBridge,
  DesktopUpdate,
  ExtensionNews,
  ExtensionPanel,
  ExtensionPrompt,
} from '@pitter/protocol'
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import {
  UNITY_STUDIO,
  UNITY_CHANGED,
  UNITY_SNAPSHOT,
  BROWSER_CAPTURE,
  BROWSER_COPY,
  BROWSER_INSERT,
  BROWSER_HOVER,
  BROWSER_FOCUS,
  BROWSER_PLACE,
  EXTENSIONS,
  EXTENSION_SHOW,
  PASSWORDS,
  PASSWORD_OFFERS,
  PASSWORD_UNFILLED,
  NETWORK_GET,
  NETWORK_SET,
  OPEN_LOCAL_PROJECT,
  OPEN_PREVIEW,
  DESKTOP_GET,
  DESKTOP_PATCH,
  UPDATE_NOW,
  UPDATE_GET,
  UPDATE_ACT,
  UPDATE_NEWS,
  CAFFEINATE_GET,
  CAFFEINATE_SET,
  COMMAND_CHANNEL,
  MAIL_LINK,
  NOTIFY_CHANNEL,
  REMOTE_PAUSE,
  REMOTE_CONNECT,
  REMOTE_GET,
  ASSISTANT_UNLOCK,
  TOKEN_GET,
  type DesktopCommand,
} from './commands.js'

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? ''
const remote = arg('pitter-remote') === '1'
const listen = (channel: string, cb: (v: unknown) => void) => {
  const listener = (_e: unknown, v: unknown) => cb(v)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}
const onCommand = (cb: (cmd: DesktopCommand) => void) => {
  const listener = (_e: unknown, cmd: DesktopCommand) => cb(cmd)
  ipcRenderer.on(COMMAND_CHANNEL, listener)
  return () => ipcRenderer.removeListener(COMMAND_CHANNEL, listener)
}

/** Converts extension host notifications to the events the desktop window consumes. */
const EXTENSION_NEWS: Record<string, (v: unknown) => ExtensionNews> = {
  'browserExtensions:changed': () => ({ kind: 'list' }),
  'browserExtensions:toolbarChanged': (v) => ({ kind: 'bar', profileId: (v as { profileId: string }).profileId }),
  'browserExtensions:popupRequested': (v) => {
    const { browserPageId, extensionId } = v as { browserPageId: string; extensionId: string }
    return { kind: 'popup', pageId: browserPageId, extensionId }
  },
  'browserExtensions:sidePanelsChanged': (v) => ({ kind: 'panels', panels: v as ExtensionPanel[] }),
  'browserExtensions:installPromptRequested': (v) => ({ kind: 'prompt', prompt: v as ExtensionPrompt }),
  'browserExtensions:installPromptClosed': (v) => ({
    kind: 'promptClosed',
    requestId: (v as { requestId: string }).requestId,
  }),
  [EXTENSION_SHOW]: (v) => ({ kind: 'show', pageId: String(v) }),
}

/**
 * The screen comes from the server on the local Mac, so its version may differ from the remote app. Passed under both names so screens from when it was named krill (up to 0.4.1) can read it.
 */
const expose = (api: Record<string, unknown>) => {
  contextBridge.exposeInMainWorld('pitter', api)
  contextBridge.exposeInMainWorld('krill', api)
}

const globalVoice =
  arg('pitter-voice') === '1'
    ? {
        settings: (action: unknown) => ipcRenderer.invoke('voice-settings', action),
        onCommand: (cb: (command: unknown) => void) => listen('voice-command', cb),
        reply: (value: unknown) => ipcRenderer.send('voice-reply', value),
      }
    : undefined
// Only accept remote actions synchronously during a trusted click or Escape inside the update card. The main process
// resolves the file and URLs itself and checks the sender, origin, version and phase.
let gesture: { event: Event; action: string } | undefined
if (remote) {
  window.addEventListener(
    'click',
    (event) => {
      const action =
        event.isTrusted && event.target instanceof Element && event.target.closest('button')?.dataset.updateAction
      gesture = action ? { event, action } : undefined
    },
    true,
  )
  window.addEventListener(
    'keydown',
    (event) => {
      const dismiss =
        event.isTrusted &&
        event.key === 'Escape' &&
        !event.repeat &&
        !event.isComposing &&
        event.target instanceof Element &&
        event.target.closest('[data-update-dismissible]')
      gesture = dismiss ? { event, action: 'later' } : undefined
    },
    true,
  )
}
function userGesture(action: string) {
  const active = gesture?.action === action && gesture.event.eventPhase !== Event.NONE
  gesture = undefined
  return active
}
const updates: DesktopUpdateBridge = {
  get: () => ipcRenderer.invoke(UPDATE_GET),
  onUpdate: (cb) => listen(UPDATE_NEWS, (news) => cb(news as DesktopUpdate | undefined)),
  check: () => (remote && !userGesture('check') ? Promise.resolve(false) : ipcRenderer.invoke(UPDATE_NOW)),
  act: (action, version) =>
    remote && !userGesture(action) ? Promise.resolve(false) : ipcRenderer.invoke(UPDATE_ACT, action, version),
}
if (location.protocol === 'file:') {
  // Connection screen of the remote desktop (a file in the app): saves the address of Pitter on the local Mac.
  contextBridge.exposeInMainWorld('pitterConnect', {
    current: () => ipcRenderer.invoke(REMOTE_GET) as Promise<string | undefined>,
    save: (url: string) => ipcRenderer.invoke(REMOTE_CONNECT, String(url)) as Promise<string | undefined>,
  })
} else if (remote) {
  ipcRenderer.on(REMOTE_PAUSE, async (event, origin: string) => {
    const port = event.ports[0]
    if (!port) return
    let ok = false
    try {
      if (origin !== location.origin) return
      const response = await deviceFetch('/api/v1/computer/pause', {
        method: 'POST',
        mode: 'same-origin',
        redirect: 'error',
        signal: AbortSignal.timeout(4500),
      })
      ok = response.ok && (await response.json())?.ok === true
    } catch {
      // The main process warns the user if the paired Mac cannot confirm the stop.
    } finally {
      port.postMessage(ok)
      port.close()
    }
  })
  // Remote desktop: the session token and sleep prevention are not passed to the screen of Pitter on the local Mac (it connects with a device cookie).
  expose({
    sessionToken: '',
    appVersion: arg('pitter-version'),
    platform: process.platform,
    remote: true,
    onCommand,
    updates,
    globalVoice,
    notify: (
      title: string,
      body: string,
      tag: string,
      sessionAlert = false,
      target?: import('@pitter/protocol').AlertTarget,
    ) =>
      ipcRenderer.send(NOTIFY_CHANNEL, {
        title: String(title),
        body: String(body),
        tag: String(tag),
        sessionAlert,
        target,
      }),
  })
} else {
  expose({
    // The screen reads this right at startup, so it is received synchronously. main gives it only to the main frame of the Pitter server origin.
    sessionToken: String(ipcRenderer.sendSync(TOKEN_GET) ?? ''),
    assistantUnlock: () => ipcRenderer.sendSync(ASSISTANT_UNLOCK),
    appVersion: arg('pitter-version'),
    platform: process.platform,
    onCommand,
    updates,
    globalVoice,
    unity: (action: string) => ipcRenderer.invoke(UNITY_STUDIO, action),
    unitySnapshot: () => ipcRenderer.invoke(UNITY_SNAPSHOT),
    onUnityChange: (cb: () => void) => listen(UNITY_CHANGED, cb),
    ...(arg('pitter-projects') === '1' ? { openLocalProject: () => ipcRenderer.invoke(OPEN_LOCAL_PROJECT) } : {}),
    openPreview: (request: unknown) => ipcRenderer.invoke(OPEN_PREVIEW, request),
    /** Path on this computer of a dropped or copied file. Empty string if it did not come from a file. */
    filePath: (file: File) => webUtils.getPathForFile(file),
    browser: {
      place: (pageId: string, bounds: unknown) => ipcRenderer.send(BROWSER_PLACE, String(pageId), bounds),
      capture: (pageId: string) => ipcRenderer.invoke(BROWSER_CAPTURE, String(pageId)) as Promise<string>,
      copy: (what: { text: string } | { png: string }) => ipcRenderer.invoke(BROWSER_COPY, what) as Promise<boolean>,
      insertText: (pageId: string, text: string) =>
        ipcRenderer.invoke(BROWSER_INSERT, String(pageId), String(text)) as Promise<boolean>,
      onHover: (cb: (pageId: string, url: string) => void) => {
        const listener = (_e: unknown, pageId: string, url: string) => cb(pageId, url)
        ipcRenderer.on(BROWSER_HOVER, listener)
        return () => ipcRenderer.removeListener(BROWSER_HOVER, listener)
      },
      /** Focus entered the placed page. spaceId comes only for a page of an agent space. */
      onFocus: (cb: (pageId: string, spaceId?: string) => void) => {
        const listener = (_e: unknown, pageId: string, spaceId?: string) => cb(pageId, spaceId)
        ipcRenderer.on(BROWSER_FOCUS, listener)
        return () => ipcRenderer.removeListener(BROWSER_FOCUS, listener)
      },
    },
    /** A link pressed in a message. The screen shows the address and asks before opening it. */
    mail: { onLink: (cb: (url: unknown) => void) => listen(MAIL_LINK, cb) },
    passwords: {
      act: (a: unknown) => ipcRenderer.invoke(PASSWORDS, a) as Promise<unknown>,
      onOffers: (cb: (all: unknown) => void) => listen(PASSWORD_OFFERS, cb),
      onUnfilled: (cb: (pageId: unknown) => void) => listen(PASSWORD_UNFILLED, cb),
    },
    extensions: {
      act: (a: unknown) => ipcRenderer.invoke(EXTENSIONS, a) as Promise<unknown>,
      onNews: (cb: (n: ExtensionNews) => void) => {
        const offs = Object.entries(EXTENSION_NEWS).map(([ch, make]) => listen(ch, (v) => cb(make(v))))
        return () => offs.forEach((off) => off())
      },
    },
    network: {
      get: () => ipcRenderer.invoke(NETWORK_GET),
      save: (value: unknown) => ipcRenderer.invoke(NETWORK_SET, value),
    },
    desktopOptions: {
      get: () => ipcRenderer.invoke(DESKTOP_GET),
      patch: (value: unknown) => ipcRenderer.invoke(DESKTOP_PATCH, value),
      check: updates.check,
      act: updates.act,
      onUpdate: (cb: (news: unknown) => void) => listen(UPDATE_NEWS, cb),
    },
    caffeinate: {
      get: () => ipcRenderer.invoke(CAFFEINATE_GET) as Promise<unknown>,
      set: (s: unknown) => ipcRenderer.invoke(CAFFEINATE_SET, s) as Promise<unknown>,
    },
  })
}
