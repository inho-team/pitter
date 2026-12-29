import { useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { AppState } from 'react-native'
import type { Credentials } from '../connection/api'
import { execute, type Mutation, type Snapshot, type Target } from '../connection/execution'

type State = 'loading' | 'offline' | { snapshot: Snapshot; sending: boolean }
export function useExecution(c: Credentials, target: Target) {
  const [state, setState] = useState<State>('loading')
  const run = useRef<(mutation?: Mutation) => void>(() => {})
  useFocusEffect(
    useCallback(() => {
      let timer: ReturnType<typeof setTimeout>
      let generation = 0
      let sending = false
      let offline = false
      let visible = AppState.currentState !== 'background'
      const update = async (mutation?: Mutation) => {
        if (!visible || sending) return
        clearTimeout(timer)
        const current = ++generation
        sending = !!mutation
        offline = false
        if (sending) setState((previous) => (typeof previous === 'string' ? previous : { ...previous, sending: true }))
        try {
          const snapshot = await execute(c, target, mutation)
          if (current !== generation) return
          sending = false
          setState({ snapshot, sending: false })
          if (visible) timer = setTimeout(update, 1500)
        } catch {
          if (current !== generation) return
          sending = false
          offline = true
          setState('offline')
        }
      }
      run.current = update
      void update()
      const subscription = AppState.addEventListener('change', (next) => {
        visible = next === 'active'
        clearTimeout(timer)
        if (visible && !offline) void update()
      })
      return () => {
        visible = false
        generation++
        clearTimeout(timer)
        subscription.remove()
      }
    }, [c, target]),
  )
  return { state, send: (mutation: Mutation) => run.current(mutation), reconnect: () => run.current() }
}
