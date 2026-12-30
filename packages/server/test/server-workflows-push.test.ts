import { expect, test, vi } from 'vitest'
import { createServerWorkflows } from '../src/app/server-workflows.js'

const capture = vi.hoisted(() => ({
  options: vi.fn<(options: { box?: unknown }) => void>(),
  stop: new Error('Stop after push construction'),
}))

vi.mock('../src/remote/push.js', () => ({
  PushService: class {
    constructor(options: { box?: unknown }) {
      capture.options(options)
      throw capture.stop
    }
  },
}))
vi.mock('../src/app/assistant-approvals.js', () => ({ approvalService: vi.fn() }))
vi.mock('../src/app/workflow-agent-port.js', () => ({ workflowAgentPort: vi.fn() }))
vi.mock('../src/app/session-leases.js', () => ({ SessionLeases: class {} }))
vi.mock('../src/workflows/dag-evidence.js', () => ({ dagEvidence: vi.fn() }))
vi.mock('../src/workflows/workflow-engine.js', () => ({ WorkflowEngine: class {} }))
vi.mock('../src/trends/trends-service.js', () => ({}))
vi.mock('../src/app/ticket-pickup.js', () => ({}))
vi.mock('../src/app/schedule-ticker.js', () => ({}))
vi.mock('../src/app/local-work.js', () => ({}))
vi.mock('../src/app/cli-work.js', () => ({}))
vi.mock('../src/agents/usage-worker.js', () => ({}))
vi.mock('../src/agents/send-receipts.js', () => ({}))
vi.mock('../src/git/pr-watch.js', () => ({}))
vi.mock('../src/agents/usage-poll.js', () => ({}))
vi.mock('../src/remote/alerts.js', () => ({}))
vi.mock('../src/hosts/settings-routes.js', () => ({}))
vi.mock('@pitter/protocol', () => ({}))

test('server workflows pass the server secret box to push by identity', () => {
  const secrets = { seal: vi.fn(), open: vi.fn() }
  const services = {
    tickets: { snapshot: () => ({ tickets: [] }) },
    workflows: { snapshot: () => ({ runs: [] }) },
  } as unknown as Parameters<typeof createServerWorkflows>[1]
  const opts = { dataDir: 'mock-data', sessionToken: 'mock', secrets }
  expect(() => createServerWorkflows(opts, services, vi.fn())).toThrow(capture.stop)
  expect(capture.options.mock.calls[0]?.[0].box).toBe(secrets)
})
