import { GitHubIssueUrl, GitHubPullRequestUrl } from '@pitter/protocol'
import type { GitHubDevice, GitHubProfile, ReportClient, ReportReceipt, SubmitReport } from '@pitter/protocol'

type Problem = 'error' | 'expired' | 'denied' | 'duplicate' | 'rate_limited' | 'not_connected' | 'bad_request'
type Screen = {
  profile?: GitHubProfile
  code?: GitHubDevice
  problem?: Problem
  busy?: boolean
  receipt?: ReportReceipt
}
function problem(e: unknown): Problem {
  const error = e as { code?: string; error?: { code?: string } } | null
  const code = error?.error?.code ?? error?.code
  switch (code) {
    case 'duplicate':
    case 'rate_limited':
    case 'not_connected':
    case 'bad_request':
      return code
    default:
      return 'error'
  }
}

/** One view of the server's sign-in flow. Unmounting stops polling. */
export class GitHubScreen {
  private state: Screen = {}
  private listeners = new Set<() => void>()
  private timer?: ReturnType<typeof setTimeout>
  constructor(private api: ReportClient) {}
  snapshot = () => this.state
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
      if (!this.listeners.size) clearTimeout(this.timer)
    }
  }
  private patch(next: Partial<Screen>) {
    this.state = { ...this.state, ...next }
    for (const fn of this.listeners) fn()
  }
  private async run(action: () => Promise<void>) {
    if (this.state.busy) return
    this.patch({ busy: true, problem: undefined })
    try {
      await action()
    } catch (e) {
      this.patch({ problem: problem(e) })
    } finally {
      this.patch({ busy: false })
    }
  }
  load = () => this.run(async () => this.patch({ profile: await this.api.status() }))
  start = () =>
    this.run(async () => {
      const code = await this.api.start()
      this.patch({ code })
      this.poll(code, code.interval)
    })
  private poll(code: GitHubDevice, seconds: number) {
    if (!this.listeners.size || this.state.code !== code) return
    this.timer = setTimeout(async () => {
      try {
        const result = await this.api.progress()
        if (this.state.code !== code) return
        if (result.state === 'pending') return this.poll(code, result.interval ?? seconds)
        if (result.state === 'connected') this.patch({ code: undefined, profile: await this.api.status() })
        else this.patch({ code: undefined, problem: result.state })
      } catch {
        if (this.state.code === code) this.patch({ code: undefined, problem: 'error' })
      }
    }, seconds * 1000)
  }
  cancel = () =>
    this.run(async () => {
      clearTimeout(this.timer)
      this.patch({ code: undefined })
      await this.api.cancel()
    })
  disconnect = () =>
    this.run(async () => {
      await this.api.disconnect()
      this.patch({ profile: undefined, code: undefined })
      this.patch({ profile: await this.api.status() })
    })
  submit = (q: SubmitReport) =>
    this.run(async () => {
      if (!this.state.profile?.canReport || this.state.profile.login !== q.login || this.state.receipt) return
      this.patch({ receipt: await this.api.submit(q) })
    })
}

/** Preview a single explicit GitHub reference without fetching private repository data. */
export function roomReference(text: string) {
  const url = text.trim()
  if (!url.startsWith('https://github.com/') || url.length > 200) return
  const pull = GitHubPullRequestUrl.safeParse(url).success
  if (!pull && !GitHubIssueUrl.safeParse(url).success) return
  const [, , , owner, repo, , number] = url.split('/')
  return { url, pull, label: `${owner}/${repo} · ${pull ? 'PR ' : ''}#${number}` }
}
