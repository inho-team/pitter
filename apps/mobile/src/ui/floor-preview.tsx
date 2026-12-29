import { BROWSER_AGENT_SIZE } from '@pitter/protocol'
import { useIsFocused } from 'expo-router'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState, Platform, View } from 'react-native'
import { useConnection } from '../connection/provider'
import { t } from '../i18n'
import { previewTarget } from '../state/floor-preview'
import type { FloorRow } from '../state/work-floor'
import { appLock } from './app-lock'
import { useBrowser } from './browser-view'
import { DeviceView } from './device-view'
import { Button } from './parts'
import { Text } from './theme'

type Target = NonNullable<ReturnType<typeof previewTarget>>

export function useFloorPreview(rows: FloorRow[]) {
  const { session, phase, lists } = useConnection()
  const locked = useSyncExternalStore(appLock.subscribe, appLock.locked)
  const focused = useIsFocused()
  const [picked, pick] = useState<string>()
  const [active, setActive] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const change = AppState.addEventListener('change', (state) => setActive(state === 'active'))
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', () => pick(undefined)) : undefined
    return () => {
      change.remove()
      blur?.remove()
    }
  }, [])
  const browser = lists.browser
  const allowed =
    active && focused && !locked && session.kind === 'paired' && phase.kind === 'connected' && browser?.available
  const targets = new Map<string, Target>()
  if (allowed)
    for (const row of rows) {
      const target = previewTarget(
        row,
        browser.spaces.find((s) => s.id === row.space),
      )
      if (target) targets.set(row.key, target)
    }
  if (picked && ![...targets.values()].some((t) => t.key === picked)) pick(undefined)
  return (row: FloorRow) => {
    const target = targets.get(row.key)
    if (!target) return null
    const showing = picked === target.key
    return (
      <>
        <Button
          label={t(showing ? 'browser.hidePreview' : 'browser.preview')}
          selected={showing}
          onPress={() => pick(showing ? undefined : target.key)}
        />
        {showing && <Preview key={target.key} target={target} />}
      </>
    )
  }
}

function Preview({ target }: { target: Target }) {
  const web = useBrowser(target.page, 'preview', target.point, () => {})
  const { state } = web.view
  return (
    <>
      <View
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        style={{
          aspectRatio: BROWSER_AGENT_SIZE.width / BROWSER_AGENT_SIZE.height,
          width: '100%',
          opacity: state === 'live' ? 1 : 0,
        }}
      >
        <DeviceView page={web.page} />
      </View>
      <Text kind="support" color="muted" accessibilityLiveRegion="polite">
        {state === 'live'
          ? t(target.point ? 'browser.previewPoint' : 'browser.previewReadOnly')
          : t(`browser.${state}`)}
      </Text>
    </>
  )
}
