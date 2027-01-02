import { useLineReader } from './composer-draft-read.js'
import { usePaneViewing } from '../api/use-viewing.js'
import { useWebLink } from '../browser/link-context.js'
import { baseFont } from './PaneActions.js'
import { usePanePreferences, terminalOptions, attachPreferences } from './pane-preferences.js'
import { createRendering } from './rendering.js'
import { renderTheme, xtermTheme } from './xterm-theme.js'
import { useSentImages } from './TerminalImages.js'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { measureWideEmoji, terminalReply } from '@pitter/protocol'
import { useTerminalChat } from './TerminalChat.js'
import { browserUrl } from './terminal-links.js'
import { usePaneDialogs, useTitleEditor } from './PaneDialogs.js'
import { registerTerminalLinks } from './terminal-link-actions.js'
import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import { type SearchState, type SearchHandle } from './TerminalSearch.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { type PitterStore, type TerminalTab, type Pane } from '../api/store.js'
import { useI18n } from '../i18n/index.js'
import { useKeyLatch } from '../mobile/ShortcutKeys.js'
import { installTerminalKeys } from './terminal-keys.js'
import { createInputBatcher } from './input.js'
import { isIOS } from '../pwa/standalone.js'
import { composeJamo, composeMacJamo } from './jamo-input.js'
import { attachTools, type TerminalTools } from './terminal-tools.js'
import { muteReplies } from './mute-replies.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import { paneKey } from './pane-layout.js'
import { createOutput, paneSink } from './pane-output.js'
import { keepListening, registerPane } from './parked-panes.js'
import { leavesText, listenParked, watchRestorable } from './parked-terminal.js'

export type TerminalPaneProps = {
  store: PitterStore
  tab?: TerminalTab
  pane: Pane
  active?: boolean
  focus?: boolean
  /** The mobile screen (section 5.2: mono 12, padding 14, hint row on top, shortcut row at the bottom). */
  mobile?: boolean
  /** A registered phone is attaching: the server fits the terminal to this screen's size. */
  phone?: boolean
  /** The hint row above the mobile terminal (phone size, restore time). */
  note?: string
  /** The bottom shortcut row (esc, ctrl, arrows). By default only on mobile screens. */
  keys?: boolean
}

