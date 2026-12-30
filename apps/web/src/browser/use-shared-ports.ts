import { useEffect, useState } from 'react'
import type { ExecutionApi, Grant } from '../api/client/execution.js'

export function useSharedPorts(api: ExecutionApi | undefined, address: string | undefined) {
  const [snapshot, set] = useState<{ address: string; grants: Grant[] }>()
  useEffect(() => {
    if (!api || !address) return
    let current = true
    api.available().then(
      ({ grants }) => {
        if (current) set({ address, grants })
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [api, address])
  if (!address || snapshot?.address !== address) return []
  const url = URL.parse(address ?? '')
  const port = Number(url?.port || (url?.protocol === 'https:' ? 443 : 80))
  return snapshot.grants
    .filter((g) => g.role === 'caller' && g.ports?.includes(port))
    .map((g) => ({
      id: 'execution:' + g.id,
      name: g.name + ' · ' + g.project,
    }))
}
