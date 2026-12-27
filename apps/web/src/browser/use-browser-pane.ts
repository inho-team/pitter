import { groupIds } from '../chrome/tab-groups.js'
import { DEVICE_UNREACHABLE, isLoopbackHost, pageKey, type BrowserAct } from '@pitter/protocol'
import { useEffect, useRef, useState } from 'react'
import { placeOf, usePitter, type BrowserTab, type PitterStore } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { browserErrorText, isBlank } from './AddressBar.js'
import { useSaveOffer } from './SaveLoginBar.js'
import { useBar, usePanel } from './extensions/useExtensions.js'
import { usePageVoice } from './usePageVoice.js'
import { usePick } from './usePick.js'
import { usePlacedPage } from './usePlacedPage.js'

/** A dev server that is off (ERR_CONNECTION_REFUSED). Reopens by itself when it comes up. */
const REFUSED = -102
const RETRY_MS = 3000
export type BrowserPaneProps = {
  store: PitterStore
  tab: BrowserTab
  /** Whether it is visible on screen. With split tab groups, several tabs are visible together. */
  active: boolean
  /** Whether, among the visible ones, this is the group in use. Only this tab receives shortcuts. */
  focused?: boolean
}

function useBrowserPage({ store, tab, active, focused = active }: BrowserPaneProps) {
  const { t } = useI18n()
  const beside = usePitter(store, (s) => groupIds(s.groups).length === 2)
  const { pageId } = tab
  const api = store.client.browser
  const page = usePitter(store, (s) => s.browserPages[pageId])
  const hosts = usePitter(store, (s) => s.hosts)
  const selected = usePitter(store, (s) => s.selectedWorktree)
  const login = usePitter(store, (s) => s.browserLogin)
  const blank = isBlank(page)
  const show = active && !!page && !page.error && !page.sleeping && !page.remote && !blank
  const { area, still } = usePlacedPage(pageId, show)
  const pick = usePick(store, pageId, show)
  const voice = usePageVoice(store, pageId, show)
  const tell = (e: unknown) => store.notify(new Error(browserErrorText(e, t)))

  // Opens when viewed again after an app restart, or after being unloaded from memory for not being viewed.
  const woke = useRef(false)
  const sleeping = active && page?.sleeping === true
  useEffect(() => {
    if (!sleeping) woke.current = false
    if (!sleeping || woke.current) return
    woke.current = true
    void api.reload(pageId).catch(tell)
  })

  const downloads = usePitter(store, (s) => s.browserDownloads)
  const search = usePitter(store, (s) => s.browserSearch)
  /** Closed when 0. Raising it gives focus again. */
  const [finding, setFinding] = useState(0)
  const [addressing, setAddressing] = useState(0)
  const [history, setHistory] = useState(false)
  const [settings, setSettings] = useState(false)
  const prefs = usePitter(store, (s) => s.browserPrefs)
  const profiles = usePitter(store, (s) => s.browserProfiles)
  const [managing, setManaging] = useState(false)
  const [importing, setImporting] = useState(false)
  const passwords = window.pitter?.passwords
  const [vault, setVault] = useState(false)
  const offer = useSaveOffer(passwords, pageId)
  const extensions = window.pitter?.extensions
  const [extending, setExtending] = useState(false)
  const bar = useBar(extensions, pageId, active, `${page?.url} ${page?.loading} ${page?.sleeping} ${page?.profile}`)
  const panel = usePanel(extensions, pageId, active)
  const place = managing ? placeOf(store.get()) : undefined
  const pages = usePitter(store, (s) => s.browserPages)
  /** The hovered link. */
  const [link, setLink] = useState('')
  useEffect(() => {
    if (!active) return
    const off = window.pitter?.browser?.onHover?.((id, url) => id === pageId && setLink(url))
    return () => {
      off?.()
      setLink('')
    }
  }, [active, pageId])
  useEffect(() => {
    if (!active) return
    return passwords?.onUnfilled((id) => id === pageId && store.notify(new Error(t('passwords.unfilled'))))
  }, [active, pageId, passwords, store, t])
  const act = (a: BrowserAct) => void api.act(pageId, a).catch(tell)
  const open = (key: 'find' | 'address' | 'history' | 'pick' | 'copy') => {
    if (key === 'pick' || key === 'copy') return pick.start(key === 'pick' ? 'note' : 'copy')
    if (key === 'address') setAddressing((n) => n + 1)
    else if (key === 'history') setHistory(true)
    else if (show) setFinding((n) => n + 1)
  }
  const latest = useRef({ act, open })
  useEffect(() => {
    latest.current = { act, open }
  })
  // Shortcuts pressed while viewing the page are forwarded by the app; those pressed while this pane has focus are received here.
  useEffect(() => {
    if (!focused) return
    const off = window.pitter?.onCommand?.((cmd) => {
      if (cmd === 'browser-find') latest.current.open('find')
      if (cmd === 'browser-address') latest.current.open('address')
      if (cmd === 'browser-history') latest.current.open('history')
      if (cmd === 'browser-pick') latest.current.open('pick')
      if (cmd === 'browser-copy') latest.current.open('copy')
    })
    const onKey = (e: KeyboardEvent) => {
      const at = e.target as Element | null
      if (e.defaultPrevented || (at !== document.body && !at?.closest?.('[data-active-pane]'))) return
      const key = pageKey(
        { code: e.code, meta: e.metaKey, control: e.ctrlKey, alt: e.altKey, shift: e.shiftKey },
        navigator.platform.startsWith('Mac'),
      )
      if (!key) return
      e.preventDefault()
      const { act, open } = latest.current
      if (key === 'find' || key === 'address' || key === 'history' || key === 'pick') open(key)
      else if (key === 'back') void api.back(pageId).catch(() => {})
      else if (key === 'zoomIn') act({ do: 'zoom', to: 'in' })
      else if (key === 'zoomOut') act({ do: 'zoom', to: 'out' })
      else if (key === 'zoomReset') act({ do: 'zoom', to: 'reset' })
      else act({ do: key })
    }
    window.addEventListener('keydown', onKey)
    return () => {
      off?.()
      window.removeEventListener('keydown', onKey)
    }
  }, [focused, api, pageId])

  return {
    store,
    tab,
    active,
    focused,
    t,
    beside,
    pageId,
    api,
    page,
    hosts,
    selected,
    login,
    blank,
    show,
    area,
    still,
    pick,
    voice,
    tell,
    downloads,
    search,
    finding,
    setFinding,
    addressing,
    history,
    setHistory,
    settings,
    setSettings,
    prefs,
    profiles,
    managing,
    setManaging,
    importing,
    setImporting,
    passwords,
    vault,
    setVault,
    offer,
    extensions,
    extending,
    setExtending,
    bar,
    panel,
    place,
    pages,
    link,
    act,
    open,
  }
}

export function useBrowserPane(props: BrowserPaneProps) {
  const base = useBrowserPage(props)
  const { active, pageId, api, page } = base
  const local = isLoopbackHost(URL.parse(page?.url ?? '')?.hostname ?? '')
  const retry =
    active && local && (page?.error?.code === REFUSED || page?.error?.code === DEVICE_UNREACHABLE) && !page.loading
      ? page.url
      : undefined
  useEffect(() => {
    if (!retry) return
    const timer = setInterval(() => void api.navigate(pageId, retry).catch(() => {}), RETRY_MS)
    return () => clearInterval(timer)
  }, [api, pageId, retry])

  return { ...base, local, retry }
}

export type BrowserPaneModel = ReturnType<typeof useBrowserPane>
