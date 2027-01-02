import { PaneStatus, surfaceStyle } from './PaneActions.js'
import { PaneActions, selectOrCopy, type PaneKey, useSearchKeys } from './PaneActions.js'
import { TerminalImages } from './TerminalImages.js'
import { PaneHeader } from './PaneHeader.js'
import { TerminalChat } from './TerminalChat.js'
import { PaneDialogs } from './PaneDialogs.js'
import '@xterm/xterm/css/xterm.css'
import './terminal-xterm.css'
import { TerminalSearch } from './TerminalSearch.js'
import type { MouseEventHandler } from 'react'
import { StartupOffer } from '../connections/StartupOffer.js'
import { isSshTerminal } from '../api/terminal-id.js'
import { useI18n } from '../i18n/index.js'
import { ShortcutKeys } from '../mobile/ShortcutKeys.js'
import { ExitCard } from './ExitCard.js'
import { useTerminalPane, type TerminalPaneProps } from './use-terminal-pane.js'

/** A terminal pane changes theme and font while keeping its session. */
export function TerminalPane(props: TerminalPaneProps) {
  const { store, pane, tab, active = true, focus, mobile, phone, note, keys = mobile } = props
  const { t } = useI18n()
  const ui = useTerminalPane(props)
  const {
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
  } = ui
  const desktop = !!tab && !mobile && !phone
  const { editing, edit, finish, canEdit } = editor
  const { menu, setMenu, handoff, fork, adding, link } = dialogs
  const searchPanel = () =>
    searchOpen &&
    !chat.open && (
      <TerminalSearch
        termRef={termRef}
        state={search}
        ref={searchHandle}
        update={setSearch}
        close={() => {
          setSearchOpen(false)
          termRef.current?.focus()
        }}
      />
    )
  const keyboardMenu = (e: PaneKey) => {
    if (tab && (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) {
      const term = termRef.current
      const rect = term?.textarea?.getBoundingClientRect()
      if (term && rect) {
        e.preventDefault()
        e.stopPropagation()
        setMenu({ x: rect.left, y: rect.bottom, term, target: chat.target, selection: term.getSelection() })
        return true
      }
    }

    return false
  }
  const searchKey = useSearchKeys(searchHandle, termRef, setSearch, setSearchOpen)
  const context: MouseEventHandler<HTMLDivElement> = (e) => {
    if (!tab || mobile || phone || !active || chat.open || !termRef.current) return
    e.preventDefault()
    e.stopPropagation()
    const term = termRef.current
    if (settings.terminalRightClickToPaste && !e.ctrlKey && (e.clientX || e.clientY)) {
      term.focus()
      void paste()
      return
    }
    const rect = term.textarea?.getBoundingClientRect()
    const keyboard = !e.clientX && !e.clientY
    const x = keyboard && rect ? rect.left : e.clientX
    const y = keyboard && rect ? rect.bottom : e.clientY
    store.showPane(tab.id, pane)
    term.focus()
    const link = keyboard ? undefined : hovered.current
    setMenu({ x, y, term, target: chat.target, selection: term.getSelection(), link })
  }
  return (
    <div
      className="terminal-surface"
      data-terminal-pane
      onKeyDownCapture={(e) => {
        if (
          link ||
          handoff ||
          fork ||
          adding ||
          editing ||
          menu ||
          chat.open ||
          e.altKey ||
          e.nativeEvent.isComposing ||
          e.keyCode === 229
        )
          return
        const term = termRef.current
        if (!mobile && !phone && term && e.target === term.textarea) {
          if (keyboardMenu(e) || selectOrCopy(e, term, () => store.notify(t('notes.copyFailed')))) return
        }
        searchKey(e)
      }}
      style={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      {desktop && (
        <div style={{ background: chat.open ? 'var(--bg)' : background }}>
          <PaneHeader
            movable={!tab.zoomed}
            pane={pane}
            store={store}
            selected={!!focus}
            agent={chat.target?.agent}
            editing={editing}
            edit={edit}
            canEdit={canEdit}
            finish={finish}
            context={context}
          >
            <TerminalImages
              store={store}
              images={images}
              onSave={(file, notes) => void tools.current?.insert([file], notes)}
            />
          </PaneHeader>
        </div>
      )}
      <div
        inert={chat.open}
        style={{
          visibility: chat.open ? 'hidden' : 'visible',
          flex: 1,
          minHeight: 0,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {active && !offline && !ended && isSshTerminal(pane.terminalId) && <StartupOffer store={store} pane={pane} />}
        <PaneActions
          store={store}
          pane={pane}
          disabled={offline || !!phone || !!mobile}
          termRef={termRef}
          sendRef={sendRef}
          finishRef={finishRef}
        />
        <PaneStatus store={store} pane={pane} mobile={!!mobile} phone={!!phone} offline={offline} />
        <div style={surfaceStyle(!!mobile, settings, background, palette.backgroundOpacity)}>
          {mobile && note && (
            <div style={{ flex: 'none', marginBottom: 6, fontSize: 12, color: 'var(--muted)' }}>{note}</div>
          )}
          <div
            ref={ref}
            data-terminal={pane.terminalId}
            onMouseMove={(e) => {
              delete e.currentTarget.dataset.hidePointer
            }}
            onMouseEnter={(e) => {
              if (
                !mobile &&
                settings.terminalFocusFollowsMouse &&
                !e.buttons &&
                !document.querySelector('[aria-modal="true"]')
              )
                termRef.current?.focus()
            }}
            onContextMenuCapture={context}
            style={{
              transition: `opacity ${settings.terminalPaneOpacityTransitionMs}ms`,
              position: 'relative',
              flex: 1,
              minWidth: 0,
              minHeight: 0,
            }}
          />
        </div>
        {ended && !offline && <ExitCard store={store} pane={pane} lost={ended === 'lost'} />}
        {keys && (
          // Sends the Hangul being composed first, then handles the shortcut.
          <div style={{ flex: 'none' }} onClickCapture={() => finishRef.current()}>
            <ShortcutKeys latch={latch} onSend={(d) => sendRef.current(d)} />
          </div>
        )}
      </div>
      <PaneDialogs
        dialogs={dialogs}
        editor={editor}
        store={store}
        pane={pane}
        tab={tab}
        termRef={termRef}
        chat={chat}
        paste={paste}
      />
      {searchPanel()}
      <TerminalChat chat={chat} mobile={!!mobile} focus={!!focus} />
    </div>
  )
}
