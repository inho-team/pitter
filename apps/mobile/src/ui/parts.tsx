import { RowPress, Surface } from './press'
import { formatDateTime } from '@pitter/protocol'
import type { ReactNode } from 'react'
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, View, type ViewProps } from 'react-native'
import { router, type Href } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useConnection } from '../connection/provider'
import { lang, t } from '../i18n'
import { isOpen } from '../state/layout'
import type { SessionRef, Status } from '../state/views'
import { useColumns, useFirst, useOpened, useStripHeight, useWindowInsets } from './columns'
import { Icon, StatusShape } from './icons'
import { Button, IconButton } from './buttons'
import { Text, useColors, useLargeText } from './theme'
import { ScreenContent, type ScreenRow } from './screen-content'
import { bodyStatusBar, headStatusBar, PRESS, SIZES, type Palette } from './tokens'

export { Button, IconButton }
export { Face } from './face'
export const EDGE = SIZES['space.4']
/** 큰 태블릿에서도 줄이 너무 길지 않게 한다. 머리와 내용이 같은 선에서 시작한다. */
const COLUMN = { width: '100%', maxWidth: SIZES['size.column'], alignSelf: 'center' } as const

type ScreenProps = {
  title: string
  /** 컴퓨터와 워크트리처럼 늘 보여야 하는 곳. */
  subtitle?: string | undefined
  fill?: boolean
  /** 내용이 화면 너비를 다 쓴다. 제목도 같은 줄에서 시작한다. */
  wide?: boolean
  /** 아래에서 올라온 화면이다. 위쪽 안전 여백이 필요 없고 닫기로 끝낸다. */
  sheet?: boolean
  /** Tab screen. The head uses the skin color (head.bar) and the content sits on a rounded panel over it. */
  brand?: boolean
  /** Picture before the title. */
  mark?: ReactNode
  renderTitle?: (props: Pick<ScreenProps, 'title' | 'subtitle' | 'onTitle'>) => ReactNode
  /** Conversation head. Sets the text under the title in the body font and draws a line below. */
  chat?: boolean
  /** What pressing the title does. Makes the title pressable. */
  onTitle?: () => void
  back?: boolean
  /** 컴퓨터에서 받은 목록이다. 끊기면 띠를 띄우고 내용을 흐리게 둔다. */
  linked?: boolean
  action?: ReactNode
  /** 머리 안, 제목 아래에 놓는 것. */
  below?: ReactNode
  /** 내용 위에 떠 있는 단추. */
  floating?: ReactNode
  children: ReactNode
  list?: ScreenRow[] | undefined
  listFooter?: ReactNode
  footer?: ReactNode
}
type HeaderLayout = { pad: { paddingLeft: number; paddingRight: number }; top: number }

function screenTitle({ title, subtitle, brand, chat, back, sheet, fill, onTitle }: ScreenProps, colors: Palette) {
  const barTitle = (
    <Text
      kind={brand ? 'head-title' : chat ? 'name' : back || sheet ? 'row-title' : 'screen-title'}
      color={brand ? 'headOn' : 'strong'}
      accessibilityRole="header"
      {...(fill ? { numberOfLines: 1 } : {})}
    >
      {title}
    </Text>
  )
  return onTitle ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[title, subtitle].filter(Boolean).join(', ')}
      onPress={onTitle}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: SIZES['size.touch'],
        justifyContent: 'center',
        marginVertical: SIZES['space.1'],
        paddingHorizontal: SIZES['space.3'],
        paddingVertical: SIZES['space.1'],
        borderRadius: SIZES['radius.card'],
        backgroundColor: colors.control,
        opacity: pressed ? PRESS.button.opacity : 1,
      })}
    >
      {barTitle}
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text kind="meta" color="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
          {subtitle}
        </Text>
        <Icon name="next" size={14} color={colors.muted} />
      </View>
    </Pressable>
  ) : (
    <View style={{ flex: 1 }}>
      {barTitle}
      {subtitle && (
        <Text
          kind={chat ? 'meta' : 'location'}
          color="muted"
          numberOfLines={chat ? 1 : 2}
          {...(chat ? { ellipsizeMode: 'middle' as const } : {})}
        >
          {subtitle}
        </Text>
      )}
    </View>
  )
}

