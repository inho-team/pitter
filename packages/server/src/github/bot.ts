import { sign } from 'node:crypto'
import { readFileSync } from '../diagnostics/sync-fs.js'
import * as z from 'zod'
import { reportRepository as repository } from '@pitter/recovery'
import type { ReportReceipt } from '@pitter/protocol'

const api = 'https://api.github.com'
type Config = { appId: string; installationId: string; keyFile: string }
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

export function reportBot(config: Config, request: typeof fetch = fetch) {
  async function post(path: string, token: string, payload: object) {
    const r = await request(api + path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        authorization: 'Bearer ' + token,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'Pitter',
      },
      body: JSON.stringify(payload),
    })
    if (!r.ok) throw new Error('GitHub request failed')
    return r.json()
  }
  return async (title: string, body: string, beforeWrite: () => void): Promise<ReportReceipt> => {
    const now = Math.floor(Date.now() / 1000)
    const input =
      encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode({ iat: now - 60, exp: now + 540, iss: config.appId })
    const signature = sign('RSA-SHA256', Buffer.from(input), readFileSync(config.keyFile)).toString('base64url')
    const installation = await post(
      '/app/installations/' + config.installationId + '/access_tokens',
      input + '.' + signature,
      { repositories: [repository.split('/')[1]], permissions: { issues: 'write' } },
    )
    const { token } = z.object({ token: z.string().min(1) }).parse(installation)
    beforeWrite()
    const issue = await post('/repos/' + repository + '/issues', token, { title, body, labels: ['bug', 'user-report'] })
    const { number } = z.object({ number: z.int().positive() }).parse(issue)
    return { issueNumber: number, issueUrl: 'https://github.com/' + repository + '/issues/' + number }
  }
}