function usePaneState(props: TerminalPaneProps) {
  const { store, pane, tab, active = true, focus, mobile, phone } = props
  const ref = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const { t } = useI18n()
  const offline = usePaneViewing(store, pane, tab, active)
  const inputLine = useLineReader(termRef)
  const chat = useTerminalChat(store, pane, active, offline, inputLine.read)
  /** The web address under the mouse. Used by the right-click menu. */
  const follow = useWebLink()
  const followRef = useRef(follow)
  useEffect(() => {
    followRef.current = follow
  }, [follow])
  const hovered = useRef<string | undefined>(undefined)
  const desktop = !!tab && !mobile && !phone
  const [searchOpen, setSearchOpen] = useState(false)
  const editor = useTitleEditor(
    store,
    pane,
    tab,
    desktop && !offline,
    active,
    () => {
      if (chat.open)
        ref.current
          ?.closest('[data-terminal-pane]')
          ?.querySelector<HTMLTextAreaElement>('.terminal-compose textarea')
          ?.focus()
      else termRef.current?.focus()
    },
    () => setSearchOpen(false),
  )
  const { editing } = editor
  const dialogs = usePaneDialogs({ active, tab, desktop, editing, chat, offline })
  const { setLink } = dialogs
  const tools = useRef<TerminalTools | null>(null)
  const [images, addImage] = useSentImages()
  const pendingPaste = useRef<AbortController | null>(null)
  useEffect(() => {
    const cancel = () => pendingPaste.current?.abort()
    return cancel
  }, [active, focus, chat.open, offline, pane.terminalId, pane.hostId, chat.target])
  const paste = async () => {
    const term = termRef.current
    if (!offline && (await tools.current?.pasteImage())) return
    pendingPaste.current?.abort()
    const request = new AbortController()
    pendingPaste.current = request
    if (!term || offline) return
    try {
      const text = await navigator.clipboard.readText()
      // Drops the input if focus moved to another pane while waiting for the permission dialog.
      if (text && !request.signal.aborted && term === termRef.current && document.activeElement === term.textarea)
        term.paste(text)
    } catch {
      store.notify(new Error(t('term.pasteFailed')))
    }
  }
  const [search, setSearch] = useState<SearchState>({ query: '', regex: false, caseSensitive: false })
  const searchHandle = useRef<SearchHandle>(null)
  const endedLabel = useRef(t)
  useEffect(() => {
    endedLabel.current = t
  }, [t])
  const latch = useKeyLatch()
  // apply is a stable function (useCallback), so it does not recreate the terminal.
  const applyLatch = latch.apply
  const sendRef = useRef<(d: string) => void>(() => {})
  const finishRef = useRef<() => void>(() => {})
  // Uses only the id so a title change does not recreate the terminal.
  const { hostId, terminalId, worktreeId } = pane
  const { settings, light, localFonts } = usePitterSettings()
  // Mobile is fixed at 12px as in the mockup; desktop uses the font and size from settings.
  const base = baseFont(settings, !!mobile, localFonts)
  // How much ⌘+ and ⌘- enlarged only this pane. The font size in settings stays the same.
  const [bigger, setBigger] = useState(0)
  const font = { ...base, fontSize: Math.min(32, Math.max(8, base.fontSize + bigger)) }
  const prefs = usePanePreferences(
    ref,
    termRef,
    store,
    pane,
    tab,
    settings,
    light,
    !!mobile,
    font,
    () => {
      setSearchOpen(true)
      ref.current
        ?.closest('[data-terminal-pane]')
        ?.querySelector<HTMLInputElement>('[data-terminal-search] input')
        ?.select()
    },
    () => void paste(),
  )
  const { palette } = prefs
  const [ended, setEnded] = useState<'end' | 'lost'>()
  /** Something only this mounted pane remembers. */
  const held = !!(searchOpen || search.query || bigger || images.length || ended || chat.sending)
  const prefsRef = useRef({ prefs, pane, held })
  useEffect(() => {
    prefsRef.current = { prefs, pane, held }
  })
  const background = palette.colors.background ?? xtermTheme(light).background
  const clickBehavior = useRef(settings.terminalLinkClickBehavior)
  const fontRef = useRef(font)
  useEffect(() => {
    clickBehavior.current = settings.terminalLinkClickBehavior
    fontRef.current = font
  })
  // Keep the terminal attached across title, preference, and font changes.
  const connection = useMemo(
    () => ({
      store,
      hostId,
      terminalId,
      worktreeId,
      mobile,
      phone,
      applyLatch,
      inputLine,
      setLink,
      addImage,
      ref,
      termRef,
      hovered,
      prefsRef,
      fontRef,
      endedLabel,
      clickBehavior,
      followRef,
      finishRef,
      sendRef,
      tools,
      setEnded,
      setBigger,
    }),
    [store, hostId, terminalId, worktreeId, mobile, phone, applyLatch, inputLine, setLink, addImage],
  )
  return {
    connection,
    ui: {
      ref,
      termRef,
      offline,
      chat,
      hovered,
      searchOpen,
      setSearchOpen,
      editor,
      dialogs,
      tools,
      images,
      paste,
      search,
      setSearch,
      searchHandle,
      latch,
      sendRef,
      finishRef,
      settings,
      palette,
      background,
      ended,
    },
    font,
    light,
  }
}

