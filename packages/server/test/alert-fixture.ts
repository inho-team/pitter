import { DEFAULT_SETTINGS, type Alert, type PitterSettings, type AgentSummary } from '@pitter/protocol'
import { Alerter, type AlerterOptions } from '../src/remote/alerts.js'

export function setup(settings: Partial<PitterSettings> = {}, options: Partial<AlerterOptions> = {}) {
  const sent: Alert[] = []
  const desktop: { title: string; body: string; tag: string }[] = []
  let now = new Date(2026, 11, 19, 12, 0).getTime()
  const a = new Alerter({
    ...options,
    settings: () => ({ ...DEFAULT_SETTINGS, ...settings }),
    push: { send: async (x: Alert) => void sent.push(x) },
    desktop: (t) => desktop.push(t),
    lang: () => 'en',
    now: () => now,
    sessionName: (s) => (s.sessionId === 's1' ? 'Seoha' : s.title),
    botName: (s) => (s.sessionId === 's1' ? 'Seoha' : undefined),
  })
  return { a, sent, desktop, advance: (ms: number) => (now += ms) }
}

export const ses = (sessionId: string, status: AgentSummary['status']): AgentSummary => ({
  hostId: 'h1',
  sessionId,
  worktreeId: 'w',
  agent: 'claude',
  status,
  title: `T-${sessionId}`,
  updatedAt: 1,
})
