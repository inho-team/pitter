import { useEffect, useState } from 'react'

const listeners = new Set<(value: number) => void>()
let timer: ReturnType<typeof setInterval> | undefined

/** The transcript clock and activity history share a single tick. */
export function useTurnClock(active = true) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!active) return
    listeners.add(setNow)
    timer ??= setInterval(() => {
      const time = Date.now()
      for (const update of listeners) update(time)
    }, 1000)
    return () => {
      listeners.delete(setNow)
      if (!listeners.size) {
        clearInterval(timer)
        timer = undefined
      }
    }
  }, [active])
  return now
}