export function useTerminalPane(props: TerminalPaneProps) {
  const { connection, ui, font, light } = usePaneState(props)
  useEffect(() => attachTerminal(connection), [connection])
  const { ref, termRef, chat, palette } = ui
  const { focus, mobile, active = true } = props
  // Returning focus to the previous pane in the next frame would steal input from another pane selected meanwhile.
  const wasChat = useRef(false)
  useEffect(() => {
    if (
      !chat.open &&
      !document.activeElement?.closest('.terminal-menu,.pane-header[data-editing]') &&
      (focus || (mobile && active && wasChat.current))
    )
      termRef.current?.focus()
    wasChat.current = chat.open
  }, [focus, chat.open, mobile, active, termRef])

  const { fontFamily, fontSize } = font
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const term = termRef.current
      const el = ref.current
      if (!term || !el) return
      term.options.theme = renderTheme(el, palette)
      if (term.options.fontFamily !== fontFamily || term.options.fontSize !== fontSize) {
        term.options.fontFamily = fontFamily
        term.options.fontSize = fontSize
        // A font change alters the number of cells. ResizeObserver does not measure again, so it is reported directly.
        el.dispatchEvent(new Event('krill-refit'))
      }
    })
    return () => cancelAnimationFrame(id)
  }, [light, palette, fontFamily, fontSize, termRef, ref])

  return ui
}

