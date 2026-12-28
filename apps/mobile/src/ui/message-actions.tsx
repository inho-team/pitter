import { visibleRequest, type AgentItem, type messageCalendar } from '@pitter/protocol'
import * as Clipboard from 'expo-clipboard'
import { createContext, useContext, useEffect, useState } from 'react'
import { View } from 'react-native'
import { t } from '../i18n'
import { Text } from './theme'
import { haptics } from './haptics'
import { MessageMeta } from './turn'
import { Button, IconButton } from './buttons'
import { Sheet } from './sheet'
import { TurnCheckpoint } from './checkpoints'
import type { SessionRef } from '../state/views'

export const MessageContext = createContext<{
  calendar: ReturnType<typeof messageCalendar>
  quote: ((text: string) => void) | undefined
  reveal: (id: string) => void
} | null>(null)

function messageText(item: AgentItem) {
  const text =
    item.kind === 'user'
      ? visibleRequest(item.text ?? '')
      : item.parts?.map((part) => (part.kind === 'text' ? part.text : part.file)).join('\n') || item.text
  return [text, ...(item.files ?? [])].filter(Boolean).join('\n')
}

function quoteBlock(text: string) {
  const chars = Array.from(text.trim())
  const excerpt = chars.length > 500 ? chars.slice(0, 499).join('') + '…' : text.trim()
  return excerpt
    .split(/\r?\n/)
    .map((line) => '> ' + line)
    .join('\n')
}

export function MessageActions({
  item,
  session,
  live = false,
}: {
  session?: SessionRef
  item: AgentItem
  live?: boolean
}) {
  const { calendar, quote, reveal } = useContext(MessageContext)!
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  const [notice, setNotice] = useState('')
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2200)
    return () => clearTimeout(timer)
  }, [notice])
  if (live) return null
  const text = messageText(item)
  const copy = async () => {
    try {
      const ok = await Clipboard.setStringAsync(text)
      if (ok) haptics.success()
      else haptics.error()
      setNotice(t(ok ? 'talk.copied' : 'talk.copyFailed'))
    } catch {
      haptics.error()
      setNotice(t('talk.copyFailed'))
    }
  }
  return (
    <MessageMeta>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center' }}>
        {item.observedAt !== undefined && (
          <Text kind="meta" color="muted" style={{ flexShrink: 1 }}>
            {calendar.label(item.observedAt)}
          </Text>
        )}
        <IconButton name="more" label={t('talk.messageActions')} onPress={() => setOpen(true)} />
      </View>
      {open && (
        <Sheet visible onClose={close} title={t('talk.messageActions')} detents={['content-fit', 'large']}>
          {!!text && (
            <Button
              label={t('talk.copy')}
              onPress={() => {
                close()
                void copy()
              }}
            />
          )}
          {!!text && quote && (
            <Button
              label={t('talk.quote')}
              onPress={() => {
                close()
                haptics.select()
                quote(quoteBlock(text))
              }}
            />
          )}
          <Button
            label={t('talk.toTop')}
            onPress={() => {
              close()
              reveal(item.id)
            }}
          />
          {session && <TurnCheckpoint session={session} turnId={item.id} />}
        </Sheet>
      )}
      {!!notice && (
        <Text kind="support" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      )}
    </MessageMeta>
  )
}
