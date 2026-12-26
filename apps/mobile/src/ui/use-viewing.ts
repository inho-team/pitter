import { useMemo } from 'react'
import { useConnection } from '../connection/provider'
import { useActiveSession } from './use-active-session'

export function useViewing(hostId: string, sessionId: string) {
  const { live, phase } = useConnection()
  const session = useMemo(() => {
    let timer: ReturnType<typeof setInterval> | undefined
    const send = (on: boolean) => live.post({ v: 1, type: 'screen.viewing', hostId, sessionId, on })
    return {
      start() {
        if (timer !== undefined) return
        send(true)
        timer = setInterval(() => send(true), 15000)
      },
      stop() {
        if (timer === undefined) return
        clearInterval(timer)
        timer = undefined
        send(false)
      },
    }
  }, [live, hostId, sessionId])
  useActiveSession(session, phase.kind === 'connected')
}
