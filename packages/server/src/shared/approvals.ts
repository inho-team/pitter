import { createHash, randomUUID } from 'node:crypto'
import {
  koreanText,
  approvalRisk,
  ApprovalDecision,
  type ApprovalPreview,
  type ApprovalRequest,
} from '@pitter/protocol'
import type { Context, Hono } from 'hono'

type Plan = Pick<ApprovalRequest, 'summary' | 'target' | 'impact' | 'session' | 'run' | 'channelRunId'> & {
  localOnly?: boolean
  inspect?: () => unknown
  operation: string
  workspace?: { hostId: string; worktreeId: string }
  signal: AbortSignal
}
type Entry = {
  request: ApprovalRequest
  practice: boolean
  tokens: Map<string, string>
  snapshot: () => Promise<string>
  finish: (state: ApprovalRequest['state']) => void
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** In-memory grants die with the operation. Nothing is replayed on reconnect or restart. */
export class Approvals {
  private privatePreview = new WeakSet<ApprovalRequest>()
  private local = new WeakSet<ApprovalRequest>()
  private history = new Map<string, ApprovalRequest>()
  private entries = new Map<string, Entry>()
  private listeners = new Set<(requests: ApprovalRequest[]) => void>()
  constructor(
    private notify: (id: string, quick: boolean, session?: ApprovalRequest['session']) => void,
    private workspace: (ref: NonNullable<Plan['workspace']>) => Promise<unknown>,
  ) {}
  watch(listener: (requests: ApprovalRequest[]) => void, desktop = false) {
    const receive = (requests: ApprovalRequest[]) =>
      listener(
        (desktop ? requests : requests.filter((r) => !this.local.has(r))).map((r) =>
          !desktop && this.privatePreview.has(r) ? { ...r, impact: '', target: '' } : r,
        ),
      )
    this.listeners.add(receive)
    receive(this.pending())
    return () => this.listeners.delete(receive)
  }
  isPending(id: string): boolean {
    const entry = this.entries.get(id)
    return !!entry && Date.now() < entry.request.expiresAt
  }
  private pending() {
    return Array.from(this.entries.values(), (e) => e.request)
  }
  private publish(last?: ApprovalRequest) {
    const requests = this.pending()
    if (last) requests.push(last)
    for (const l of this.listeners) l(requests)
  }
  async wait(plan: Plan): Promise<ApprovalRequest['state']> {
    const { operation, workspace, signal, inspect, localOnly, ...details } = plan
    const risk = approvalRisk(operation)
    if (!details.target.trim() || !details.impact.trim() || signal.aborted) return 'stale'
    const snapshot = async () =>
      hash([operation, details, workspace, workspace ? await this.workspace(workspace) : null, inspect?.()])
    const digest = await snapshot().catch(() => null)
    if (!digest || signal.aborted) return 'stale'
    const id = randomUUID()
    const quick = operation === 'worktree.delete' || operation === 'action.git'
    const request: ApprovalRequest = {
      ...details,
      quick,
      id,
      digest,
      risk,
      state: 'pending',
      expiresAt: Date.now() + 600000,
    }
    if (operation === 'settings.change') this.privatePreview.add(request)
    if (localOnly) this.local.add(request)
    return new Promise((resolve) => {
      const abort = () => finish('stale')
      const finish = (state: ApprovalRequest['state']) => {
        if (request.state !== 'pending') return
        request.state = state
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        this.entries.delete(id)
        // Computer previews can contain typed text and field values. Keep them only until the decision.
        if (operation === 'computer.use' || operation === 'settings.change') {
          request.target = ''
          request.impact = ''
        }
        this.history.set(id, request)
        if (this.history.size > 100) this.history.delete(this.history.keys().next().value!)
        resolve(state)
        this.publish(request)
      }
      const timer = setTimeout(() => finish('expired'), 600000)
      timer.unref()
      signal.addEventListener('abort', abort, { once: true })
      this.entries.set(id, { request, practice: operation === 'practice', tokens: new Map(), snapshot, finish })
      this.publish()
      if (!localOnly && operation !== 'practice') this.notify(id, quick, request.session)
    })
  }
  preview(id: string, device: string): ApprovalPreview | undefined {
    const e = this.entries.get(id)
    const request = e?.request ?? this.history.get(id)
    if (request && this.local.has(request) && device !== 'local') return
    if (!e) return request
    if (Date.now() >= e.request.expiresAt) e.finish('expired')
    if (e.request.state !== 'pending') return { ...e.request }
    const token = e.tokens.get(device) ?? randomUUID()
    e.tokens.set(device, token)
    return { ...e.request, token }
  }
  requiresUnlock(id: string) {
    return this.entries.get(id)?.practice === false
  }
  async decide(id: string, device: string, d: ApprovalDecision, authorized = () => true) {
    const e = this.entries.get(id)
    if (
      !e ||
      !device ||
      e.request.state !== 'pending' ||
      e.tokens.get(device) !== d.token ||
      d.digest !== e.request.digest
    )
      return false
    const current = d.decision === 'approve' ? await e.snapshot().catch(() => null) : d.digest
    // No await between checking the live entry and consuming every device's grant.
    if (this.entries.get(id) !== e || !authorized()) return false
    if (Date.now() >= e.request.expiresAt) e.finish('expired')
    else if (current !== d.digest) e.finish('stale')
    else {
      e.finish(d.decision === 'approve' ? 'approved' : 'denied')
      return true
    }
    return false
  }
}
// Register only on the authenticated desktop listener. This request has no executable continuation.
export function mountPracticeApproval(app: Hono, approvals: Approvals) {
  let pending = false
  app.post('/api/v1/approvals/practice', (c) => {
    if (pending) return c.json({ code: 'conflict', message: 'Answer the pending practice request first.' }, 409)
    pending = true
    const text = (s: string) => (c.req.query('lang') === 'ko' ? koreanText(s) : s)
    void approvals
      .wait({
        operation: 'practice',
        summary: text('Practice phone approval'),
        target: text('Choose either answer on your phone.'),
        impact: text('This test does not run a task or change your permissions.'),
        signal: new AbortController().signal,
      })
      .finally(() => {
        pending = false
      })
    return c.json({ ok: true }, 202)
  })
}

export function mountApprovals(
  app: Hono,
  approvals: Approvals,
  identity: (c: Context) => string,
  canExecute?: (c: Context) => boolean,
) {
  app.get('/api/v1/approvals/:id', (c) => {
    c.header('Cache-Control', 'no-store')
    const device = identity(c)
    const result = device && approvals.preview(c.req.param('id'), device)
    return result ? c.json(result) : c.json({ code: 'not_found', message: 'Approval not found' }, 404)
  })
  app.post('/api/v1/approvals/:id/decision', async (c) => {
    const body = ApprovalDecision.safeParse(await c.req.json().catch(() => null))
    const device = identity(c)
    const id = c.req.param('id')
    const allowed = () =>
      body.data?.decision !== 'approve' || !approvals.requiresUnlock(id) || !canExecute || canExecute(c)
    const locked = () => c.json({ code: 'locked', message: 'Unlock admin access, then review the request again.' }, 403)
    if (!allowed()) return locked()
    if (!body.success || !(await approvals.decide(id, device, body.data, () => identity(c) === device && allowed()))) {
      if (!allowed()) return locked()
      return c.json({ code: 'conflict', message: 'Approval unavailable' }, 409)
    }
    return c.json({ ok: true })
  })
}
