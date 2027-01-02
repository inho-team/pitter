import { call, type Credentials, type Fetch } from './api'

/** Answers a request to control an app. The changed requests arrive over the connection. */
export function appControl(doFetch: Fetch, c: Credentials) {
  const send = async (path: string, body?: unknown) =>
    void (await call(doFetch, c, `/api/v1/computer/${path}`, { method: 'POST', body }))
  return {
    answer: (id: string, allow: boolean) => send(`asks/${encodeURIComponent(id)}/answer`, { allow }),
    permit: (id: string) => send(`uses/${encodeURIComponent(id)}/permit`),
  }
}
