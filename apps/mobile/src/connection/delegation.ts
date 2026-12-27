import { DelegationStatus, UNLOCK_HEADER, type Delegation } from '@pitter/protocol'
import { call, type Credentials, type Fetch } from './api'
export function delegationApi(doFetch: Fetch, c: Credentials) {
  return {
    async delegation(token: string, hostId: string, sessionId: string, setting?: Delegation | null) {
      const path = `/api/v1/task-board/delegation?hostId=${encodeURIComponent(hostId)}&sessionId=${encodeURIComponent(sessionId)}`
      return DelegationStatus.parse(
        await call(doFetch, c.origin, path, {
          token: c.token,
          headers: { [UNLOCK_HEADER]: token },
          ...(setting === undefined ? {} : { method: 'PATCH', body: { setting } }),
        }),
      )
    },
  }
}