function ScreenHeader({ screen, pad, top }: HeaderLayout & { screen: ScreenProps }) {
  const { brand, sheet, below, chat, wide, back, mark, action } = screen
  const colors = useColors()
  const first = useFirst()
  const { session } = useConnection()
  const leave = () => {
    if (router.canGoBack()) router.back()
    else router.replace(session.kind === 'paired' ? '/(tabs)' : '/connect')
  }
  return (
    <View
      style={{
        backgroundColor: brand ? colors.headBar : undefined,
        paddingTop: sheet && Platform.OS === 'ios' ? SIZES['space.2'] : top,
        paddingBottom: (below ? SIZES['space.3'] : 0) + (brand ? SIZES['radius.panel'] : 0),
        borderBottomWidth: chat ? StyleSheet.hairlineWidth : 0,
        borderBottomColor: colors.lineSubtle,
      }}
    >
      <View
        style={[
          pad,
          !wide && COLUMN,
          { flexDirection: 'row', alignItems: 'center', minHeight: 56, gap: SIZES['space.2'] },
        ]}
      >
        {back && !first && (
          <IconButton name="back" label={t('common.back')} onPress={leave} style={{ marginLeft: -12 }} />
        )}
        {mark}
        {screen.renderTitle?.(screen) ?? screenTitle(screen, colors)}
        {action}
        {sheet && (
          <Pressable
            accessibilityRole="button"
            hitSlop={{ left: 6, right: 6 }}
            onPress={leave}
            style={{ minHeight: SIZES['size.touch'], justifyContent: 'center', paddingLeft: SIZES['space.3'] }}
          >
            <Text kind="section" color="accentText">
              {t('common.close')}
            </Text>
          </Pressable>
        )}
      </View>
      {below && <View style={[pad, COLUMN]}>{below}</View>}
    </View>
  )
}

/** 화면 하나: 머리, 연결 띠, 스크롤되는 내용. fill이면 내용이 스스로 스크롤하고 아래 칸이 자판 위에 붙는다. */
export function Screen(props: ScreenProps) {
  const { fill = false, wide = false, brand = false, linked, children, list, listFooter, footer, floating } = props
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const bannerHeight = useStripHeight()
  const strip = useWindowInsets().top - insets.top + bannerHeight
  const strips = useColumns() !== 'one' || bannerHeight > 0
  const offline = useConnection().phase.kind === 'offline'
  const edge = strips ? 20 : EDGE
  const pad = { paddingLeft: edge + insets.left, paddingRight: edge + insets.right }
  // The last row has to scroll clear of the navigation bar, which is taller with three buttons.
  const bottom = Math.max(SIZES['space.8'], insets.bottom + SIZES['space.2'])
  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <StatusBar style={brand || strips ? headStatusBar(colors) : bodyStatusBar(colors)} />
      <ScreenHeader screen={props} pad={pad} top={insets.top} />
      {fill ? (
        <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={strip} style={{ flex: 1 }}>
          <View style={[pad, !wide && COLUMN]}>{linked && <ConnectionBanner />}</View>
          <View style={{ flex: 1 }}>{children}</View>
          {footer}
        </KeyboardAvoidingView>
      ) : (
        // iOS는 아래 automaticallyAdjustKeyboardInsets가 자판을 피한다. Android는 화면을 줄여야 쓰는 칸이 자판에 가리지 않는다.
        <KeyboardAvoidingView
          behavior="padding"
          enabled={Platform.OS === 'android'}
          keyboardVerticalOffset={strip}
          style={[
            { flex: 1 },
            brand && {
              marginTop: -SIZES['radius.panel'],
              borderTopLeftRadius: SIZES['radius.panel'],
              borderTopRightRadius: SIZES['radius.panel'],
              overflow: 'hidden',
              backgroundColor: colors.canvas,
            },
          ]}
        >
          <ScreenContent
            rows={list}
            tail={listFooter}
            dim={linked && offline}
            style={[pad, COLUMN, { paddingTop: brand ? SIZES['space.4'] : 0, paddingBottom: bottom }]}
            banner={linked && <ConnectionBanner />}
          >
            {children}
          </ScreenContent>
        </KeyboardAvoidingView>
      )}
      {!fill && footer}
      {floating}
    </View>
  )
}

export function StatusLabel({ status, text }: { status: Status; text?: string }) {
  const colors = useColors()
  const color = status === 'unknown' ? 'idle' : status
  // 끊긴 동안에는 지금도 도는 것처럼 보이지 않게 멈춘다.
  const still = useConnection().phase.kind === 'offline'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SIZES['space.1'] }}>
      <StatusShape
        status={status}
        color={colors[color]}
        on={status === 'need' ? colors.needBg : colors.canvas}
        still={still}
      />
      <Text kind="caption" color={color}>
        {text ?? t(`status.${status}`)}
      </Text>
    </View>
  )
}

