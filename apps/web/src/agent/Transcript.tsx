import { ArrowUpToLine } from 'lucide-react'
import { chatFontOf } from '../settings/appearance.js'
import { usePitterSettings } from '../settings/SettingsProvider.js'
import './channel-mode.css'
import type { AgentItem } from '@pitter/protocol'
import { MessageRail } from './MessageRail.js'
import { TranscriptContext, type Navigation } from './VirtualRows.js'
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { Stick } from './use-stick.js'
import { useI18n } from '../i18n/index.js'

type Props = {
  jumpStart?: (() => void) | undefined
  reply?: (item: AgentItem) => void
  navigationRef?: RefObject<Navigation | null>
  scroller: RefObject<HTMLDivElement | null>
  log: RefObject<HTMLDivElement | null>
  items: AgentItem[]
  stick: Stick
  mobile: boolean
  children: ReactNode
}

export function Transcript({ jumpStart, scroller, log, items, stick, mobile, children, reply, navigationRef }: Props) {
  const { settings } = usePitterSettings()
  const { t } = useI18n()
  const local = useRef<Navigation | null>(null)
  const navigation = navigationRef ?? local
  // Animate only a newly appended message, never a replay, a streamed revision or a recycled row.
  const tail = items.at(-1)
  const tailId = tail?.id
  const before = items.at(-2)?.id
  const liveMessage = !tail?.historical && (tail?.kind === 'user' || tail?.kind === 'assistant')
  const previous = useRef(tailId)
  useLayoutEffect(() => {
    const prior = previous.current
    previous.current = tailId
    if (!tailId || prior === tailId || before !== prior || !liveMessage) return
    if (!log.current || log.current.querySelector('[data-virtual-rows]')) return
    const message = log.current.querySelectorAll<HTMLElement>('[data-message-id]')
    const last = message[message.length - 1]
    if (last?.dataset.messageId !== tailId) return
    last.classList.add('message-enter')
    const clear = () => last.classList.remove('message-enter')
    last.addEventListener('animationend', clear, { once: true })
    return () => {
      last.removeEventListener('animationend', clear)
      clear()
    }
  }, [tailId, before, liveMessage, log])
  // Keeps the line wrap choice even when code scrolls out of view in the virtual list.
  const [wrappedCode] = useState(() => new Set<string>())
  const viewport = useMemo(
    () => ({ scroller, navigation, reply, settle: stick.settle, wrappedCode }),
    [scroller, navigation, reply, stick.settle, wrappedCode],
  )
  return (
    <div
      className="transcript-viewport"
      style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
    >
      <div
        ref={scroller}
        onScroll={stick.onScroll}
        style={{
          flex: 1,
          minHeight: 0,
          position: 'relative',
          overflowY: 'auto',
          overflowAnchor: 'none',
          transform: 'translateZ(0)',
        }}
      >
        <div
          ref={log}
          role="log"
          style={{
            maxWidth: 'var(--chat-width)',
            ...chatFontOf(settings),
            margin: '0 auto',
            padding: mobile ? 16 : '40px 21px 32px',
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
          }}
        >
          <TranscriptContext.Provider value={viewport}>{children}</TranscriptContext.Provider>
        </div>
      </div>
      {jumpStart && (
        <button
          type="button"
          className="chat-jump"
          style={{ left: 'auto', right: 8, top: 12, bottom: 'auto', translate: 'none' }}
          title={t('agent.jumpStart')}
          aria-label={t('agent.jumpStart')}
          onClick={jumpStart}
        >
          <ArrowUpToLine size={16} />
        </button>
      )}
      <MessageRail navigation={navigation} items={items} log={log} scroller={scroller} />
      <button
        type="button"
        className="chat-jump"
        aria-label={t('agent.jumpLatest')}
        title={t('agent.jumpLatest')}
        inert={!stick.showJump}
        aria-hidden={!stick.showJump}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          stick.follow()
          stick.settle()
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M12 5v14m-7-7 7 7 7-7" />
        </svg>
      </button>
    </div>
  )
}
