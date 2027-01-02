import { threshold } from '../shared/send-budget.js'
import { AgentUsageRequest } from '@pitter/protocol'
import type { Hono } from 'hono'
import type { Approvals } from '../shared/approvals.js'
import type { AgentUsage } from '../hosts/agent-usage.js'

export function mountAgentUsage(app: Hono, ledger: AgentUsage, approvals?: Pick<Approvals, 'wait'>) {
  app.post('/agent-usage', async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = AgentUsageRequest.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ code: 'bad_request', message: 'Check the usage query.' }, 400)
    const q = parsed.data
    if (q.op === 'report') return c.json({ result: ledger.report(q.period, q.date) })
    const signal = c.req.raw.signal
    const warn = q.op === 'budget' ? threshold(q) : undefined
    const decision = await approvals?.wait({
      operation: 'usage.' + q.op,
      summary: q.op === 'disable' ? 'Turn off spending limits and warnings' : 'Change the estimated spending budget',
      target: 'Agent requests on this computer',
      impact:
        q.op === 'disable'
          ? 'New requests can start without a spending check.'
          : [
              'Each request, including retries, counts as ' +
                q.estimateCents +
                (q.period === 'session'
                  ? ' US cents per chat without a reset.'
                  : q.period === 'day'
                    ? ' US cents for the entire UTC day.'
                    : ' US cents for the entire UTC month.'),
              warn ? 'Warn at ' + warn + ' cents.' : 'Warnings are off.',
              q.limitCents ? 'Block new requests above ' + q.limitCents + ' cents.' : 'There is no limit.',
              'Running agents continue. Actual charges may differ.',
            ].join('\n'),
      inspect: () => ledger.policy(),
      signal,
    })
    if (decision !== 'approved' || signal.aborted)
      return c.json({ code: 'forbidden', message: 'Approval required.' }, 403)
    ledger.configure(q.op === 'budget' ? q : null)
    return c.json({ result: ledger.report() })
  })
}
