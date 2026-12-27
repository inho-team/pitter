import { visibleRequest, type AgentItem, type messageCalendar } from '@pitter/protocol'
import * as Clipboard from 'expo-clipboard'
import { createContext, useContext, useEffect, useState } from 'react'
import { Pressable, View } from 'react-native'
import { t } from '../i18n'
import { Text } from './theme'
import { haptics } from './haptics'
import { MessageMeta } from './turn'
import { PRESS, SIZES } from './tokens'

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

function Action({ label, press }: { label: string; press: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={press}
      style={({ pressed }) => ({
        minWidth: SIZES['size.touch'],
        minHeight: SIZES['size.touch'],
        justifyContent: 'center',
        opacity: pressed ? PRESS.button.opacity : 1,
      })}
    >
      <Text kind="support">{label}</Text>
    </Pressable>
  )
}

export function MessageActions({ item, live = false }: { item: AgentItem; live?: boolean }) {
  const { calendar, quote, reveal } = useContext(MessageContext)!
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
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: SIZES['space.3'] }}>
        {item.observedAt !== undefined && (
          <Text kind="meta" color="muted">
            {calendar.label(item.observedAt)}
          </Text>
        )}
        {!!text && <Action label={t('talk.copy')} press={() => void copy()} />}
        {!!text && quote && (
          <Action
            label={t('talk.quote')}
            press={() => {
              haptics.select()
              quote(quoteBlock(text))
            }}
          />
        )}
        <Action label={t('talk.toTop')} press={() => reveal(item.id)} />
      </View>
      {!!notice && (
        <Text kind="support" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      )}
    </MessageMeta>
  )
}
