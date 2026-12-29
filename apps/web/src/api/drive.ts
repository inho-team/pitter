import { UNLOCK_HEADER, type DrivePage, type DriveQuery, type DriveStatus } from '@pitter/protocol'
import { deviceFetch } from './client/proof.js'
import type { Transport } from './client/transport.js'
import { ApiFailure } from './api-failure.js'

export function driveClient(ctx: Transport) {
  const path = '/api/v1/drive/'
  const headers = () => {
    const token = ctx.gate.token()
    return {
      ...(token ? { [UNLOCK_HEADER]: token } : {}),
      ...(ctx.token ? { authorization: 'Bearer ' + ctx.token } : {}),
    }
  }
  return {
    close: () => ctx.call(path + 'close', { method: 'POST', body: '{}', headers: headers(), keepalive: true }),
    async account(action: 'open' | 'connect' | 'disconnect') {
      return ctx.admin<DriveStatus>(path + action, { method: 'POST', body: '{}' })
    },
    files: (q: DriveQuery) =>
      ctx.call<DrivePage>(path + 'files', { method: 'POST', body: JSON.stringify(q), headers: headers() }),
    async upload(q: Extract<DriveQuery, { action: 'upload' | 'replace' }>, file: File, signal: AbortSignal) {
      const response = await deviceFetch(ctx.base + path + 'files', {
        method: 'POST',
        headers: { ...headers(), 'x-pitter-drive': encodeURIComponent(JSON.stringify(q)) },
        body: file,
        signal,
      })
      if (!response.ok) throw new ApiFailure(await response.json())
    },
    async download(id: string, pdf: boolean, signal: AbortSignal) {
      const response = await deviceFetch(ctx.base + path + 'files', {
        method: 'POST',
        headers: { ...headers(), 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'download', id, pdf }),
        signal,
      })
      if (!response.ok) throw new ApiFailure(await response.json())
      return response.blob()
    },
  }
}
