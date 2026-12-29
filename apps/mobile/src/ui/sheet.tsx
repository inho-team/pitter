import { useRef, useCallback, useEffect, useState, type ComponentRef, type ReactNode } from 'react'
import { KeyboardAvoidingView, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, {
  type SharedValue,
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'
import { t } from '../i18n'
import { CoveredModal } from './app-lock'
import { useAccessibility } from './accessibility'
import { useWindowInsets } from './columns'
import { haptics } from './haptics'
import { IconButton } from './parts'
import { detentHeights, type Detent } from './sheet-motion'
import { Text, useColors } from './theme'
import { ELEVATION, MOTION, OVERLAY, SIZES } from './tokens'
import { useKeyboardOpen } from './use-keyboard'
import { spring, useSheetDrag } from './use-sheet-drag'

export type SheetProps = {
  visible: boolean
  onClose(): void
  title?: string
  detents?: readonly Detent[]
  initialDetent?: Detent
  children: ReactNode
  actions?: ReactNode
  dismissible?: boolean
}
const defaults = ['medium', 'large'] as const
const pad = SIZES['space.4']

/** Android modals have a separate native root. Keep the lock cover and register gestures inside it too. */
export function Sheet(props: SheetProps) {
  const [mounted, setMounted] = useState(props.visible)
  if (props.visible && !mounted) setMounted(true)
  if (!mounted) return null
  return <SheetBody {...props} hide={() => setMounted(false)} />
}

function SheetBody({
  visible,
  title,
  children,
  actions,
  onClose,
  detents = defaults,
  initialDetent,
  dismissible = true,
  hide,
}: SheetProps & { hide(): void }) {
  const insets = useWindowInsets()
  const colors = useColors()
  const keyboard = useKeyboardOpen()
  const { height: screen } = useWindowDimensions()
  const { reader, reduced } = useAccessibility()
  const [available, setAvailable] = useState(screen)
  const [head, setHead] = useState(96)
  const [body, setBody] = useState(0)
  const [footer, setFooter] = useState(0)
  const bottom = pad + (keyboard ? 0 : insets.bottom)
  const sizes = detentHeights(available, insets.top, head + body + footer + bottom)
  const choices = detents.length ? detents : defaults
  const [chosen, choose] = useState(initialDetent ?? choices[0]!)
  const [closing, setClosing] = useState(false)
  const current = reader || keyboard ? sizes.large : sizes[choices.includes(chosen) ? chosen : choices[0]!]
  const large = current === sizes.large
  const content = useRef<ComponentRef<typeof Animated.ScrollView>>(null)
  useEffect(() => {
    if (!large) content.current?.scrollTo({ y: 0, animated: false })
  }, [large])
  const height = useSharedValue(current)
  const progress = useSharedValue(0)
  function close() {
    if (!dismissible || closing || !visible) return
    haptics.select()
    setClosing(true)
  }
  function snap(target: number) {
    const name = choices.find((key) => sizes[key] === target)
    if (name) {
      choose(name)
      haptics.grab()
    }
  }
  const { pan, native, scroll } = useSheetDrag({
    height,
    current,
    large,
    enabled: dismissible && !reader && !closing && visible,
    stops: keyboard ? [sizes.large] : choices.map((key) => sizes[key]),
    reduced,
    close,
    snap,
  })
  useEffect(() => {
    height.set(reduced ? current : withSpring(current, spring))
  }, [current, height, reduced])
  usePresentation({
    progress,
    reduced,
    visible,
    closing,
    finish: () => {
      if (!visible) hide()
      else {
        onClose()
        setClosing(false)
        height.set(current)
      }
    },
  })
  const panel = useAnimatedStyle(() => ({
    height: Math.max(height.get(), head + footer + bottom),
    opacity: reduced ? progress.get() : 1,
    transform: [
      { translateY: reduced ? 0 : (1 - progress.get()) * screen + Math.max(0, head + footer + bottom - height.get()) },
    ],
  }))
  const shade = useAnimatedStyle(() => ({ opacity: progress.get() * Math.min(1, height.get() / Math.max(1, current)) }))
  return (
    <CoveredModal transparent animationType="none" onRequestClose={close}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: OVERLAY }, shade]}>
          <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close} />
        </Animated.View>
        <KeyboardAvoidingView behavior="padding" pointerEvents="box-none" style={{ flex: 1 }}>
          <View
            pointerEvents="box-none"
            style={{ flex: 1, justifyContent: 'flex-end' }}
            onLayout={(e) => setAvailable(e.nativeEvent.layout.height)}
          >
            <GestureDetector gesture={pan}>
              <Animated.View
                accessibilityViewIsModal
                accessibilityLabel={title}
                onAccessibilityEscape={close}
                style={[styles.sheet, { backgroundColor: colors.card, paddingBottom: bottom }, panel]}
              >
                <View onLayout={(e) => setHead(e.nativeEvent.layout.height)}>
                  <Pressable
                    accessible={!reader}
                    accessibilityRole="button"
                    accessibilityLabel={t('common.close')}
                    onPress={close}
                    disabled={!dismissible}
                    style={{ height: SIZES['size.touch'], alignItems: 'center', paddingTop: pad }}
                  >
                    <View style={{ width: 32, height: 4, borderRadius: 2, backgroundColor: colors.lineControl }} />
                  </Pressable>
                  <View style={{ flexDirection: 'row', alignItems: 'center', paddingBottom: SIZES['space.2'] }}>
                    <Text
                      kind="row-title"
                      color="strong"
                      accessibilityRole="header"
                      numberOfLines={2}
                      style={{ flex: 1 }}
                    >
                      {title}
                    </Text>
                    <IconButton name="close" label={t('common.close')} onPress={close} disabled={!dismissible} />
                  </View>
                </View>
                <GestureDetector gesture={native}>
                  <Animated.ScrollView
                    ref={content}
                    scrollEnabled={large}
                    bounces={false}
                    keyboardShouldPersistTaps="handled"
                    onContentSizeChange={(_, h) => setBody(h)}
                    onScroll={scroll}
                    scrollEventThrottle={16}
                    contentContainerStyle={{ gap: SIZES['space.3'], paddingBottom: SIZES['space.2'] }}
                  >
                    {children}
                  </Animated.ScrollView>
                </GestureDetector>
                {actions && (
                  <View
                    onLayout={(e) => setFooter(e.nativeEvent.layout.height)}
                    style={[
                      styles.actions,
                      { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineSubtle },
                    ]}
                  >
                    {actions}
                  </View>
                )}
              </Animated.View>
            </GestureDetector>
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </CoveredModal>
  )
}