function attachTerminal({
  store,
  hostId,
  terminalId,
  worktreeId,
  mobile,
  phone,
  applyLatch,
  inputLine,
  setLink,
  addImage,
  ref,
  termRef,
  hovered,
  prefsRef,
  fontRef,
  endedLabel,
  clickBehavior,
  followRef,
  finishRef,
  sendRef,
  tools,
  setEnded,
  setBigger,
}: ReturnType<typeof usePaneState>['connection']) {
  const el = ref.current
  if (!el) return
  const { prefs, pane } = prefsRef.current
  const { rendering, optionsRef } = prefs
  hovered.current = undefined
  const inApp = window.pitter?.browser ? (url: string) => void store.openBrowser(url).catch(store.notify) : undefined
  const term = new Terminal({
    fontFamily: fontRef.current.fontFamily,
    fontSize: fontRef.current.fontSize,
    ...terminalOptions(optionsRef.current.settings, !!mobile, optionsRef.current.light),
    cursorBlink: optionsRef.current.settings.cursorBlink,
    cursorInactiveStyle: 'outline',
    showCursorImmediately: true,
    allowTransparency: true,
    allowProposedApi: true,
    macOptionClickForcesSelection: true,
    // Pitter answers queries for daemon and SSH terminals, and does not know this method yet.
    vtExtensions: { colorSchemeQuery: false, kittyKeyboard: false },
    ...(!mobile ? { scrollbar: { width: 7 } } : {}),
    theme: renderTheme(el, optionsRef.current.palette),
  })
  termRef.current = term
  const restorable = watchRestorable(term)
  const output = createOutput(term)
  muteReplies(term, () => output.answered)
  const fit = new FitAddon()
  term.loadAddon(fit)
  term.loadAddon(new Unicode11Addon())
  measureWideEmoji(term)
  term.parser.registerOscHandler(7, (data) => {
    output.cwd = data
    return false
  })
  term.open(el)
  if (term.element) {
    const s = optionsRef.current.settings
    rendering.current = createRendering(term, el, () => output.answered, s.terminalInlineImages)
    rendering.current.update(
      s.terminalLigatures,
      fontRef.current.fontFamily,
      s.terminalGpuAcceleration,
      s.terminalInlineImages,
    )
  }
  const disposePrefs = attachPreferences(term, el, store, pane, prefs, () =>
    store.notify(new Error(endedLabel.current('settings.clipboardError'))),
  )
  const clearLinks = registerTerminalLinks(term, {
    store,
    hostId,
    terminalId,
    worktreeId,
    cwd: () => output.cwd,
    behavior: () => (mobile || phone ? 'none' : clickBehavior.current),
    show: setLink,
    hover: (uri) => void (hovered.current = uri && browserUrl(uri)),
    follow: () => followRef.current,
    inApp,
    unavailable: () => store.notify(endedLabel.current('agent.fileUnavailable')),
  })
  const inView = () => el.clientWidth > 0 && el.clientHeight > 0
  // A hidden pane measures as a 2×1 grid. Its shell keeps its size until the pane is shown.
  let sized = inView()
  if (sized) fit.fit()
  const session = store.connectPane(
    { hostId, terminalId },
    { cols: Math.max(2, term.cols), rows: Math.max(1, term.rows) },
    paneSink(output, setEnded, endedLabel),
    { ...(phone ? { phone: true } : {}), ...(sized ? {} : { unsized: true }) },
  )
  let typing = false
  const batcher = createInputBatcher((d) => {
    typing = leavesText(d)
    session.input(d)
  })
  // If ctrl or alt is latched in the phone's shortcut row, applies it to the next character.
  const typed = inputLine.track((d) => batcher.push(applyLatch(d)))
  const onData = term.onData((d) => (terminalReply(d) ? session.input(d, true) : typed(d)))
  const focused = () => {
    // Focus takes the terminal at the size last sent, so a pane shown for the first time sends its size before that.
    if (!sized) refit()
    session.focus?.()
  }
  el.addEventListener('focusin', focused)
  const ios = isIOS(navigator.userAgent, navigator.maxTouchPoints)
  const macWebKit =
    navigator.platform.startsWith('Mac') &&
    /AppleWebKit/.test(navigator.userAgent) &&
    !/Chrome|Chromium/.test(navigator.userAgent)
  const jamo = ios ? composeJamo(term) : macWebKit ? composeMacJamo(term) : undefined
  if (!mobile && !ios)
    installTerminalKeys(
      term,
      () => store.get().hosts.find((h) => h.id === hostId)?.terminalHost,
      () => optionsRef.current.settings.terminalJISYenToBackslash,
    )
  finishRef.current = () => jamo?.finish()
  sendRef.current = (d) => {
    batcher.push(d)
    term.focus()
  }
  const attached = attachTools({
    term,
    el,
    store,
    pane: { hostId, terminalId, title: '', ...(worktreeId ? { worktreeId } : {}) },
    replaying: () => output.replaying,
    send: (d) => batcher.push(d),
    onFont: (step) => setBigger((n) => (step ? Math.max(-24, Math.min(24, n + step)) : 0)),
    noFiles: () => endedLabel.current('ssh.noFiles'),
    onImage: addImage,
  })
  tools.current = attached
  // Size changes are grouped over 100ms and reported once.
  let timer: ReturnType<typeof setTimeout> | undefined
  const ro = new ResizeObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      refit()
    }, 100)
  })
  ro.observe(el)
  const refit = () => {
    if (!inView()) return
    const { cols, rows } = fit.proposeDimensions() ?? term
    if (!(cols >= 2 && rows >= 1)) return
    sized = true
    session.resize(cols, rows)
  }
  el.addEventListener('krill-refit', refit)
  const key = paneKey({ hostId, terminalId })
  // A phone holds the terminal at its own size, and leaving releases it.
  const unregister = registerPane(
    store,
    key,
    () =>
      !mobile &&
      !phone &&
      output.answered &&
      !output.writing &&
      !typing &&
      !prefsRef.current.held &&
      !attached.busy() &&
      !rendering.current?.hasImages() &&
      restorable(),
  )
  return () => {
    unregister()
    el.removeEventListener('krill-refit', refit)
    clearTimeout(timer)
    ro.disconnect()
    jamo?.dispose()
    attached.dispose()
    tools.current = null
    batcher.flush()
    el.removeEventListener('focusin', focused)
    onData.dispose()
    if (!keepListening(store, key, () => listenParked(store, { hostId, terminalId, worktreeId }, session, output)))
      session.dispose()
    disposePrefs()
    rendering.current?.dispose()
    rendering.current = null
    clearLinks()
    term.dispose()
    termRef.current = null
  }
}