export function SectionTitle({ children }: { children: string }) {
  return (
    <Text
      kind="section"
      color="body"
      accessibilityRole="header"
      style={{ marginTop: SIZES['space.6'], marginBottom: SIZES['space.2'] }}
    >
      {children}
    </Text>
  )
}

export function Card({ children, style, onPress, ...props }: ViewProps & { onPress?(): void }) {
  const colors = useColors()
  const Container = onPress ? Surface : View
  return (
    <Container
      {...props}
      {...(onPress ? { onPress, accessibilityRole: 'button' as const } : {})}
      style={[
        { backgroundColor: colors.card, borderRadius: SIZES['radius.card'], overflow: 'hidden' },
        { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineSubtle },
        style,
      ]}
    >
      {children}
    </Container>
  )
}

/** 카드 안의 줄. onPress가 없으면 누르는 부품이 아니다. */
export function Row({
  onLongPress,
  delayLongPress,
  first = false,
  onPress,
  label,
  on = false,
  children,
}: {
  first?: boolean
  onLongPress?: () => void
  delayLongPress?: number
  /** 이 줄의 화면이 옆 칸에 열려 있다. */
  on?: boolean
  onPress?(): void
  /** 화면 낭독기가 읽을 말. */
  label?: string
  children: ReactNode
}) {
  const colors = useColors()
  const style = {
    minHeight: 64,
    paddingVertical: SIZES['space.3'],
    paddingHorizontal: EDGE,
    borderTopWidth: first ? 0 : StyleSheet.hairlineWidth,
    borderTopColor: colors.lineSubtle,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: SIZES['space.3'],
  }
  if (!onPress)
    return (
      <View accessible accessibilityRole="text" style={style} accessibilityLabel={label}>
        {children}
      </View>
    )
  return (
    <RowPress
      onLongPress={onLongPress}
      delayLongPress={delayLongPress}
      fill={colors.control}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={style}
    >
      {children}
      {!onLongPress && <Icon name="next" size={20} color={colors.muted} />}
    </RowPress>
  )
}

/** 이름과 값 한 쌍. 글자가 크면 위아래로 놓는다. */
export function Fact({ name, value, first }: { name: string; value: string; first?: boolean }) {
  const large = useLargeText()
  return (
    <Row first={first ?? false} label={`${name}, ${value}`}>
      <View style={{ flex: 1, flexDirection: large ? 'column' : 'row', gap: large ? SIZES['space.1'] : EDGE }}>
        <Text color="strong">{name}</Text>
        <Text color="muted" selectable style={large ? undefined : { flex: 1, textAlign: 'right' }}>
          {value}
        </Text>
      </View>
    </Row>
  )
}

export function Note({ title, children, action }: { title?: string; children?: string; action?: ReactNode }) {
  return (
    <View style={{ paddingVertical: SIZES['space.8'], gap: SIZES['space.3'] }}>
      {title && (
        <Text kind="row-title" color="strong">
          {title}
        </Text>
      )}
      {children && <Text color="muted">{children}</Text>}
      {action}
    </View>
  )
}

export const sessionHref = (s: SessionRef): Href => ({
  pathname: '/session/[host]/[id]',
  params: { host: s.hostId, id: s.sessionId },
})
export const openSession = (s: SessionRef) => router.push(sessionHref(s))

/** 목록 칸에서 이 대화가 옆에 열려 있는가. */
export function useSessionOpen(s: SessionRef | undefined): boolean {
  const opened = useOpened()
  return !!s && isOpen(opened, 'session/[host]/[id]', { host: s.hostId, id: s.sessionId })
}

export const openOptions = (s: SessionRef) =>
  router.push({ pathname: '/options/[host]/[id]', params: { host: s.hostId, id: s.sessionId } })

/** id가 new면 새 티켓을 쓴다. */
export const openTicket = (id: string) => router.push({ pathname: '/ticket/[id]', params: { id } })

export const openTerminal = (hostId: string, terminalId: string) =>
  router.push({ pathname: '/terminal/[host]/[id]', params: { host: hostId, id: terminalId } })

export const openFiles = (hostId: string, worktreeId: string, path = '') =>
  router.push({ pathname: '/files/[host]/[id]', params: { host: hostId, id: worktreeId, path } })

export const openChanges = (hostId: string, worktreeId: string) =>
  router.push({ pathname: '/changes/[host]/[id]', params: { host: hostId, id: worktreeId } })