const styles = StyleSheet.create({
  // DESIGN.md assigns bg.card even though the shadow lifts the sheet.
  sheet: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: SIZES['size.sheet'],
    paddingHorizontal: pad,
    borderTopLeftRadius: SIZES['radius.sheet'],
    borderTopRightRadius: SIZES['radius.sheet'],
    boxShadow: ELEVATION.sheet,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: SIZES['space.2'],
    paddingTop: SIZES['space.3'],
  },
})

function usePresentation({
  progress,
  reduced,
  visible,
  closing,
  finish,
}: {
  progress: SharedValue<number>
  reduced: boolean
  visible: boolean
  closing: boolean
  finish(): void
}) {
  const latest = useRef(finish)
  useEffect(() => {
    latest.current = finish
  })
  const complete = useCallback(() => latest.current(), [])
  useEffect(() => {
    const open = visible && !closing
    const done = (finished?: boolean) => {
      'worklet'
      if (finished && !open) scheduleOnRN(complete)
    }
    progress.set(
      reduced || open
        ? withTiming(
            open ? 1 : 0,
            {
              duration: reduced ? MOTION.reduced : MOTION.sheet,
              easing: Easing.bezier(...MOTION.easing),
              reduceMotion: ReduceMotion.Never,
            },
            done,
          )
        : withSpring(0, spring, done),
    )
    return () => cancelAnimation(progress)
  }, [progress, reduced, visible, closing, complete])
}
