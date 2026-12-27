import * as Updates from 'expo-updates'
import { useEffect, useState } from 'react'
import { AppState, Linking, Platform } from 'react-native'
import type { Phase } from './connection/link'
import { saveUpdateSnooze, updateSnooze } from './state/device-prefs'

/** expo-updates checks by itself when the app starts. When returning to an app left open, check again if this much time has passed. */
const RECHECK_MS = 10 * 60_000

let checkedAt = Date.now()

/** Downloads a new version if there is one. It is applied at the next start or by applyUpdate. */
export async function fetchUpdate(): Promise<'none' | 'ready'> {
  checkedAt = Date.now()
  const found = await Updates.checkForUpdateAsync()
  if (!found.isAvailable && !found.isRollBackToEmbedded) return 'none'
  await Updates.fetchUpdateAsync()
  return 'ready'
}

export const applyUpdate = (): Promise<void> => Updates.reloadAsync()

export function useForegroundUpdate(): void {
  useEffect(() => {
    if (!Updates.isEnabled) return
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active' || Date.now() - checkedAt < RECHECK_MS) return
      // Without internet, check again on the next return. When the user checks directly, settings shows the error.
      fetchUpdate().catch((e: unknown) => console.warn('Update check failed', e))
    })
    return () => sub.remove()
  }, [])
}

const DAY = 24 * 60 * 60 * 1000

export function useUpdatePrompt(phase: Phase) {
  const update = Updates.useUpdates()
  const [snooze, setSnooze] = useState(updateSnooze)
  const id = update.downloadedUpdate?.updateId ?? update.availableUpdate?.updateId ?? String(Updates.createdAt)
  const required = phase.kind === 'offline' && phase.reason === 'outdated_app'
  const until = snooze?.id === id ? snooze.until : 0
  const [clock, setClock] = useState(Date.now)
  useEffect(() => {
    if (!until) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      clearTimeout(timer)
      const now = Date.now()
      setClock(now)
      if (until > now) timer = setTimeout(refresh, Math.min(until - now, DAY))
    }
    refresh()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh()
    })
    return () => {
      clearTimeout(timer)
      sub.remove()
    }
  }, [until])
  const later = () => {
    const next = { id, until: Date.now() + DAY }
    saveUpdateSnooze(next)
    setSnooze(next)
  }
  const visible =
    Updates.isEnabled && !required && (update.isUpdatePending || update.isUpdateAvailable) && until <= clock
  return { required, visible, later, update }
}

async function openStore() {
  // The iOS listing ID will be assigned when the app is published (#289).
  if (Platform.OS !== 'android') return false
  try {
    await Linking.openURL('market://details?id=dev.pitter.mobile')
  } catch {
    await Linking.openURL('https://play.google.com/store/apps/details?id=dev.pitter.mobile')
  }
  return true
}

export function useUpdateAction(pending: boolean, required = false) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<'update.failed' | 'update.storeHint' | 'update.saveFailed'>()
  const run = async () => {
    setBusy(true)
    setError(undefined)
    try {
      if (pending || (Updates.isEnabled && (await fetchUpdate()) === 'ready')) {
        await applyUpdate()
      } else if (required) {
        if (!(await openStore().catch(() => false))) setError('update.storeHint')
      } else {
        setError('update.failed')
      }
    } catch {
      setError('update.failed')
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}
