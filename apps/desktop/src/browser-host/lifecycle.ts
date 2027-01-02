import { BrowserWindow } from 'electron'
import { AGENT_BUSY_SCRIPT, BUSY_SCRIPT, dueToRest, memoryCritical, RECENT_AUDIO_MS } from '../browser-rest.js'
import { passkeyUrl } from '../passkeys/requests.js'
import {
  type Page,
  DOCS,
  jarOf,
  type Rect,
  CLOSE_READ_MS,
  SAVE_READ_MS,
  SHOT_WORLD,
  ROUTE_ERRORS,
  type Opening,
  type Act,
  type HostState,
  type HostRuntime,
} from './contracts.js'

async function prepareNavigation(state: HostState, host: HostRuntime, p: Page, url: string) {
  // Opening before the proxy is set would open this computer's localhost.
  await host.routes.get(p.jar)
  await host.loginOf(p.jar).ready()
  // Electron drops requests that start loading before all extensions are on.
  await host.ext.ready(host.profileOf(p.jar))
  const current = () => p.next === url && host.pages.get(p.id) === p
  // A fresh tab cannot answer display commands until its first document starts.
  if (!current() || !host.live(p.id)?.getURL()) return
  // The new document can read its settings before did-start-navigation finishes applying them.
  host.look(p, url, state.events?.displayOf(url).scheme)
  while (p.applyingDisplay && current()) await p.applyingDisplay
}

