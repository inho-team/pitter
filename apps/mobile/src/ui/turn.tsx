import { isPendingAsk, type AgentItem } from '@pitter/protocol'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Animated, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { t } from '../i18n'
import type { Talk } from '../state/live'
import { elapsed, lastTurn, toolInput, turnSummary } from '../state/talk'
import { TALK_GRID as grid, MOTION } from './tokens'
import { useAccessibility } from './accessibility'
import { useFade } from './conversation-motion'
import { Icon, StatusShape, type IconName } from './icons'
import { Pre } from './markdown'
import { Text, useColors } from './theme'

const line = {
  minHeight: grid.turnTarget,
  marginVertical: (grid.turnLine - grid.turnTarget) / 2,
  paddingVertical: 6,
  flexDirection: 'row',
  alignItems: 'center',
  gap: grid.indent - grid.glyph,
} as const
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let now = Date.now()
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    now = Date.now()
    timer = setInterval(() => {
      now = Date.now()
      for (const fn of listeners) fn()
    }, 1000)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) clearInterval(timer)
  }
}
const snapshot = () => now
function TurnClock({ start }: { start: number }) {
  const tick = useSyncExternalStore(subscribe, snapshot)
  return (
    <Text kind="meta" color="muted">
      {'\u00a0' + elapsed(tick - start) + '\u00a0'}
    </Text>
  )
}
function Working({ since }: { since: number | undefined }) {
  const colors = useColors()
  const { reduced } = useAccessibility()
  const [start] = useState(Date.now)
  const [opacity] = useState(() => new Animated.Value(1))
  useEffect(() => {
    if (reduced) {
      opacity.setValue(1)
      return
    }
    const phase = (toValue: number) =>
      Animated.timing(opacity, { toValue, duration: 900, useNativeDriver: true, isInteraction: false })
    const loop = Animated.loop(Animated.sequence([phase(0.75), phase(1)]))
    loop.start()
    return () => loop.stop()
  }, [opacity, reduced])
  return (
    <Animated.View style={{ ...line, opacity }}>
      <View style={{ width: grid.glyph, alignItems: 'center' }}>
        <StatusShape status="work" color={colors.work} on={colors.canvas} still={reduced} />
      </View>
      <Text kind="support" color="muted">
        {t('talk.working')}
      </Text>
      <TurnClock start={since ?? start} />
    </Animated.View>
  )
}

export function End({ talk }: { talk: Talk }) {
  if (talk.phase === 'ended')
    return (
      <Text kind="support" color="muted">
        {t(talk.reason === 'end' ? 'talk.closed' : 'talk.ended')}
      </Text>
    )
  if (talk.phase !== 'live' || talk.items.some(isPendingAsk)) return null
  if (talk.working) return <Working since={talk.workingSince} />
  const turn = lastTurn(talk.items, talk.lastTurnMs)
  return turn.settled ? <Summary key={talk.items.findLast((i) => i.kind === 'user')?.id} turn={turn} /> : null
}

function Summary({ turn }: { turn: ReturnType<typeof lastTurn> }) {
  const [open, setOpen] = useState(false)
  const colors = useColors()
  const title = turnSummary(turn, t)
  const failed = t('talk.turnFailed')
  const content = (
    <>
      <View style={{ width: grid.glyph }}>
        <StatusShape
          status={turn.failed ? 'need' : 'done'}
          color={turn.failed ? colors.need : colors.done}
          on={colors.canvas}
        />
      </View>
      <Text kind="support" color="muted" style={{ flex: 1 }}>
        {turn.failed && (
          <Text kind="support" color="need">
            {failed}
          </Text>
        )}
        {turn.failed ? (title === failed ? '' : ' · ' + title) : title}
      </Text>
    </>
  )
  if (!turn.steps.length) return <View style={line}>{content}</View>
  return (
    <View>
      <Pressable
        style={line}
        accessibilityRole="button"
        hitSlop={{ top: 2, bottom: 2 }}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
      >
        {content}
        <Icon name={open ? 'down' : 'next'} color={colors.muted} size={grid.chevron} />
      </Pressable>
      {open && <Steps items={turn.steps} />}
    </View>
  )
}

