import { expect, type APIRequestContext } from '@playwright/test'
import { UNLOCK_HEADER } from '@pitter/protocol'
import { signer } from '../../../packages/server/test/socket-ticket.js'
import { E2E_PORT, E2E_TOKEN, E2E_EXT_URL } from './real-env.js'
import { tree } from './local-project.js'

export async function unlockedPhone(request: APIRequestContext) {
  const { hostId } = await tree()
  const local = (path: string, method = 'GET', data?: object) =>
    request.fetch('http://127.0.0.1:' + E2E_PORT + '/api/v1' + path, {
      method,
      headers: { authorization: 'Bearer ' + E2E_TOKEN },
      data,
    })
  const pin = '482913'
  expect((await local('/admin-lock/pin', 'PUT', { pin })).ok()).toBeTruthy()
  const { code } = await (await local('/remote/code', 'POST')).json()
  const proof = signer()
  const pair = E2E_EXT_URL + '/api/v1/pair'
  const registration = await request.post(pair, {
    headers: { dpop: proof(pair) },
    data: { code, name: 'Test phone', client: 'app' },
  })
  expect(registration.ok()).toBeTruthy()
  const { token } = await registration.json()
  const call = (path: string, data: object, unlock?: string) => {
    const url = E2E_EXT_URL + '/api/v1' + path
    return request.post(url, {
      headers: { authorization: 'Bearer ' + token, dpop: proof(url), ...(unlock ? { [UNLOCK_HEADER]: unlock } : {}) },
      data,
    })
  }

  const response = await call('/unlock/pin', { pin })
  expect(response.ok()).toBeTruthy()
  const { token: unlock } = await response.json()
  expect(unlock).toBeTruthy()
  const base = '/hosts/' + encodeURIComponent(hostId)
  return {
    post: (path: string, data: object) => call(base + path, data, unlock),
    read: (path: string) => local(base + path),
  }
}