export function createLifecycle(state: HostState, host: () => HostRuntime) {
  const mute = (p: Page, on: boolean) => {
    if (p.owner !== 'user') return
    p.view.webContents.setAudioMuted(on)
    state.events?.state(p.id, { muted: on })
  }
  const answerAsk = (p: Page, a: Act<'answer'>) => {
    if (p.ask?.view.id !== a.id) return
    // Keeps the user from being trapped by a page that keeps showing dialogs after cancelling. Pressing again lifts it.
    if (!a.ok && !a.always) p.quiet = true
    return host().settle(p, a)
  }
  const answerPasskey = (p: Page, a: Act<'passkey'>) => {
    const asked = p.passkeys?.waiting
    if (!asked || asked.id !== a.id) return
    if (a.to === 'open') return host().openExternal(passkeyUrl(p.view.webContents.getURL(), asked.from))
    p.passkeys?.cancel()
    return void host().dropAccounts(p)
  }
  const viewAs = (p: Page, id: Act<'view'>['id']) => {
    // Agent pages have the agent's CDP attached and set their size separately.
    if (p.owner !== 'user') return
    p.emulation.view = id ?? undefined
    host().emulate(p)
    host().look(p, p.view.webContents.getURL(), p.emulation.scheme)
    state.events?.state(p.id, { view: id })
  }

  /** Converts bounds sent by the screen to window coordinates. null if hidden and without size, undefined if the value is unusable. */
  const areaIn = (w: BrowserWindow | undefined, bounds: unknown): Rect | null | undefined => {
    const b = bounds as Partial<Rect> | undefined
    const n = [b?.x, b?.y, b?.width, b?.height]
    if (!w || w.isDestroyed() || !n.every((v): v is number => Number.isFinite(v))) return undefined
    const zoom = w.webContents.getZoomFactor()
    const [x, y, width, height] = n.map((v) => Math.round(v * zoom)) as [number, number, number, number]
    return width < 1 || height < 1 ? null : { x, y, width, height }
  }
  const putPage = (p: Page, w: BrowserWindow, at: Rect) => {
    const resized = p.area?.width !== at.width || p.area.height !== at.height
    p.area = at
    if (resized && p.emulation.view) host().emulate(p)
    else host().lay(p)
    if (p.placed) return
    // With split tab groups, several pages are placed together. An agent space has one tab, so only one of its pages is visible.
    if (p.owner === 'agent')
      for (const other of host().pages.values()) if (other.spaceId === p.spaceId) host().detach(other)
    p.placed = true
    if (host().profileOf(p.jar)) host().ext.active(p.id)
    if (p.owner === 'agent') {
      if (state.stage && !state.stage.isDestroyed()) state.stage.contentView.removeChildView(p.view)
      p.view.setBorderRadius(8)
    }
    w.contentView.addChildView(p.view)
    if (p.wantsFocus) p.view.webContents.focus()
    p.wantsFocus = false
  }

  /** There is typed text, a submitted form, a question waiting for an answer, or an address to continue to. */
  const unfinished = (p: Page) => p.dirty === true || p.post === true || p.ask !== undefined || p.next !== undefined

  // Temporary takeovers still belong to the agent. Remote users can be watching an unplaced page.
  const canRest = (p: Page) =>
    p.owner === 'user' || (host().taken.has(p.spaceId) && state.events?.kept(p.spaceId) === true)

  /** Whether unloading the tab would lose something. false only when it certainly would not. */
  const protectedPage = (p: Page, agent: boolean) =>
    agent ? p.owner !== 'agent' || host().taken.has(p.spaceId) || !!p.passkeys?.waiting : !canRest(p)
  const inUse = async (p: Page, agent = false): Promise<boolean> => {
    const wc = p.view.webContents
    const now = () =>
      host().pages.get(p.id) !== p ||
      wc.isDestroyed() ||
      protectedPage(p, agent) ||
      host().seen(p) ||
      unfinished(p) ||
      state.events?.linked(p.id) === true ||
      host().inspecting.has(p.id) ||
      wc.isLoading() ||
      wc.isCurrentlyAudible() ||
      wc.isBeingCaptured() ||
      host().docks.isOpen(p.id, wc) ||
      Date.now() - (p.quietAt ?? 0) < RECENT_AUDIO_MS ||
      !/^https?:/.test(wc.getURL()) ||
      // A site that sends notifications from the background.
      state.events?.answered(host().origin(wc.getURL()), 'notifications') === true ||
      [...host().downloads.values()].some((d) => d.view.state === 'active')
    if (now()) return true
    let limit: NodeJS.Timeout | undefined
    const busy: unknown = await Promise.race([
      wc
        .executeJavaScriptInIsolatedWorld(SHOT_WORLD, [{ code: agent ? AGENT_BUSY_SCRIPT : BUSY_SCRIPT }])
        .catch(() => true),
      new Promise((r) => (limit = setTimeout(() => r(true), SAVE_READ_MS))),
    ])
    clearTimeout(limit)
    return busy !== false || now()
  }
  const canSleepAgent = async (id: string) => {
    const p = host().pages.get(id)
    return !!p && !(await inUse(p, true))
  }
  const nap = async (p: Page): Promise<void> => {
    // A tab still in use starts counting from zero again.
    if (await inUse(p)) {
      if (p.dirty || p.placed) p.hidden = 0
      return
    }
    if (p.owner === 'user') await host().note(p, CLOSE_READ_MS)
    if (host().pages.get(p.id) !== p || host().seen(p) || !canRest(p)) return
    sleep(p)
  }
  /** Destroys the page and keeps only its back and forward history. */
  const sleep = (p: Page) => {
    const { navigationHistory: h } = p.view.webContents
    host().naps.set(p.id, { index: h.getActiveIndex(), entries: h.getAllEntries() })
    host().forget(p)
    state.events?.napped(p.id)
    host().ext.napped(p.id)
    p.view.webContents.close()
  }
  const tick = async (minutes = 1): Promise<void> => {
    const hidden = new Map<string, number>()
    for (const p of host().pages.values()) {
      p.hidden = canRest(p) && !host().seen(p) ? p.hidden + minutes : 0
      if (p.hidden) hidden.set(p.id, p.hidden)
    }
    const due = dueToRest(hidden, state.events?.restHours() ?? 0, critical())
    await Promise.all(due.map((id) => nap(host().pages.get(id)!)))
  }
  const critical = () => {
    try {
      return memoryCritical(process.platform, process.getSystemMemoryInfo())
    } catch {
      return false
    }
  }
  // Timers stop while the computer sleeps, so only awake time is counted.
  setInterval(() => void tick(), 60_000).unref()

  /** Opens an address. My tabs open it after saved logins are restored. */
  const go = (p: Page, url: string) => {
    const kept = host().naps.get(p.id)
    host().naps.delete(p.id)
    const back = kept?.entries[kept.index]?.url === url ? kept : undefined
    const load = () => {
      const wc = host().live(p.id)
      void (back ? wc?.navigationHistory.restore(back) : wc?.loadURL(url))?.catch(() => {})
    }
    if (p.owner === 'agent' && host().vias.has(p.jar)) {
      p.next = url
      const current = () => host().pages.get(p.id) === p && p.next === url
      p.ready = Promise.resolve(host().routes.get(p.jar)).then(
        () => {
          if (current()) load()
        },
        () => {
          if (current()) state.events?.state(p.id, { url, loading: false, error: ROUTE_ERRORS.unreachable })
        },
      )
      return
    }
    if (p.owner !== 'user' || p.jar === DOCS) return load()
    p.next = url
    const mine = () => {
      // If the address changed while waiting, open only the new one.
      if (p.next !== url || host().pages.get(p.id) !== p) return false
      delete p.next
      return true
    }
    void prepareNavigation(state, host(), p, url).then(
      () => mine() && load(),
      () => mine() && state.events?.state(p.id, { url, loading: false, error: ROUTE_ERRORS.unreachable }),
    )
  }

  const open = (o: Opening): void => {
    const { pageId, spaceId, owner, url, profile, doc, via } = o
    const jar = doc
      ? DOCS
      : owner === 'user'
        ? jarOf(profile, via)
        : via
          ? spaceId + ':' + jarOf(undefined, via)
          : spaceId
    const waiting = host().held.get(jar)
    if (waiting) return void waiting.set(pageId, o)
    if (via) host().vias.set(jar, via)
    const p = host().add({ id: pageId, spaceId, owner, jar })
    // Do not load an empty new tab. A late about:blank would overwrite the address just typed and also stay in the back history.
    if (owner === 'user' && url === 'about:blank') return state.events?.state(pageId, { loading: false })
    // Restore a kept page directly. The agent's blank-page bootstrap clears navigation history.
    if (owner === 'user' || via || host().naps.has(pageId)) return go(p, url)
    // A page that has never opened a document does not answer CDP commands (stage 2 test). Show a blank page first so it is not
    // tied up by an address whose server does not answer. Failure is reported through did-fail-load.
    p.ready = p.view.webContents.loadURL('about:blank').catch(() => {})
    if (url === 'about:blank') return
    p.blank = true
    void p.ready.then(() =>
      host()
        .live(pageId)
        ?.loadURL(url)
        .catch(() => {}),
    )
  }

  return {
    unfinished,
    canSleepAgent,
    memoryCritical: critical,
    mute,
    answerAsk,
    answerPasskey,
    viewAs,
    areaIn,
    putPage,
    sleep,
    tick,
    go,
    open,
  }
}
