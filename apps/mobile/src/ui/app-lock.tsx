import { haptics } from './haptics'
import * as LocalAuthentication from 'expo-local-authentication'
import { requireOptionalNativeModule } from 'expo'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import { AppState, Modal, StyleSheet, View, type ModalProps } from 'react-native'
import { t, type TextKey } from '../i18n'
import { AppLock } from '../state/app-lock'
import { lockSettings, saveAppLock } from '../state/device-prefs'
import { Toggle } from './field'
import { Button, Card, Note, Screen } from './parts'
import { Text, useColors } from './theme'
import { SIZES } from './tokens'

const initial = lockSettings()
export const appLock = new AppLock(initial.enabled)

/** Hides the Android app switcher preview (modules/recents-cover). Absent on iOS, where the cover below is enough. */
const recents = requireOptionalNativeModule<{ setCovered(on: boolean): Promise<void> }>('RecentsCover')
void recents?.setCovered(appLock.enabled())

const Covered = createContext(false)

/**
 * A dialog that is hidden along with everything else by the app lock cover. A `Modal` floats separately above the app's screens and the cover does not hide it,
 * so the app uses this instead of `Modal` directly. Whether it shows again after unlocking is up to the screen that opened it.
 */
export function CoveredModal({ visible = true, animationType, ...rest }: ModalProps) {
  const covered = useContext(Covered)
  return <Modal {...rest} visible={visible && !covered} animationType={covered ? 'none' : animationType} />
}

/** Verifies the person with the phone's face, fingerprint or passcode. false if cancelled or wrong. */
async function confirm(prompt: TextKey): Promise<boolean> {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: t(prompt), cancelLabel: t('lock.cancel') })
  if (!r.success && r.error === 'authentication_failed') haptics.error()
  return r.success
}
/** A phone without a screen lock lets anyone through, so the app lock cannot be turned on. */
const hasScreenLock = async () =>
  (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE

export const unlockReply = async () => (await hasScreenLock()) && (await confirm('lock.promptReply'))

const useLocked = () => useSyncExternalStore(appLock.subscribe, appLock.locked)

/** Whether the app is in front. Tells the app lock about going to the background and coming back. */
function useFront(): boolean {
  const [front, setFront] = useState(AppState.currentState === 'active')
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') appLock.left()
      if (s === 'active') appLock.back()
      setFront(s === 'active')
    })
    return () => sub.remove()
  }, [])
  return front
}

/** Covers the whole app while locked. The screens below stay as they are, so unlocking returns to where the user was. */
export function AppLockGate({ children }: { children: ReactNode }) {
  const colors = useColors()
  const locked = useLocked()
  const front = useFront()
  const [warn, setWarn] = useState(initial.damaged)
  const [busy, setBusy] = useState(false)
  const open = useCallback(async () => {
    setBusy(true)
    try {
      if (await confirm('lock.prompt')) {
        setWarn(false)
        appLock.open()
      }
    } finally {
      setBusy(false)
    }
  }, [])
  // Ask once when it locks. If cancelled, the button asks again.
  useEffect(() => {
    if (!warn && locked && AppState.currentState === 'active')
      void confirm('lock.prompt').then((ok) => ok && appLock.open())
  }, [locked, warn])
  // While the lock is on, also cover whenever the app is not in front, so the app switcher does not capture the content.
  const cover = locked || (appLock.enabled() && !front)
  return (
    <View style={{ flex: 1 }}>
      <View
        style={{ flex: 1 }}
        accessibilityElementsHidden={cover}
        importantForAccessibility={cover ? 'no-hide-descendants' : 'auto'}
      >
        <Covered.Provider value={cover}>{children}</Covered.Provider>
      </View>
      {cover && (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: colors.canvas,
              alignItems: 'center',
              justifyContent: 'center',
              padding: SIZES['space.6'],
              gap: SIZES['space.4'],
            },
          ]}
        >
          <Text kind="row-title" color="strong" center>
            {t('lock.locked')}
          </Text>
          {locked && (
            <>
              <Text color="muted" center>
                {t(warn ? 'lock.damaged' : 'lock.lockedBody')}
              </Text>
              <Button kind="primary" label={t('lock.open')} busy={busy} onPress={() => void open()} />
            </>
          )}
        </View>
      )}
    </View>
  )
}

/** App lock in settings. Both turning it on and off verify the person. */
export function AppLockCard() {
  const [on, setOn] = useState(appLock.enabled)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const turn = async () => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try {
      if (!on && !(await hasScreenLock())) return setProblem(t('lock.none'))
      if (!(await confirm(on ? 'lock.promptOff' : 'lock.promptOn'))) return
      saveAppLock(!on)
      appLock.enable(!on)
      void recents?.setCovered(!on)
      setOn(!on)
    } catch {
      setProblem(t('lock.saveFailed'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card>
      <Toggle first label={t('lock.title')} help={t('lock.help')} on={on} disabled={busy} onPress={() => void turn()} />
      {problem !== '' && (
        <Text
          kind="support"
          color="need"
          accessibilityRole="alert"
          style={{ padding: SIZES['space.4'], paddingTop: 0 }}
        >
          {problem}
        </Text>
      )}
    </Card>
  )
}

/** On a phone with app lock on, verifies the person on every entry before showing what is inside. */
export function LockedDoor({
  title,
  children,
  approval = false,
}: {
  title: string
  children: ReactNode
  approval?: boolean
}) {
  const needed = approval || appLock.enabled()
  const verify = useCallback(async () => {
    if (approval && !(await hasScreenLock())) return false
    return confirm(approval ? 'approval.review' : 'lock.promptAdmin')
  }, [approval])
  const [passed, setPassed] = useState(!needed)
  const [busy, setBusy] = useState(false)
  const open = useCallback(async () => {
    setBusy(true)
    try {
      if (await verify()) setPassed(true)
    } finally {
      setBusy(false)
    }
  }, [verify])
  // Ask once on entry. If cancelled, the button asks again.
  useEffect(() => {
    if (needed)
      void verify()
        .then((ok) => ok && setPassed(true))
        .catch(() => {})
  }, [needed, verify])
  if (passed) return <>{children}</>
  return (
    <Screen back title={title}>
      <Note
        title={t('lock.locked')}
        action={<Button kind="primary" label={t('lock.open')} busy={busy} onPress={() => void open()} />}
      >
        {t(approval ? 'lock.lockedBody' : 'lock.adminBody')}
      </Note>
    </Screen>
  )
}
