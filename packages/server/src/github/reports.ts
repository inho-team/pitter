import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { creditedReport, reportPreview } from '@pitter/recovery'
import { SubmitReport, UNLOCK_HEADER, type ReportReceipt } from '@pitter/protocol'
import type { Context, Hono } from 'hono'
import type { SecretBox } from '../shared/secret-box.js'
import type { Store } from '../storage/store.js'
import type { AdminLock } from '../remote/admin-lock.js'
import { GitHubAccount } from './account.js'
import { reportBot } from './bot.js'

type RecordOfPost = { device: string; digest: string; at: number }
type Storage = Pick<Store, 'getSetting' | 'setSetting'>
type Post = (title: string, body: string, beforeWrite: () => void) => Promise<ReportReceipt>
const hour = 3600000
const key = 'publicReportLimits'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const unavailable = (c: Context) =>
  c.json({ code: 'github_failed', message: 'Could not reach GitHub. Check the connection and try again.' }, 502)

export function configureReports(dir: string, box: SecretBox | undefined, store: Storage, log: (line: string) => void) {
  const {
    PITTER_GITHUB_CLIENT_ID: clientId,
    PITTER_REPORT_APP_ID: appId,
    PITTER_REPORT_INSTALLATION_ID: installationId,
    PITTER_REPORT_KEY_FILE: keyFile,
  } = process.env
  const account =
    clientId && /^[\w-]+$/.test(clientId)
      ? new GitHubAccount({ file: join(dir, 'github-account.enc'), box, clientId })
      : undefined
  const post =
    appId && installationId && keyFile && /^\d+$/.test(installationId)
      ? reportBot({ appId, installationId, keyFile })
      : undefined
  return new Reports(store, account, post, Date.now, log)
}

export class Reports {
  constructor(
    private store: Storage,
    private account?: GitHubAccount,
    private post?: Post,
    private now = Date.now,
    private log?: (line: string) => void,
  ) {}
  private async submit(c: Context, deviceId: string) {
    const parsed = SubmitReport.safeParse(await c.req.json().catch(() => null))
    const bad = () =>
      c.json({ code: 'bad_request', message: 'Review the masked report and confirm before submitting.' }, 400)
    if (!parsed.success) return bad()
    const { title, body, login } = parsed.data
    const suffix = '\n\nReported via @' + login
    if (!body.endsWith(suffix)) return bad()
    const plain = body.slice(0, -suffix.length)
    const masked = reportPreview(title, plain)
    if (!plain.trim() || !masked.title || masked.title !== title || creditedReport(masked, login).body !== body)
      return bad()
    const reconnect = () =>
      c.json({ code: 'not_connected', message: 'Connect your GitHub account and review the report again.' }, 409)
    if (!this.account || !this.post) return reconnect()
    const at = this.now()
    const device = hash(deviceId)
    const digest = hash(JSON.stringify([title, plain]))
    const recent = this.store.getSetting<RecordOfPost[]>(key, []).filter((r) => r.at > at - 24 * hour)
    if (recent.some((r) => r.digest === digest))
      return c.json(
        { code: 'duplicate', message: 'This report was already submitted. Check GitHub before trying again.' },
        409,
      )
    if (recent.filter((r) => r.device === device && r.at > at - hour).length >= 5)
      return c.json(
        { code: 'rate_limited', message: 'You have reached the hourly report limit. Try again later.' },
        429,
      )
    // Reserve before the first await. Do not retry an issue write with an unknown outcome.
    this.store.setSetting(key, [...recent, { device, digest, at }])
    const version = this.account.sessionVersion
    let sending = false
    try {
      if ((await this.account.verifiedLogin()) !== login) return reconnect()
      const receipt = await this.post(title, body, () => {
        if (this.account?.sessionVersion !== version) throw new Error('Sign-in changed')
        sending = true
      })
      this.log?.('Published GitHub issue #' + receipt.issueNumber + ' (' + body.length + ' characters)')
      return c.json(receipt)
    } catch (error) {
      if (!sending && (!this.account.connected || this.account.sessionVersion !== version)) return reconnect()
      throw error
    } finally {
      if (!sending)
        this.store.setSetting(
          key,
          this.store.getSetting<RecordOfPost[]>(key, []).filter((r) => r.digest !== digest),
        )
    }
  }
  mount(app: Hono, phone?: { deviceOf: (c: Context) => string; lock: AdminLock }) {
    const path = '/api/v1/github'
    const owner = (c: Context) => (phone ? phone.deviceOf(c) : 'local')
    const canManage = (c: Context) => !phone || phone.lock.isUnlocked(owner(c), c.req.header(UNLOCK_HEADER))
    for (const at of [path, path + '/login', '/api/v1/reports']) {
      app.use(at, async (c, next) => {
        c.header('Cache-Control', 'no-store')
        if ((at.endsWith('/login') || c.req.method === 'DELETE') && !canManage(c))
          return c.json({ code: 'locked', message: 'Open the admin lock.' }, 403)
        return next()
      })
    }
    const safely = async (c: Context, fn: () => unknown) => {
      try {
        return c.json((await fn()) as object)
      } catch {
        return unavailable(c)
      }
    }
    const auth = this.account
    app.get(path, (c) =>
      safely(c, () =>
        auth
          ? auth.profile(canManage(c), !!this.post)
          : {
              available: false,
              connected: false,
              canManage: false,
              canReport: false,
              needsReauth: false,
              temporary: false,
            },
      ),
    )
    app.post(path + '/login', (c) => (auth ? safely(c, () => auth.start(owner(c))) : unavailable(c)))
    app.get(path + '/login', (c) => (auth ? safely(c, () => auth.poll(owner(c))) : unavailable(c)))
    app.delete(path + '/login', (c) =>
      safely(c, () => {
        auth?.cancel(owner(c))
        return { ok: true }
      }),
    )
    app.delete(path, (c) =>
      safely(c, () => {
        auth?.disconnect()
        return { ok: true }
      }),
    )
    app.post('/api/v1/reports', (c) => this.submit(c, owner(c)).catch(() => unavailable(c)))
  }
}
