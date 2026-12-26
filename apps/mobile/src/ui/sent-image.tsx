import { useEffect, useState } from 'react'
import { Image, Pressable, View } from 'react-native'
import { t } from '../i18n'
import type { SessionRef } from '../state/views'
import { CoveredModal } from './app-lock'
import { useWindowInsets } from './columns'
import { useChat } from './attach'
import { readImage } from './chat-images'
import { Button } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

const SIDE = 96

/** An image attached to a message. It is read once and shown small; tapping it fills the screen. If it cannot be read, only the name remains. */
export function SentImage(p: { session: SessionRef; itemId: string; index: number; name: string }) {
  const colors = useColors()
  const insets = useWindowInsets()
  const source = useChat()
  const { hostId, sessionId } = p.session
  const key = JSON.stringify([hostId, sessionId, p.itemId, p.index])
  const [state, setState] = useState<{ source: typeof source; key: string; thumb: string | null; original?: string }>()
  const [open, setOpen] = useState<string>()
  const current = state?.source === source && state?.key === key ? state : undefined
  const uri = current?.thumb
  const big = open !== undefined && open === current?.original
  useEffect(() => {
    if (!source) return
    let active = true
    const read = readImage(source, { hostId, sessionId }, p.itemId, p.index)
    read.result.then(
      (r) => active && setState({ source, key, thumb: r.thumb.uri, original: r.original.uri }),
      () => active && setState({ source, key, thumb: null }),
    )
    return () => {
      active = false
      read.release()
    }
  }, [source, hostId, sessionId, p.itemId, p.index, key])

  if (uri === null)
    return (
      <Text kind="location" color="muted">
        {`${p.name} · ${t('talk.imageGone')}`}
      </Text>
    )
  const box = { width: SIDE, height: SIDE, borderRadius: SIZES['radius.control'], backgroundColor: colors.card }
  if (uri === undefined) return <View style={box} accessibilityLabel={t('common.loading')} />
  return (
    <>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={t('talk.image', { name: p.name })}
        onPress={() => setOpen(current?.original)}
      >
        <Image source={{ uri }} style={box} resizeMode="cover" />
      </Pressable>
      <CoveredModal visible={big} animationType="fade" onRequestClose={() => setOpen(undefined)}>
        <View
          style={{
            flex: 1,
            backgroundColor: colors.canvas,
            paddingTop: insets.top,
            paddingBottom: Math.max(insets.bottom, SIZES['space.3']),
            paddingHorizontal: SIZES['space.4'],
            gap: SIZES['space.3'],
          }}
        >
          {big && current?.original && (
            <Image
              source={{ uri: current.original }}
              style={{ flex: 1 }}
              resizeMode="contain"
              accessibilityLabel={t('talk.image', { name: p.name })}
            />
          )}
          <Button label={t('common.close')} onPress={() => setOpen(undefined)} />
        </View>
      </CoveredModal>
    </>
  )
}