export const openHistory = (hostId: string, worktreeId: string) =>
  router.push({ pathname: '/history/[host]/[id]', params: { host: hostId, id: worktreeId } })

export const openBranches = (hostId: string, worktreeId: string) =>
  router.push({ pathname: '/branches/[host]/[id]', params: { host: hostId, id: worktreeId } })

/** staged면 커밋에 담은 쪽을 비교한다. */
export const openDiff = (hostId: string, worktreeId: string, path: string, staged: boolean) =>
  router.push({
    pathname: '/diff/[host]/[id]',
    params: { host: hostId, id: worktreeId, path, staged: staged ? '1' : '' },
  })

export const openEdit = (hostId: string, worktreeId: string, path: string) =>
  router.push({ pathname: '/edit/[host]/[id]', params: { host: hostId, id: worktreeId, path } })

/** line을 주면 그 줄을 고른 채로 연다. */
export const openFile = (hostId: string, worktreeId: string, path: string, line?: number) =>
  router.push({
    pathname: '/file/[host]/[id]',
    params: { host: hostId, id: worktreeId, path, ...(line === undefined ? {} : { line: String(line) }) },
  })

/** 끊겼거나 읽지 못한 것이 있을 때만 보이는 띠(DESIGN.md connection-banner). */
function ConnectionBanner() {
  const { phase, seenAt, problem, retry } = useConnection()
  const colors = useColors()
  if (phase.kind === 'connected' && !problem) return null
  const offline = phase.kind === 'offline'
  const time = seenAt === undefined ? '' : clock(seenAt)
  const text =
    phase.kind === 'connected'
      ? t('problem.message', { type: problem ?? '' })
      : !offline
        ? t('link.connecting')
        : phase.reason === 'unreachable'
          ? t('link.offline')
          : t(`fail.${phase.reason}`)
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        marginBottom: SIZES['space.3'],
        gap: SIZES['space.2'],
        paddingHorizontal: EDGE,
        paddingVertical: SIZES['space.2'],
        borderRadius: SIZES['radius.card'],
        backgroundColor: colors.card,
      }}
    >
      <StatusShape
        status={offline || problem ? 'need' : 'work'}
        color={offline || problem ? colors.need : colors.work}
        on={colors.card}
      />
      <Text kind="support" color="strong" style={{ flexGrow: 1, flexShrink: 1, minWidth: 120 }}>
        {text}
        {time !== '' && <Text kind="support" color="muted">{`  ${t('link.asOf', { time })}`}</Text>}
      </Text>
      {offline && (
        <Pressable
          accessibilityRole="button"
          onPress={retry}
          style={{ minHeight: SIZES['size.touch'], justifyContent: 'center', paddingHorizontal: SIZES['space.2'] }}
        >
          <Text kind="section" color="accentText">
            {t('link.retry')}
          </Text>
        </Pressable>
      )}
    </View>
  )
}

/** 목록이 아직 없을 때: 불러오는 중이거나 닿지 않는다. */
export function Waiting() {
  const { phase, retry, seenAt } = useConnection()
  if (phase.kind !== 'offline') return <Note>{t('common.loading')}</Note>
  if (phase.reason !== 'unreachable')
    return <Note action={<Button label={t('link.retry')} onPress={retry} />}>{t(`fail.${phase.reason}`)}</Note>
  return (
    <View style={{ paddingVertical: SIZES['space.6'], gap: EDGE }}>
      <View style={{ gap: SIZES['space.1'] }}>
        <Text kind="row-title" color="strong" accessibilityRole="header">
          {t('offline.reach')}
        </Text>
        {seenAt !== undefined && <Text color="muted">{t('offline.last', { time: clock(seenAt) })}</Text>}
      </View>
      <Button kind="primary" label={t('link.retry')} onPress={retry} />
      <Text kind="section" color="strong" style={{ marginTop: SIZES['space.2'] }}>
        {t('offline.check')}
      </Text>
      {(['offline.vpn', 'offline.sleep', 'offline.running'] as const).map((k, i) => (
        <Text key={k} color="body">{`${i + 1}. ${t(k)}`}</Text>
      ))}
    </View>
  )
}

/** Search button in a conversation head. Opens quick jump. */
export function JumpButton() {
  const colors = useColors()
  return (
    <IconButton
      name="search"
      label={t('jump.title')}
      color={colors.strong}
      onPress={() => router.push('/jump')}
      style={{ marginRight: -SIZES['space.3'] }}
    />
  )
}

export const clock = (at: number) => formatDateTime(at, lang, 'time')
