import { useFocusEffect } from 'expo-router'
import { useCallback } from 'react'
import { AppState } from 'react-native'

export function useActiveSession(session: { start(): void; stop(): void }, paired: boolean) {
  useFocusEffect(
    useCallback(() => {
      if (!paired) return
      const turn = (state: string | null | undefined) => (state === 'active' ? session.start() : session.stop())
      turn(AppState.currentState)
      const sub = AppState.addEventListener('change', turn)
      return () => {
        sub.remove()
        session.stop()
      }
    }, [session, paired]),
  )
}