export function MessageMeta({ children }: { children: ReactNode }) {
  const { opacity, reduced } = useFade(true, MOTION.enter, MOTION.enter, false)
  const translateY = opacity.interpolate({ inputRange: [0, 1], outputRange: [4, 0] })
  return (
    <Animated.View
      style={{
        opacity,
        transform: reduced ? [] : [{ translateY }],
        minHeight: grid.turnTarget,
      }}
    >
      {children}
    </Animated.View>
  )
}
function toolIcon(name: string): IconName {
  if (/browser|web/i.test(name)) return 'browser'
  if (/search|grep|find/i.test(name)) return 'search'
  if (/file|edit|read|write|patch/i.test(name)) return 'file'
  if (/shell|exec|run|terminal|bash/i.test(name)) return 'play'
  return 'running'
}

export function Run({ items, live }: { items: AgentItem[]; live: boolean }) {
  const colors = useColors()
  const [open, setOpen] = useState(false)
  const tools = items.flatMap((i) => i.tool ?? [])
  const failed = tools.filter((x) => x.state === 'failed').length
  const active = live ? tools.findLast((x) => x.state === 'running') : undefined
  const title =
    active?.name ?? (tools.length ? t('talk.tools', { n: tools.length }) : t(live ? 'talk.thinking' : 'talk.thought'))
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        hitSlop={{ top: 2, bottom: 2 }}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={line}
      >
        <Icon name={toolIcon(active?.name ?? tools[0]?.name ?? '')} size={grid.glyph} color={colors.muted} />
        <Text kind="support" color="muted" numberOfLines={1} style={{ flex: 1 }}>
          {title}
          {!!active?.input && (
            <Text kind="support" color="body">
              {' ' + toolInput(active.input)}
            </Text>
          )}
        </Text>
        {/* The bot often recovers by itself. Red is kept for a turn that ended in failure. */}
        {failed > 0 && (
          <Text kind="support" color="muted">
            {t('talk.failedTools', { n: failed })}
          </Text>
        )}
        <Icon name={open ? 'down' : 'next'} size={grid.chevron} color={colors.muted} />
      </Pressable>
      {open && <Steps items={items} />}
    </View>
  )
}

function Steps({ items }: { items: AgentItem[] }) {
  const colors = useColors()
  return (
    <View
      style={{
        marginLeft: grid.glyph / 2,
        borderLeftColor: colors.lineSubtle,
        borderLeftWidth: StyleSheet.hairlineWidth,
        paddingLeft: grid.indent - grid.glyph / 2 - StyleSheet.hairlineWidth,
        gap: 8,
      }}
    >
      {items.map((i) => (
        <View key={i.id} style={{ gap: 4 }}>
          {i.tool ? (
            <>
              <Text kind="caption" color={i.tool.state === 'failed' ? 'need' : 'muted'}>
                {[
                  i.tool.name,
                  i.tool.state === 'failed' && t('talk.toolFailed'),
                  i.tool.state === 'running' && t('talk.running'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Text>
              {!!i.tool.input && <Pre tool>{i.tool.input}</Pre>}
              {!!i.tool.output && (
                <Pre tool>{i.tool.output.length > 8000 ? '…\n' + i.tool.output.slice(-8000) : i.tool.output}</Pre>
              )}
            </>
          ) : (
            <ScrollView nestedScrollEnabled style={{ maxHeight: 240, opacity: 0.7 }}>
              <Text kind="support" color="muted" selectable>
                {i.text ?? t('talk.thought')}
              </Text>
            </ScrollView>
          )}
        </View>
      ))}
    </View>
  )
}
